import { Router } from "express";
import { visiblePagesWhere } from "../../lib/pagePrivacy";
import { eq, desc, and } from "drizzle-orm";
import { db } from "@workspace/db";
import { salesContactsTable, salesAccountsTable, salesHotlinksTable, salesBriefingsTable, lpPagesTable } from "@workspace/db";
import { requireAuth, getTenantId } from "../../middleware/requireAuth";
import { getSalesBrandContext, type SalesBrandContext } from "../../lib/salesBrandContext";
import { getAIClient, fetchWithTimeout, type BriefingData } from "../../lib/ai-utils";
import { getTenantOutboundOrigin } from "../../lib/tenantHosts";
import { cleanAccountDisplayName } from "@workspace/lead-utils";
import {
  ACCOUNT_SITE_TTL_MS, CONTACT_RESEARCH_TTL_MS, digestResearch, formatQualifiedFacts, qualifyFacts,
  readResearchCache, writeResearchCache, type QualifiedFacts, type ResearchFact,
} from "../../lib/sales/draftResearch";
import { generateContactBriefText, persistContactBrief } from "./person-brief";
import { detectAdvisoryFacts, trackFactEvent, type FactWarning } from "../../lib/factFlags";

/** Best-effort wrapper: log + return a default if the promise rejects. */
async function bestEffort<T>(label: string, p: Promise<T>, fallback: T): Promise<T> {
  try {
    return await p;
  } catch (err) {
    console.warn(`[draft-email] ${label} failed (continuing):`, err instanceof Error ? err.message : err);
    return fallback;
  }
}

/**
 * Ensure a blank line between every content line so the email reads as
 * distinct sections. The composer renders the body in a <textarea> that
 * preserves newlines verbatim, and the model is told to leave a blank line
 * between sentences but doesn't always comply — so we normalize
 * deterministically: drop blank/whitespace-only lines, then rejoin the
 * remaining content lines with a single blank line between each.
 */
export function spaceOutEmailSections(text: string): string {
  return text
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0)
    .join("\n\n");
}

/**
 * Optional reasoning effort for the gpt-5 calls behind Draft Email (the email
 * and the brief). Unset = the model's default, i.e. exactly today's behaviour.
 * Set DRAFT_EMAIL_REASONING_EFFORT=low (or minimal/medium/high) to trade
 * deliberation for speed once output quality has been compared.
 */
export function writerEffort(): { reasoning_effort?: string } {
  const v = (process.env.DRAFT_EMAIL_REASONING_EFFORT ?? "").trim().toLowerCase();
  return ["minimal", "low", "medium", "high"].includes(v) ? { reasoning_effort: v } : {};
}

const META_KEYS = ["HOOK_SOURCE", "THEME", "PERSONALIZATION", "TITLE_UPDATE"] as const;

/**
 * Split the model's trailing metadata lines (HOOK_SOURCE / THEME /
 * PERSONALIZATION / TITLE_UPDATE) off the email body. "none"-style values
 * come back as "" so callers can treat them as absent.
 */
export function extractDraftMeta(raw: string): {
  body: string; hookSource: string; theme: string; personalization: string; titleUpdate: string;
} {
  const values: Record<string, string> = {};
  let cut = raw.length;
  for (const key of META_KEYS) {
    const m = raw.match(new RegExp(`(?:^|\\n)[ \\t]*\\**${key}\\**:[ \\t]*(.*)`));
    if (!m) continue;
    cut = Math.min(cut, m.index ?? raw.length);
    values[key] = m[1].trim().replace(/^\[|\]$/g, "").replace(/^["“]|["”]$/g, "").trim();
  }
  const real = (v: string | undefined) => (v && !/^(none|n\/a|null)\.?$/i.test(v) ? v : "");
  return {
    body: raw.slice(0, cut).trimEnd(),
    hookSource: values.HOOK_SOURCE ?? "",
    theme: real(values.THEME),
    personalization: real(values.PERSONALIZATION),
    titleUpdate: real(values.TITLE_UPDATE),
  };
}

/** Put the sender's first name under a bare closing ("Best,") so the email is ready to send. */
export function signOff(body: string, senderName: string): string {
  const first = senderName.trim().split(/\s+/)[0] ?? "";
  if (!first || first.includes("@")) return body;
  return /(^|\n)(Best|Thanks|Cheers|Regards|Best regards),?[ \t]*$/i.test(body) ? `${body}\n${first}` : body;
}

const router = Router();

// ─── Simple in-memory rate limiter for AI routes ────────────
const AI_RATE_WINDOW_MS = 60_000; // 1 minute
const AI_RATE_MAX = 10; // max requests per minute
const aiRateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkAIRateLimit(key: string): boolean {
  const now = Date.now();
  const bucket = aiRateBuckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    aiRateBuckets.set(key, { count: 1, resetAt: now + AI_RATE_WINDOW_MS });
    return true;
  }
  if (bucket.count >= AI_RATE_MAX) return false;
  bucket.count++;
  return true;
}

/**
 * Was this thrown error an abort fired by fetchWithTimeout's AbortController?
 * Used to distinguish a timeout from a generic network/parse failure in the
 * research telemetry below.
 */
function isTimeoutError(err: unknown): boolean {
  return err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError");
}

async function perplexitySearch(
  apiKey: string,
  query: string,
  queryType: string,
  domainFilter?: string[]
): Promise<{ content: string; citations: string[] }> {
  const body: Record<string, unknown> = {
    model: "sonar",
    messages: [{ role: "user", content: query }],
  };
  if (domainFilter?.length) {
    body.search_domain_filter = domainFilter;
  }
  try {
    const res = await fetchWithTimeout(
      "https://api.perplexity.ai/chat/completions",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      },
      12000
    );
    if (!res.ok) {
      console.warn(`[draft-email] research perplexity:${queryType} http_error status=${res.status}`);
      return { content: "", citations: [] };
    }
    const data = await res.json() as {
      choices?: Array<{ message?: { content?: string } }>;
      citations?: string[];
    };
    const content = data.choices?.[0]?.message?.content ?? "";
    const citations = data.citations ?? [];
    console.info(`[draft-email] research perplexity:${queryType} ok chars=${content.length} citations=${citations.length}`);
    return { content, citations };
  } catch (err) {
    const outcome = isTimeoutError(err) ? "timeout" : "error";
    console.warn(`[draft-email] research perplexity:${queryType} ${outcome}:`, err instanceof Error ? err.message : err);
    return { content: "", citations: [] };
  }
}

async function firecrawlScrape(apiKey: string, domain: string): Promise<string> {
  const url = domain.startsWith("http") ? domain : `https://${domain}`;
  try {
    const res = await fetchWithTimeout(
      "https://api.firecrawl.dev/v1/scrape",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          url,
          formats: ["markdown"],
          onlyMainContent: true,
          excludeTags: ["nav", "footer", "script", "style"],
        }),
      },
      15000
    );
    if (!res.ok) {
      console.warn(`[draft-email] research firecrawl:site http_error status=${res.status}`);
      return "";
    }
    const data = await res.json() as { success?: boolean; data?: { markdown?: string } };
    const md = data?.data?.markdown ?? "";
    console.info(`[draft-email] research firecrawl:site ok chars=${Math.min(md.length, 4000)}`);
    return md.slice(0, 4000);
  } catch (err) {
    const outcome = isTimeoutError(err) ? "timeout" : "error";
    console.warn(`[draft-email] research firecrawl:site ${outcome}:`, err instanceof Error ? err.message : err);
    return "";
  }
}

// ─── Pure prompt builder (extracted so brand framing is unit-testable) ──
// Mirrors person-brief.ts: the route loads + tenant-scopes the contact,
// account, briefing, research, and microsite state, then hands them here.
// Brand framing is strictly per-tenant — no "Dandy" string is hardcoded.
// Dandy (tenant 1) renders its old copy only because its Sales Console
// config seeds brandName "Dandy" + briefBlurb; other tenants supply their
// own, and a no-config tenant gets brand-neutral phrasing with no gaps.

export interface DraftEmailContactFields {
  firstName: string;
  lastName: string;
  title: string;
  titleLevel: string;
  contactRole: string;
  department: string;
  linkedinUrl: string;
  buyerPersona: string;
  contactTier: string;
}

export interface DraftEmailAccountFields {
  accountName: string;
  domain: string;
  industry: string;
  segment: string;
  dsoSize: string;
  privateEquityFirm: string;
  numLocations: number | null;
  abmTier: string;
  abmStage: string;
  practiceSegment: string;
  msaSigned: string;
  enterprisePilot: string;
  city: string;
  state: string;
  accountNotes: string;
}

export interface DraftEmailResearch {
  person: string;
  company: string;
  linkedin: string;
  site: string;
}

export interface DraftEmailPromptArgs {
  brandCtx: SalesBrandContext;
  contact: DraftEmailContactFields;
  account: DraftEmailAccountFields;
  briefing: BriefingData | null;
  research: DraftEmailResearch;
  /** Whether a published microsite hotlink exists for this contact. */
  hasMicrosite: boolean;
  /**
   * Research already digested into dated facts and date-checked in code
   * (lib/sales/draftResearch). When present it replaces the raw research
   * prose; null/absent = the digest was unavailable, use the raw research.
   */
  qualified?: QualifiedFacts | null;
  /** Injected for deterministic dates in tests; defaults to now. */
  now?: Date;
}

export const DRAFT_EMAIL_SYSTEM_MSG =
  "You are a senior cold email copywriter. Your emails follow one rule above all: every sentence advances a single argument. Problem → Proof → Ask, all on the same theme. No tangents. Output only the email as requested.";

export function buildDraftEmailPrompt(args: DraftEmailPromptArgs): {
  systemMsg: string;
  prompt: string;
} {
  const { brandCtx, contact, account, briefing, research, hasMicrosite } = args;

  // ─── Brand-derived framing (per-tenant; never hardcodes "Dandy") ───
  const tenantBrandName = brandCtx.brandName || "our team";
  const tenantBrandBlurb = brandCtx.briefBlurb
    ? `${tenantBrandName} — ${brandCtx.briefBlurb}`
    : tenantBrandName;
  const tenantIntroLine = brandCtx.salesIntroLine
    || `You write short, human cold emails for ${tenantBrandBlurb}.`;
  const valuePropPairs = Array.isArray(brandCtx.valuePropPairs) ? brandCtx.valuePropPairs : [];

  const {
    firstName, lastName, title, titleLevel, contactRole,
    department, linkedinUrl, buyerPersona, contactTier,
  } = contact;
  const {
    accountName, domain, industry, segment, dsoSize, privateEquityFirm,
    numLocations, abmTier, abmStage, practiceSegment, msaSigned,
    enterprisePilot, city, state, accountNotes,
  } = account;
  const {
    person: personResearch,
    company: companyResearch,
    linkedin: linkedinResearch,
    site: siteResearch,
  } = research;

  const fullName = [firstName, lastName].filter(Boolean).join(" ") || "the contact";

  const micrositeNote = hasMicrosite
    ? `A personalized microsite for ${accountName} is already live. Reference it with the exact placeholder [MICROSITE_URL], laid out so the link never sits mid-sentence: end the lead-in with a colon, put [MICROSITE_URL] alone on the next line, then the short CTA question on its own line. Example:
I put together a quick look at how ${tenantBrandName} would work for ${accountName}:
[MICROSITE_URL]
Worth a quick call?
Never put punctuation or words on the same line as [MICROSITE_URL]. Do NOT invent a URL — always use the literal placeholder; the system will swap it for the real link.`
    : "No microsite exists for this contact yet. Do NOT mention a microsite, a page, a link, or anything the recipient should click on. Do NOT include the placeholder [MICROSITE_URL] anywhere.";

  // Per-tenant naming & phrasing rules (brand/legal copy constraints). Editable
  // in brand settings ("Customer naming rules"); injected verbatim so the model
  // can't paraphrase an approved proof point into language the brand disallows.
  const customerRules = brandCtx.customerNameRules?.trim() ?? "";

  const noPersonInfo = !personResearch || personResearch.includes("No person-level information found");
  const noCompanyNews = !companyResearch || companyResearch.includes("No recent company news found");
  const noLinkedIn = !linkedinResearch || linkedinResearch.includes("No LinkedIn") || linkedinResearch.includes("no public");
  const researchIsWeak = noPersonInfo && noCompanyNews && noLinkedIn;

  const researchBlock = args.qualified ? formatQualifiedFacts(args.qualified) : [
    researchIsWeak
      ? `⚠️ RESEARCH WAS THIN — web searches returned very little about ${fullName} or ${accountName}. Rely on the ACCOUNT INTELLIGENCE briefing below and default to a role-specific pain point hook. Do NOT invent facts or cite unverified sources.`
      : "",
    `=== PERSON RESEARCH: ${fullName} ===`,
    noPersonInfo
      ? `No public information found for ${fullName}. Do NOT invent person-level hooks.`
      : personResearch,
    "",
    `=== LINKEDIN / PROFESSIONAL PRESENCE: ${fullName} ===`,
    noLinkedIn
      ? `No LinkedIn activity found for ${fullName}.`
      : linkedinResearch,
    "",
    `=== COMPANY NEWS: ${accountName} ===`,
    noCompanyNews
      ? `No recent company news found for ${accountName} (last 6 months). Use a pain point hook instead.`
      : companyResearch,
    "",
    siteResearch
      ? `=== COMPANY WEBSITE (${domain}) ===\n${siteResearch}`
      : domain
        ? `=== COMPANY WEBSITE ===\nCould not retrieve content from ${domain}.`
        : "",
  ].filter(Boolean).join("\n");

  // ─── Build contact/account context ────────────────────────
  const locationStr = [city, state].filter(Boolean).join(", ");
  const accountContext = [
    `Company: ${accountName}`,
    industry          && `Industry: ${industry}`,
    segment           && `Segment: ${segment}`,
    practiceSegment   && `Practice Profile: ${practiceSegment}`,
    dsoSize           && `DSO Size: ${dsoSize}`,
    numLocations      && `Locations: ${numLocations}`,
    privateEquityFirm && `PE-backed by: ${privateEquityFirm}`,
    locationStr       && `HQ: ${locationStr}`,
    abmTier           && `ABM Tier: ${abmTier}`,
    abmStage          && `ABM Stage: ${abmStage}`,
    (msaSigned === "1" || /closed.?won/i.test(abmStage)) && `MSA Status: Enterprise MSA already signed`,
    enterprisePilot === "1" && `Pilot Status: Enterprise pilot already underway`,
    domain            && `Website: ${domain}`,
    accountNotes      && `Notes: ${accountNotes}`,
  ].filter(Boolean).join("\n");

  const contactContext = [
    `Name: ${fullName}`,
    title             && `Title: ${title}`,
    titleLevel        && `Seniority: ${titleLevel}`,
    contactRole       && `Functional Role: ${contactRole}`,
    department        && `Department: ${department}`,
    buyerPersona      && `Buyer Persona: ${buyerPersona}`,
    contactTier       && `ABM Contact Tier: ${contactTier}`,
    linkedinUrl       && `LinkedIn: ${linkedinUrl}`,
  ].filter(Boolean).join("\n");

  // ─── Build briefing block ──────────────────────────────────
  const briefingBlock = (() => {
    if (!briefing) return null;
    const parts: string[] = [];
    if (briefing.overview) parts.push(`Overview: ${briefing.overview}`);
    const sl = briefing.sizeAndLocations;
    if (sl) {
      if (sl.locationCount) parts.push(`Locations: ${sl.locationCount}`);
      if (sl.headquarters)  parts.push(`HQ: ${sl.headquarters}`);
      if (sl.regions?.length) parts.push(`Regions: ${sl.regions.join(", ")}`);
      if (sl.ownership)     parts.push(`Ownership structure: ${sl.ownership}`);
    }
    if (briefing.organizationalModel) parts.push(`Org model: ${briefing.organizationalModel}`);
    if (briefing.leadership?.length) {
      parts.push(`Leadership: ${briefing.leadership.map(l => `${l.name} (${l.title})`).join(", ")}`);
    }
    if (briefing.recentNews?.length) {
      parts.push("\nRECENT NEWS (only use if < 6 months old):");
      briefing.recentNews.slice(0, 3).forEach(n => {
        parts.push(`- ${n.headline}${n.date ? ` (${n.date})` : ""}: ${n.summary}`);
      });
    }
    const fit = briefing.fitAnalysis;
    if (fit) {
      if (fit.primaryValueProp)   parts.push(`\nPrimary value prop for this account: ${fit.primaryValueProp}`);
      if (fit.keyPainPoints?.length) parts.push(`Key pain points: ${fit.keyPainPoints.join(" | ")}`);
      if (fit.proofPoints?.length)   parts.push(`Proof points: ${fit.proofPoints.join(" | ")}`);
      if (fit.recommendedApproach)   parts.push(`Recommended approach: ${fit.recommendedApproach}`);
    }
    if (briefing.talkingPoints?.length) {
      parts.push(`\nTalking points:\n${briefing.talkingPoints.map(t => `- ${t}`).join("\n")}`);
    }
    if (briefing.buyingCommittee?.length) {
      const persona = [titleLevel, contactRole, title].filter(Boolean).join(" ").toLowerCase();
      let matched = briefing.buyingCommittee[0];
      for (const m of briefing.buyingCommittee) {
        if (persona && m.role.toLowerCase().split(/[\s,/]+/).some(w => persona.includes(w))) {
          matched = m;
          break;
        }
      }
      parts.push(`\nFor this persona (${matched.role}):`);
      parts.push(`  Pain points: ${matched.painPoints}`);
      parts.push(`  Recommended message: ${matched.recommendedMessage}`);
    }
    return parts.join("\n");
  })();

  // ─── Dates ────────────────────────────────────────────────
  const today = args.now ?? new Date();
  const cutoff = new Date(today);
  cutoff.setMonth(cutoff.getMonth() - 6);
  const todayStr  = today.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  const cutoffStr = cutoff.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

  // Build the THEME OPTIONS section from this tenant's configured
  // pain/proof pairs. If a tenant hasn't seeded any, we fall back to a
  // generic prompt-time instruction that tells the model to pick a
  // role-appropriate pain/proof itself based on the account briefing —
  // never leaking another tenant's customer names or stats.
  const themeOptionsSection = valuePropPairs.length > 0
    ? [
        "THEME OPTIONS (pick exactly one — match the role; if no exact role match, pick the closest):",
        "",
        ...valuePropPairs.flatMap(p => {
          const rolesLine = (p.roles ?? []).filter(Boolean).join(" / ");
          const header = rolesLine
            ? `For ${rolesLine} → Theme: "${p.theme}"`
            : `Theme: "${p.theme}"`;
          return [header, `  Pain: ${p.pain}`, `  Proof: ${p.proof}`, ""];
        }),
      ].join("\n").trimEnd()
    : [
        "THEME GUIDANCE:",
        "Pick ONE pain point relevant to this person's role and ONE proof point that directly answers it.",
        "Draw the proof point only from the ACCOUNT INTELLIGENCE briefing or verified research above.",
        "Do NOT invent customer names, statistics, or case studies.",
      ].join("\n");

  const prompt = `${tenantIntroLine}

⚠️ RECENCY RULE — READ THIS BEFORE LOOKING AT THE RESEARCH:
Today's date is ${todayStr}. The 6-month cutoff is ${cutoffStr}.
ANY news, event, quote, hire, or announcement that occurred BEFORE ${cutoffStr} must be completely ignored as a hook.
If you are not certain something happened after ${cutoffStr}, do NOT use it as a hook.
If you are unsure whether a NEWS item is recent, don't present it as news.
This applies to news and events only — it does NOT stop you personalizing (see PERSONAL CONTEXT below).

✅ PERSONAL CONTEXT IS NOT NEWS — USE IT:
Durable facts about ${firstName || "this person"} and ${accountName} have no expiry and SHOULD be used to make the email specific to them:
- their current role and remit, and how long they've been in it (starting or being promoted into the role within the last 12 months counts — "new in seat" is a strong, natural angle)
- their career background, when it explains what they care about
- the company's real footprint: number of locations, regions/provinces/states, ownership model, growth strategy
- priorities they or the company have stated publicly
State these plainly as things you know — never as "I saw you recently…" unless it is genuinely recent news.
When the research or briefing has a detail like this that fits your theme, use one — it is what makes the email theirs rather than one that could go to anyone with the same job title. Don't force a detail that doesn't fit the theme.

⚠️ LOCATION MILESTONE RULE:
Our database shows ${accountName} currently has ${numLocations ?? "an unknown number of"} locations.
If research mentions them "opening their Nth location" and N is less than or equal to ${numLocations ?? 0}, that milestone is CLEARLY OLD — they've grown past it. Do NOT use it as a hook under any circumstances. Treat it as outdated regardless of how it's dated.

⚠️ LINKEDIN PROFILE RULE:
LinkedIn profile pages are NOT news sources. Career history, "About" sections, job descriptions, and company milestones listed on a LinkedIn profile are biographical, not current events — they can be years old.
Do NOT use a LinkedIn profile page as evidence that something happened recently.
Only present LinkedIn content as NEWS if the research contains a specific, dated post or article by the person published after ${cutoffStr}.
A LinkedIn profile IS a fine source for personal context: current title, when they started the role, remit, and background.

⚠️ TITLE RULE:
The CRM title in CONTACT below can be out of date. If the research clearly shows a different current title for ${firstName || "this person"} at ${accountName}, trust the research when choosing the angle, and report it on the TITLE_UPDATE line.

The research below was gathered before writing. Only use items that clearly fall after ${cutoffStr}.

HOOK PRIORITY ORDER (always follow this):
1. BEST: A specific, recent (post-${cutoffStr}) fact about ${firstName} personally — a talk they gave, a quote, a post, a career move, a published article
2. GOOD: A specific, recent (post-${cutoffStr}) company event — acquisition, expansion, new market, leadership hire
3. STILL PERSONAL: Their role-specific pain point, made concrete with PERSONAL CONTEXT (their remit, tenure, or the company's actual footprint) — use this when there is no recent news
4. LAST RESORT: A plain role-based pain point — ONLY when research and briefing contain nothing specific about this person or company

Do NOT mix levels 1 and 2. If you found a person-level hook, use that. Do not also mention company news.

=== RESEARCH FINDINGS ===
${researchBlock}
${briefingBlock ? `\n=== ACCOUNT INTELLIGENCE (pre-generated briefing) ===\n${briefingBlock}` : ""}

=== CONTACT ===
${contactContext}

=== ACCOUNT ===
${accountContext}

=== HOW TO WRITE THIS EMAIL ===

You are writing a 3-sentence cold email. The #1 rule: EVERY SENTENCE MUST ADVANCE ONE SINGLE ARGUMENT. The email should read like one connected thought — not three unrelated ideas stitched together.

STEP 1 — PICK ONE THEME
Before writing anything, choose ONE theme that connects a pain point to a proof point. The theme is the throughline of the entire email. Every sentence must serve this theme.

Pick the theme based on this person's role:

${themeOptionsSection}

STEP 2 — WRITE THREE SENTENCES, ALL ON-THEME

Sentence 1 (THE PROBLEM): Name the specific pain from your chosen theme, anchored in something true about THIS person or company from the research or briefing — a recent hook if you have one, otherwise personal context (e.g. their remit or time in seat, the real number of locations, the regions they span). Use real specifics, not "across locations" or "at scale". Only if nothing specific exists, state the pain plainly as it applies to their role at ${accountName}.

Sentence 2 (THE PROOF): State the ONE proof point from your chosen theme. This sentence should feel like the natural answer to sentence 1. It should make the reader think "oh, someone already solved this."

Sentence 3 (THE ASK): A low-pressure CTA that connects back to the theme. Reference ${accountName} by name, written exactly as "${accountName}" — never add a legal suffix, segment, or office tag. If a microsite exists, follow the microsite layout below.

THE COHERENCE TEST — Read your three sentences back. If you removed the greeting and sign-off, would a stranger understand what single argument you're making? If any sentence feels like it belongs in a different email, rewrite it.
${customerRules ? `
=== CUSTOMER NAMING & PHRASING RULES (MANDATORY — these override your own wording) ===
Follow these exactly, even when paraphrasing, shortening, or rewording a proof point:
${customerRules}
` : ""}
=== ROLE RELEVANCE RULE ===
Before choosing a theme, ask: "Is this directly relevant to what THIS PERSON cares about in THEIR ROLE?"
- A same-store revenue stat is NOT relevant to an IT Manager
- An acquisition hook is NOT relevant to a CDO unless it creates a clinical challenge
- A financial metric is NOT relevant to a Clinical Director
- If research is company-level but not relevant to THIS person's function, lead with a role-specific pain point instead

=== EMAIL FORMAT ===
Subject: [short subject line that reflects your chosen theme — 6 words max]

Hi ${firstName || "[First Name]"},

[Sentence 1: the problem]

[Sentence 2: the proof]

[Sentence 3: the ask]

Best,

=== EMAIL RULES ===
- 3 sentences max in the body. One sentence per line. Blank line between each.
- Every sentence must serve the same theme. No tangents, no bonus stats, no "also."
- ONE proof point per email. Never stack multiple numbers or combine stats.
- Sound like a real person texting a colleague, not a sales rep reading a script
- Keep it under 70 words in the body (excluding greeting, link and sign-off)
- RECENCY RULE: Only present something as news if it clearly happened after ${cutoffStr}. Personal context (role, tenure, footprint) is always usable.
- Never open with: "I hope", "My name is", "I'm reaching out", "I came across your profile"
- No buzzwords: leverage, synergy, streamline, revolutionize, game-changer, innovative solution, transform, empower, robust, cutting-edge
- Don't over-explain ${tenantBrandName} — one clause about what they do is plenty
- If a microsite exists, use the placeholder [MICROSITE_URL] exactly once, alone on its own line (it does not count as a sentence)
- CTA should be low-commitment ("Worth a quick call?" / "Happy to share how?" / "Open to a 15-min chat?")
- End with "Best,"
- Do NOT say "I saw on LinkedIn", "according to LinkedIn", or attribute any source in the email body. State facts plainly.
- Do NOT attribute a fact to LinkedIn unless a linkedin.com URL is actually present in the research sources.

${micrositeNote}

After "Best," on a new line, write exactly:
HOOK_SOURCE: [paste the full URL of the specific page you used for the opening hook, or write "pain point" if you used a role-based pain point instead of research]
THEME: [write the theme you chose, e.g. "Remakes are silently destroying margin"]
PERSONALIZATION: [in under 15 words, the specific fact about this person or company the email uses, e.g. "6 months into the Chief of Staff role; 400+ clinics across 3 provinces" — or "none" if the email uses nothing specific to them]
TITLE_UPDATE: [their current title per the research, ONLY if it clearly differs from the CRM title — otherwise "none"]

Output only the email followed by the HOOK_SOURCE, THEME, PERSONALIZATION and TITLE_UPDATE lines. Nothing else.`;

  return { systemMsg: DRAFT_EMAIL_SYSTEM_MSG, prompt };
}

export interface ResearchQueryInputs {
  fullName: string;
  title: string;
  accountName: string;
  /** Account industry — drives the vertical hint; empty = no industry filter. */
  industry: string;
  /** Account segment — also contributes to the vertical hint. */
  segment: string;
  numLocations: number | null;
  privateEquityFirm: string;
  linkedinUrl: string;
  domain: string;
}

export interface ResearchQueries {
  /** Derived vertical hint ("industry, segment"); empty = search the whole web. */
  industryHint: string;
  personQuery: string;
  companyQuery: string;
  linkedinQuery: string;
  /** Perplexity site-fallback query (used only when there is no Firecrawl key). */
  siteQuery: string;
}

/**
 * Build the Perplexity research prompts for a prospect. These MUST stay
 * vertical-neutral: this is a multi-tenant app, so the only industry context
 * comes from the account's own `industry`/`segment` fields via `industryHint`.
 * An empty hint means "search the whole web with no industry filter" — never
 * bake a single vertical (e.g. dental/DSO) into these strings.
 */
export function buildResearchQueries(input: ResearchQueryInputs): ResearchQueries {
  const {
    fullName, title, accountName, industry, segment,
    numLocations, privateEquityFirm, linkedinUrl, domain,
  } = input;

  // Industry context for the research queries, derived from the account so
  // searches are never hardcoded to a single vertical (this is a multi-tenant
  // app). An empty hint means "search the whole web with no industry filter".
  const industryHint = [industry, segment].filter(Boolean).join(", ").trim();

  // ── Person-specific search: talks, quotes, interviews, articles ──
  const personQuery = `Find public professional information about this specific person for a B2B sales outreach:

Name: ${fullName}
Title: ${title || "unknown"}
Company: ${accountName}

Search broadly across the web for:
- "${fullName}" conference talk, keynote, panel, or presentation${industryHint ? ` (${industryHint})` : ""}
- "${fullName}" quoted or interviewed in news outlets, trade publications, podcasts, or industry blogs
- "${fullName}" authored article, LinkedIn post, or published content
- "${fullName}" award, recognition, or leadership mention
- Any professional achievement, career move, or public statement from the last 6 months

Be specific. Include exact quotes, dates, and sources when found. If nothing found, say "No person-level information found."`;

  // ── Company news search: expansion, acquisition, growth signals ──
  const companyQuery = `Find recent company news about ${accountName} for a B2B sales team:

Company: ${accountName}${segment ? ` (${segment})` : ""}${numLocations ? `, ${numLocations} locations` : ""}${privateEquityFirm ? `, PE-backed by ${privateEquityFirm}` : ""}

Search for:
- "${accountName}" expansion, new locations, acquisition, merger — 2025 or 2026
- "${accountName}" press release, funding, leadership hire, partnership
- "${accountName}"${industryHint ? ` ${industryHint}` : ""} industry news, job postings signaling growth

Return ONLY recent news (last 6 months). If nothing found, say "No recent company news found." Be brief.`;

  // ── LinkedIn: broad web search for this person's profile + activity ──
  const linkedinQuery = linkedinUrl
    ? `Look up ${fullName}'s LinkedIn profile at ${linkedinUrl} and also search the web for any of their recent LinkedIn posts, comments, or professional activity.

Also search: "${fullName}" site:linkedin.com OR "${fullName}" "${accountName}" LinkedIn

Extract:
- How long they've been in their current role and what they did before
- Any recent posts, shared articles, or comments (last 6 months) — what topics do they engage with?
- Career trajectory and stated professional priorities
- Any shared content about growth, operations, technology, or${industryHint ? ` ${industryHint}` : ""} industry trends

Be specific. If LinkedIn content is behind a paywall, report what's visible from search snippets.`
    : `Search for "${fullName}" "${accountName}" on LinkedIn and across the web.
Find their career background, current role details, any public posts or professional activity, and stated interests.
Only report what you can confirm from public sources.`;

  // ── Perplexity site fallback (used only when no Firecrawl key) ──
  const siteQuery = `Summarize the key facts about ${accountName} from their website at ${domain}. Focus on:
- What type of organization they are and what they do
- Number of locations or practices
- Geographic footprint (states, regions)
- Any stated growth strategy, M&A activity, or expansion plans
- Key leadership or brand positioning
Be factual and specific. Only include what's on the site.`;

  return { industryHint, personQuery, companyQuery, linkedinQuery, siteQuery };
}

export interface CitationRelevanceInputs {
  firstName: string;
  lastName: string;
  accountName: string;
  domain: string;
  /** Account industry — the ONLY source of vertical "keep" terms; empty = neutral. */
  industry: string;
  /** Account segment — also contributes vertical terms; empty = neutral. */
  segment: string;
  /**
   * Tenant-curated trusted research domains (from Brand Settings → Sales
   * Console). Treated like the vertical-neutral trusted-domain list, but
   * tenant-specific. Empty/omitted = today's neutral behavior.
   */
  trustedResearchDomains?: string[];
}

const VERTICAL_TERM_STOPWORDS = new Set([
  "and", "the", "for", "with", "inc", "llc", "ltd", "co", "corp", "company",
  "group", "holdings", "enterprise", "enterprises", "mid", "market", "midmarket",
  "smb", "b2b", "b2c", "national", "regional", "global", "other", "general",
  "industry", "industries", "sector", "services", "solutions",
]);

/**
 * Derive vertical "keep" terms from the account's own industry/segment.
 * Multi-tenant safe: the only vertical bias comes from the account itself, never
 * a hardcoded vertical (e.g. dental/DSO). Empty industry/segment → no terms →
 * neutral citation ranking. Common size/legal stopwords are dropped so a segment
 * like "Mid-Market" or "Enterprise" can't over-match unrelated URLs.
 */
export function deriveVerticalSourceTerms(industry: string, segment: string): string[] {
  const seen = new Set<string>();
  for (const raw of [industry, segment]) {
    if (!raw) continue;
    for (const word of raw.toLowerCase().split(/[^a-z0-9]+/)) {
      const w = word.trim();
      if (w.length > 2 && !VERTICAL_TERM_STOPWORDS.has(w)) seen.add(w);
    }
  }
  return [...seen];
}

/**
 * Build the predicate that decides whether a Perplexity citation URL is relevant
 * enough to surface as a research source. MUST stay vertical-neutral: Perplexity
 * often returns junk citations (random government PDFs, pharma sites, disease
 * databases) and we only keep plausibly-relevant ones.
 *
 * Industry-specific "keep" terms are derived solely from the account's own
 * industry/segment via {@link deriveVerticalSourceTerms} — never a hardcoded
 * vertical. The trusted-domain list is limited to vertical-neutral sources
 * (news/PR wires, business-intel databases, LinkedIn) that aid prospect
 * research in any industry. An account with no industry/segment gets no
 * vertical boosting at all.
 */
export function buildCitationRelevanceCheck(
  input: CitationRelevanceInputs
): (url: string) => boolean {
  const { firstName, lastName, accountName, domain, industry, segment } = input;

  const normalizedDomain = domain
    ? domain.replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0].toLowerCase()
    : "";

  const relevanceTerms = [
    firstName?.toLowerCase(),
    lastName?.toLowerCase(),
    accountName?.toLowerCase(),
    normalizedDomain,
  ].filter((t): t is string => Boolean(t));

  // Vertical-neutral trusted domains: news/PR wires, business-intelligence
  // databases, and LinkedIn are useful for prospect research in any industry.
  // Tenant-curated trusted research domains (e.g. their industry's trade
  // journals) are appended so citations rank toward sources THIS tenant trusts.
  // They're normalized to bare hostnames upstream; we lowercase/strip again here
  // defensively in case a caller passes raw values. Empty list = no change.
  const trustedDomains = [
    "linkedin.com",
    "prnewswire.com", "businesswire.com", "globenewswire.com",
    "bloomberg.com", "reuters.com", "pitchbook.com", "crunchbase.com",
    ...(input.trustedResearchDomains ?? [])
      .map(d => (typeof d === "string"
        ? d.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0]
        : ""))
      .filter(d => d.length > 0),
  ];

  // Industry-specific keep terms come ONLY from the account (multi-tenant safe).
  const verticalTerms = deriveVerticalSourceTerms(industry, segment);

  return function isCitationRelevant(url: string): boolean {
    const lower = url.toLowerCase();
    // Always keep the company's own domain.
    if (normalizedDomain && lower.includes(normalizedDomain)) return true;
    // Keep vertical-neutral trusted news/business databases.
    if (trustedDomains.some(d => lower.includes(d))) return true;
    // Keep if URL or path contains the person's or company's name.
    if (relevanceTerms.some(term => term.length > 2 && lower.includes(term))) return true;
    // Keep sources matching the account's own industry/segment (if any).
    if (verticalTerms.some(term => lower.includes(term))) return true;
    // Filter out everything else — random government, pharma, disease DBs, etc.
    return false;
  };
}

// POST /sales/draft-email — rich cold email using all account/contact fields + Perplexity research + Firecrawl site crawl
router.post("/draft-email", requireAuth, async (req, res): Promise<void> => {
  const tenantId = getTenantId(req, res); if (tenantId === null) return;
  // Rate limit: max 10 AI requests per minute per tenant
  const tenantKey = `draft-email-${tenantId}`;
  if (!checkAIRateLimit(tenantKey)) {
    res.status(429).json({ error: "Too many AI requests. Please wait a minute before trying again." });
    return;
  }

  const { contactId, accountId } = req.body;
  // refresh=true redoes the web research instead of reusing the saved copy.
  const refresh = req.body?.refresh === true;
  const t0 = Date.now();

  const ai = getAIClient();
  if (!ai) {
    res.status(503).json({ error: "AI not configured. Set AI integration or OPENAI_API_KEY." });
    return;
  }

  try {
    // ─── 0. Load this tenant's Sales Console brand context ─────
    // All hard-coded "Dandy"/customer-name strings have been removed
    // from the prompt — the tenant configures these in Brand Settings →
    // Sales Console. When unset we fall back to generic phrasing so we
    // never accidentally leak another tenant's brand.
    const brandCtx = await getSalesBrandContext(tenantId);

    // ─── 1. Load contact ────────────────────────────────────────
    let firstName = "";
    let lastName = "";
    let title = "";
    let titleLevel = "";
    let contactRole = "";
    let department = "";
    let linkedinUrl = "";
    let contactEmail = "";
    let buyerPersona = "";
    let contactTier = "";

    let verifiedContactId: number | null = null;
    let contactRow: typeof salesContactsTable.$inferSelect | null = null;
    let accountRow: typeof salesAccountsTable.$inferSelect | null = null;
    if (contactId) {
      const [c] = await db.select().from(salesContactsTable)
        .where(and(eq(salesContactsTable.id, Number(contactId)), eq(salesContactsTable.tenantId, tenantId)));
      if (c) {
        verifiedContactId = c.id;
        contactRow = c;
        firstName    = c.firstName ?? "";
        lastName     = c.lastName ?? "";
        title        = c.title ?? "";
        titleLevel   = c.titleLevel ?? "";
        contactRole  = c.contactRole ?? "";
        department   = c.department ?? "";
        linkedinUrl  = c.linkedinUrl ?? "";
        contactEmail = c.email ?? "";
        buyerPersona = c.role ?? "";
        contactTier  = c.tier ?? "";
      }
    }

    // ─── 2. Load account ────────────────────────────────────────
    let accountName = "";
    let domain = "";
    let industry = "";
    let segment = "";
    let dsoSize = "";
    let privateEquityFirm = "";
    let numLocations: number | null = null;
    let abmTier = "";
    let abmStage = "";
    let practiceSegment = "";
    let msaSigned = "";
    let enterprisePilot = "";
    let city = "";
    let state = "";
    let accountNotes = "";

    if (accountId) {
      const [a] = await db.select().from(salesAccountsTable)
        .where(and(eq(salesAccountsTable.id, Number(accountId)), eq(salesAccountsTable.tenantId, tenantId)));
      if (a) {
        accountRow = a;
        // Prospect-facing name: strip CRM decoration ("- Strat HQ", "Inc.") even
        // from a stored displayName, so it never lands in the email.
        accountName       = cleanAccountDisplayName(a.displayName || a.name);
        domain            = a.domain ?? "";
        industry          = a.industry ?? "";
        segment           = a.segment ?? "";
        dsoSize           = a.dsoSize ?? "";
        privateEquityFirm = a.privateEquityFirm ?? "";
        numLocations      = a.numLocations ?? null;
        abmTier           = a.abmTier ?? "";
        abmStage          = a.abmStage ?? "";
        practiceSegment   = a.practiceSegment ?? "";
        msaSigned         = a.msaSigned ?? "";
        enterprisePilot   = a.enterprisePilot ?? "";
        city              = a.city ?? "";
        state             = a.state ?? "";
        accountNotes      = a.notes ?? "";
      }
    }

    // ─── 3. Load account briefing ───────────────────────────────
    let briefing: BriefingData | null = null;
    if (accountId) {
      const [br] = await db.select().from(salesBriefingsTable)
        .where(and(
          eq(salesBriefingsTable.tenantId, tenantId),
          eq(salesBriefingsTable.accountId, Number(accountId)),
        ))
        .orderBy(desc(salesBriefingsTable.updatedAt))
        .limit(1);
      if (br?.briefingData && (br.briefingData as Record<string, unknown>).overview) {
        briefing = br.briefingData as BriefingData;
      }
    }

    // ─── 4. Hotlink check ────────────────────────────────────────
    // Pick the most recent active hotlink for this contact, if any, and build
    // the public microsite URL from it. We'll inject the real URL into the
    // email body below so reps don't have to look anything up.
    let hasMicrosite = false;
    let micrositeUrl: string | null = null;
    let micrositeHotlinkId: number | null = null;
    let micrositePageId: number | null = null;
    // Where this tenant's /p/<token> links live; the composer needs it to swap in another page.
    const linkOrigin = await getTenantOutboundOrigin(tenantId, req);
    if (verifiedContactId !== null) {
      // Hotlinks have no tenantId column — gate on the verified, tenant-scoped
      // contact ID loaded above so we can never leak a foreign tenant's hotlink.
      // Also require the linked page to be PUBLISHED; we never share or
      // auto-insert links to draft / pending-review microsites.
      const [hl] = await db.select({ token: salesHotlinksTable.token, id: salesHotlinksTable.id, pageId: salesHotlinksTable.pageId })
        .from(salesHotlinksTable)
        .innerJoin(lpPagesTable, eq(salesHotlinksTable.pageId, lpPagesTable.id))
        .where(and(
          eq(salesHotlinksTable.contactId, verifiedContactId),
          eq(salesHotlinksTable.isActive, true),
          eq(lpPagesTable.status, "published"),
          // Never auto-insert a link to a private page for someone who can't see it.
          visiblePagesWhere(req.authUser),
        ))
        .orderBy(desc(salesHotlinksTable.createdAt))
        .limit(1);
      if (hl?.token) {
        hasMicrosite = true;
        micrositeUrl = `${linkOrigin}/p/${hl.token}`;
        micrositeHotlinkId = hl.id;
        micrositePageId = hl.pageId;
      }
    }

    const fullName = [firstName, lastName].filter(Boolean).join(" ") || "the contact";

    // ─── 5. Research: Perplexity (news + LinkedIn) + Firecrawl (site) — all parallel ────
    const PERPLEXITY_KEY = process.env.PERPLEXITY_API_KEY;
    const FIRECRAWL_KEY  = process.env.FIRECRAWL_API_KEY;

    let personResearch   = "";
    let companyResearch  = "";
    let linkedinResearch = "";
    let siteResearch     = "";
    const allCitations: string[] = [];

    // Research queries are built vertical-neutral (see buildResearchQueries):
    // the only industry context comes from the account's own fields.
    const { personQuery, companyQuery, linkedinQuery, siteQuery } = buildResearchQueries({
      fullName, title, accountName, industry, segment,
      numLocations, privateEquityFirm, linkedinUrl, domain,
    });

    // Saved research: the person/company searches are reused for about a week and the
    // website read for about a month, so Regenerate (and a second draft for the same
    // person) skips straight to writing. The key ties a saved copy to who it was about.
    interface ContactResearch { key: string; person: string; company: string; linkedin: string; citations: string[]; facts: ResearchFact[] | null; currentTitle: string }
    interface SiteResearch { key: string; site: string; citations: string[]; source: "firecrawl" | "perplexity" }
    const contactKey = [fullName, title, accountName, linkedinUrl].join("|").toLowerCase();
    const siteKey = domain.toLowerCase();
    const [cachedContact, cachedSite] = await Promise.all([
      !refresh && verifiedContactId !== null
        ? readResearchCache<ContactResearch>(tenantId, "contact", verifiedContactId, contactKey, CONTACT_RESEARCH_TTL_MS)
        : null,
      !refresh && accountRow && domain
        ? readResearchCache<SiteResearch>(tenantId, "account", accountRow.id, siteKey, ACCOUNT_SITE_TTL_MS)
        : null,
    ]);
    let siteSource: "firecrawl" | "perplexity" | null = null;
    let siteCitations: string[] = [];

    const researchTasks: Promise<void>[] = [];

    if (cachedContact) {
      personResearch = cachedContact.payload.person ?? "";
      companyResearch = cachedContact.payload.company ?? "";
      linkedinResearch = cachedContact.payload.linkedin ?? "";
      allCitations.push(...(cachedContact.payload.citations ?? []));
    } else if (PERPLEXITY_KEY && accountName) {
      researchTasks.push(
        bestEffort("perplexity person", perplexitySearch(PERPLEXITY_KEY, personQuery, "person"), { content: "", citations: [] as string[] })
          .then(r => { personResearch = r.content; allCitations.push(...r.citations); }),
        bestEffort("perplexity company", perplexitySearch(PERPLEXITY_KEY, companyQuery, "company"), { content: "", citations: [] as string[] })
          .then(r => { companyResearch = r.content; allCitations.push(...r.citations); }),
        bestEffort("perplexity linkedin", perplexitySearch(PERPLEXITY_KEY, linkedinQuery, "linkedin"), { content: "", citations: [] as string[] })
          .then(r => { linkedinResearch = r.content; allCitations.push(...r.citations); }),
      );
    }

    if (cachedSite) {
      siteResearch = cachedSite.payload.site ?? "";
      siteSource = siteResearch ? cachedSite.payload.source : null;
      siteCitations = cachedSite.payload.citations ?? [];
    } else if (FIRECRAWL_KEY && domain) {
      researchTasks.push(
        bestEffort("firecrawl scrape", firecrawlScrape(FIRECRAWL_KEY, domain), "")
          .then(r => { siteResearch = r; siteSource = r ? "firecrawl" : null; }),
      );
    } else if (PERPLEXITY_KEY && domain && accountName) {
      // Fallback: use Perplexity for site if no Firecrawl key
      researchTasks.push(
        bestEffort("perplexity site", perplexitySearch(PERPLEXITY_KEY, siteQuery, "site", [domain]), { content: "", citations: [] as string[] })
          .then(r => { siteResearch = r.content; siteSource = r.content ? "perplexity" : null; siteCitations = r.citations; }),
      );
    }

    await Promise.all(researchTasks);
    allCitations.push(...siteCitations);
    const tResearch = Date.now();

    // Digest: raw research → dated facts; code (not the writer) then decides what is recent.
    // Saved with the research. A failed digest is null → the writer gets the raw research as before.
    const now = new Date();
    let digestFacts: ResearchFact[] | null = cachedContact?.payload.facts ?? null;
    let researchedTitle = cachedContact?.payload.currentTitle ?? "";
    if (!digestFacts) {
      const digest = await digestResearch({ fullName, title, accountName, person: personResearch, linkedin: linkedinResearch, company: companyResearch, site: siteResearch, today: now });
      digestFacts = digest?.facts ?? null;
      researchedTitle = digest?.currentTitle ?? "";
    }
    const qualified = digestFacts ? qualifyFacts(digestFacts, now) : null;
    const tDigest = Date.now();

    // Save what was gathered live. Not awaited: the draft shouldn't wait on it.
    // An all-empty result isn't saved, so a transient search outage isn't remembered for a week.
    if (!cachedContact && verifiedContactId !== null && (personResearch || companyResearch || linkedinResearch)) {
      void writeResearchCache(tenantId, "contact", verifiedContactId, {
        key: contactKey, person: personResearch, company: companyResearch, linkedin: linkedinResearch,
        citations: allCitations.filter(u => !siteCitations.includes(u)), facts: digestFacts, currentTitle: researchedTitle,
      });
    }
    if (!cachedSite && accountRow && siteResearch && siteSource) {
      void writeResearchCache(tenantId, "account", accountRow.id, { key: siteKey, site: siteResearch, citations: siteCitations, source: siteSource });
    }
    const researchCachedAt = cachedContact?.fetchedAt ?? null;

    const noPersonInfo = !personResearch || personResearch.includes("No person-level information found");
    const noCompanyNews = !companyResearch || companyResearch.includes("No recent company news found");
    const noLinkedin = !linkedinResearch.trim();
    const noSite = !siteResearch.trim();

    // Telemetry: surface when research quietly came back empty across the board,
    // so "no research found" reports are diagnosable from logs without guesswork.
    // The per-call helpers above already log each ok/timeout/http_error outcome;
    // this is the route-level rollup. No effect on the email output.
    if (noPersonInfo && noCompanyNews && noLinkedin && noSite) {
      console.warn(
        `[draft-email] research thin: no usable research for ${fullName} @ ${accountName || "unknown"} ` +
        `(perplexity_key=${!!PERPLEXITY_KEY} firecrawl_key=${!!FIRECRAWL_KEY} domain=${!!domain} citations=${allCitations.length})`
      );
    }

    // ─── 6-8. Build the brand-aware prompt (per-tenant; extracted) ──
    const { systemMsg, prompt } = buildDraftEmailPrompt({
      brandCtx,
      contact: {
        firstName, lastName, title, titleLevel, contactRole,
        department, linkedinUrl, buyerPersona, contactTier,
      },
      account: {
        accountName, domain, industry, segment, dsoSize, privateEquityFirm,
        numLocations, abmTier, abmStage, practiceSegment, msaSigned,
        enterprisePilot, city, state, accountNotes,
      },
      briefing,
      research: {
        person: personResearch,
        company: companyResearch,
        linkedin: linkedinResearch,
        site: siteResearch,
      },
      hasMicrosite,
      qualified,
      now,
    });

    // The contact brief is written alongside the email from the same research, and saved to
    // the contact, so the rep never has to ask for it separately. It never slows the email
    // down: if it isn't finished when the email is, the reply says so (briefPending) and the
    // composer picks the saved brief up from GET /contacts/:id/brief a moment later.
    const researchText = { person: personResearch, linkedin: linkedinResearch, company: companyResearch, site: siteResearch };
    const briefPromise: Promise<string | null> = contactRow && accountRow
      ? bestEffort("draft-email contact brief", (async () => {
          const text = await generateContactBriefText({ contact: contactRow!, account: accountRow!, briefing, researchText, brandCtx });
          await persistContactBrief(tenantId, contactRow!.id, text).catch((err) => console.error("persistContactBrief failed (non-fatal):", err));
          return text as string | null;
        })(), null)
      : Promise.resolve(null);

    // ─── 9. Call AI ───────────────────────────────────────────────
    const response = await fetchWithTimeout(
      `${ai.baseURL}/chat/completions`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ai.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "gpt-5",
          ...writerEffort(),
          messages: [
            { role: "system", content: systemMsg },
            { role: "user", content: prompt },
          ],
        }),
      },
      45000
    );

    let raw = "";
    if (!response.ok) {
      // Fallback to Gemini if OpenAI fails
      const geminiBase = process.env.AI_INTEGRATIONS_GEMINI_BASE_URL;
      const geminiKey = process.env.AI_INTEGRATIONS_GEMINI_API_KEY || process.env.GEMINI_API_KEY;
      if (geminiBase && geminiKey) {
        console.warn("OpenAI failed, falling back to Gemini for draft email");
        const geminiRes = await fetchWithTimeout(
          `${geminiBase}/chat/completions`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${geminiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model: "gemini-2.5-flash",
              temperature: 0.85,
              messages: [
                { role: "system", content: systemMsg },
                { role: "user", content: prompt },
              ],
            }),
          },
          30000
        );
        if (!geminiRes.ok) {
          const err = await geminiRes.text();
          console.error("Gemini fallback also failed:", geminiRes.status, err.slice(0, 500));
          res.status(502).json({ error: `AI provider error (OpenAI ${response.status}, Gemini ${geminiRes.status}). Please try again.` });
          return;
        }
        const geminiData = await geminiRes.json() as { choices?: Array<{ message?: { content?: string } }> };
        raw = geminiData.choices?.[0]?.message?.content ?? "";
      } else {
        const err = await response.text();
        console.error("AI error:", response.status, err.slice(0, 500));
        res.status(502).json({ error: `AI provider error (${response.status}). Please try again in a moment.` });
        return;
      }
    } else {
      const data = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
      raw = data.choices?.[0]?.message?.content ?? "";
    }

    const subjectMatch = raw.match(/^Subject:\s*(.+)/m);
    let subject = subjectMatch?.[1]?.trim() ?? "";
    let body = raw;
    if (subjectMatch) {
      const idx = raw.indexOf(subjectMatch[0]);
      body = raw.slice(idx + subjectMatch[0].length).replace(/^\s*\n/, "").trim();
    }

    // ─── Substitute [MICROSITE_URL] placeholder with the real hotlink URL ──
    // If a hotlink exists, swap every placeholder variant for the real URL so
    // the rep can send the email without editing. If no hotlink exists, scrub
    // any stray placeholder the model may have leaked despite the instruction.
    const placeholderRe = /\[\s*microsite[\s_-]*url\s*\]|\{\{\s*microsite[\s_-]*url\s*\}\}/gi;
    if (micrositeUrl) {
      body = body.replace(placeholderRe, micrositeUrl);
      subject = subject.replace(placeholderRe, micrositeUrl);
    } else {
      // Strip leaked placeholders (and a trailing " — " / " - " / ": " before them, if any)
      // so the email reads cleanly even if the model ignored the instruction.
      body = body
        .replace(/\s*[—\-:]\s*\[\s*microsite[\s_-]*url\s*\]/gi, "")
        .replace(/\s*[—\-:]\s*\{\{\s*microsite[\s_-]*url\s*\}\}/gi, "")
        .replace(placeholderRe, "")
        .replace(/[ \t]+\n/g, "\n");
      subject = subject.replace(placeholderRe, "").trim();
    }

    // Extract the trailing metadata lines and strip them from the displayed body
    const meta = extractDraftMeta(body);
    body = meta.body;
    const hookSourceRaw = meta.hookSource;
    const hookSource = (hookSourceRaw && hookSourceRaw.toLowerCase() !== "pain point") ? hookSourceRaw : null;
    const emailTheme = meta.theme;

    // Normalize section spacing so each part (greeting, problem, proof, ask,
    // sign-off) reads on its own — the composer textarea preserves newlines
    // verbatim and the model is inconsistent about leaving a blank line between
    // sentences.
    body = signOff(spaceOutEmailSections(body), req.authUser?.name ?? "");

    // ─── Filter citations to only relevant sources ─────────────────
    // Perplexity often returns junk citations (random government PDFs, pharma
    // sites, disease databases) when it can't find specific info. Keep only
    // plausibly-relevant URLs. The relevance check is vertical-neutral: any
    // industry preference is derived from THIS account's industry/segment, so
    // non-dental tenants get no dental-specific source boosting.
    const isCitationRelevant = buildCitationRelevanceCheck({
      firstName, lastName, accountName, domain, industry, segment,
      trustedResearchDomains: brandCtx.trustedResearchDomains,
    });

    const sources: string[] = [];
    if (hookSource && hookSource.startsWith("http") && !sources.includes(hookSource)) {
      sources.push(hookSource);
    }
    if (siteSource === "firecrawl" && domain && siteResearch) {
      const siteUrl = domain.startsWith("http") ? domain : `https://${domain}`;
      if (!sources.includes(siteUrl)) sources.push(siteUrl);
    }
    for (const url of allCitations) {
      if (url && !sources.includes(url) && isCitationRelevant(url)) sources.push(url);
    }

    // Task #1138 — advisory fact detection for the (ephemeral) email draft. No
    // persistent flag/gate; the composer surfaces a soft "review before sending"
    // notice. Best-effort so detection never blocks the draft.
    const factWarnings: FactWarning[] = await bestEffort(
      "draft-email fact detection",
      detectAdvisoryFacts(tenantId, { subject, body }),
      [],
    );
    if (factWarnings.length > 0) {
      trackFactEvent("fact_flag_advisory_detected", { tenantId, source: "draft-email", count: factWarnings.length });
    }

    const tWrite = Date.now();
    // Include the brief only if it is already done; never wait on it.
    const PENDING = Symbol("pending");
    const briefNow = await Promise.race([briefPromise, new Promise<typeof PENDING>((r) => setTimeout(() => r(PENDING), 50))]);
    const brief = briefNow === PENDING ? null : briefNow;
    const briefPending = briefNow === PENDING;
    const timings = { researchMs: tResearch - t0, digestMs: tDigest - tResearch, writeMs: tWrite - tDigest, totalMs: Date.now() - t0 };
    console.info(`[draft-email] timings ${JSON.stringify(timings)} cachedResearch=${!!cachedContact} cachedSite=${!!cachedSite} digest=${qualified ? `${qualified.news.length}news/${qualified.context.length}ctx/${qualified.dropped}dropped` : "unavailable"} brief=${brief ? "inline" : briefPending ? "pending" : "none"}`);
    // The digest reads the current title straight from the research; prefer it over the writer's guess.
    const titleUpdate = (researchedTitle || meta.titleUpdate || "").trim();

    res.json({
      subject,
      body,
      brief,
      briefPending,
      // When the research behind this draft was gathered, if it was reused (null = gathered just now).
      researchCachedAt: researchCachedAt ? researchCachedAt.toISOString() : null,
      // Facts cleared for use, for the composer's research summary (null = digest unavailable).
      researchFacts: qualified ? { news: qualified.news.length, context: qualified.context.length, dropped: qualified.dropped } : null,
      timings,
      factWarnings,
      hasMicrosite,
      micrositeUrl,
      micrositeHotlinkId,
      micrositePageId,
      linkOrigin,
      // Prospect-facing account name (CRM decoration stripped), for wording added client-side.
      accountName,
      contactEmail,
      hookSource: hookSource ?? (hookSourceRaw === "pain point" ? "pain point" : null),
      emailTheme: emailTheme || null,
      // What the email actually used about this person/company (null = generic).
      personalization: meta.personalization || null,
      // Research-found current title when it differs from the CRM title.
      titleUpdate: titleUpdate && titleUpdate.toLowerCase() !== title.trim().toLowerCase() ? titleUpdate : null,
      researchUsed:   !noPersonInfo || !noCompanyNews || !!linkedinResearch,
      siteResearched: !!siteResearch,
      siteSource:     siteResearch ? siteSource : null,
      sources,
      researchText,
    });
  } catch (err) {
    console.error("POST /sales/draft-email error:", err);
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `Failed to generate email draft: ${message}` });
  }
});

export default router;
