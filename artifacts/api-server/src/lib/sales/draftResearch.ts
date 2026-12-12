/**
 * Draft Email research: the cache, and the "digest" that turns raw web
 * research prose into dated, sourced facts.
 *
 * Why a digest: the email writer used to be handed raw search prose and told
 * to judge recency itself, which it did badly in both directions (using stale
 * news, or throwing away everything). Now one fast extraction step lists the
 * facts with their dates, and CODE decides what counts as recent
 * (qualifyFacts). The writer only chooses among facts already cleared, or
 * uses none.
 */
import { and, eq } from "drizzle-orm";
import { db, salesResearchCacheTable } from "@workspace/db";
import { fetchWithTimeout, getAIClient } from "../ai-utils";

// ─── Cache ───────────────────────────────────────────────────

export const CONTACT_RESEARCH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const ACCOUNT_SITE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export type ResearchScope = "contact" | "account";

/**
 * Read a cached research payload if it is fresh and was gathered for the same
 * inputs (`key`: e.g. the person's name/title/company, so an edited contact
 * isn't served research about who they used to be). Best-effort: any failure
 * reads as a miss, so research just runs live.
 */
export async function readResearchCache<T>(tenantId: number, scope: ResearchScope, refId: number, key: string, ttlMs: number, now = Date.now()): Promise<{ payload: T; fetchedAt: Date } | null> {
  try {
    const [row] = await db.select().from(salesResearchCacheTable)
      .where(and(eq(salesResearchCacheTable.tenantId, tenantId), eq(salesResearchCacheTable.scope, scope), eq(salesResearchCacheTable.refId, refId)))
      .limit(1);
    if (!row) return null;
    const payload = row.payload as { key?: string } | null;
    if (!payload || payload.key !== key) return null;
    if (now - new Date(row.fetchedAt).getTime() > ttlMs) return null;
    return { payload: payload as T, fetchedAt: new Date(row.fetchedAt) };
  } catch (err) {
    console.warn("[draft-email] research cache read failed (running live):", err instanceof Error ? err.message : err);
    return null;
  }
}

/** Store a research payload. Best-effort: a failed write only costs the next draft its head start. */
export async function writeResearchCache(tenantId: number, scope: ResearchScope, refId: number, payload: { key: string } & Record<string, unknown>): Promise<void> {
  try {
    const now = new Date();
    await db.insert(salesResearchCacheTable)
      .values({ tenantId, scope, refId, payload, fetchedAt: now })
      .onConflictDoUpdate({
        target: [salesResearchCacheTable.tenantId, salesResearchCacheTable.scope, salesResearchCacheTable.refId],
        set: { payload, fetchedAt: now },
      });
  } catch (err) {
    console.warn("[draft-email] research cache write failed:", err instanceof Error ? err.message : err);
  }
}

// ─── Digest ──────────────────────────────────────────────────

export interface ResearchFact {
  /** One plain sentence. */
  fact: string;
  /** When it happened/started: "YYYY-MM-DD", "YYYY-MM", "YYYY", or null when the research gives no date. */
  date: string | null;
  about: "person" | "company";
  /** "event" = news that happened at a point in time; "context" = a durable truth (role, remit, footprint, background). */
  kind: "event" | "context";
  /** Source URL when the research names one. */
  source: string | null;
  /** 3 = speaks directly to what this person owns in their role; 2 = relevant to the company conversation; 1 = trivia. */
  relevance: 1 | 2 | 3;
}

export interface DigestInput {
  fullName: string;
  title: string;
  accountName: string;
  person: string;
  linkedin: string;
  company: string;
  site: string;
  today: Date;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

export function buildDigestPrompt(i: DigestInput): string {
  const block = (label: string, text: string) => (text.trim() ? `--- ${label} ---\n${text.trim().slice(0, 6000)}\n` : "");
  return `Today is ${iso(i.today)}. Below is raw web research gathered for a sales rep about one person and their company.

Person: ${i.fullName}${i.title ? ` (CRM title: ${i.title})` : ""}
Company: ${i.accountName}

Extract the facts a rep could actually use. Return JSON: {"currentTitle": string|null, "facts": [ ... ]} where each fact is
{"fact": string, "date": string|null, "about": "person"|"company", "kind": "event"|"context", "source": string|null, "relevance": 1|2|3}

Rules:
- "fact": one plain sentence, specific (names, numbers, places). No hedging, no "according to".
- "date": when it happened or started, as "YYYY-MM-DD", "YYYY-MM" or "YYYY" — ONLY if the research states or clearly implies it. Never guess a date; use null.
- "kind": "event" for something that happened at a point in time (a talk, quote, post, hire, acquisition, opening, funding). "context" for durable truths: current role and remit, when they started it, career background, number of locations, regions, ownership, stated strategy.
  A person starting their current role is "context" with the start date in "date".
- "relevance": 3 if it speaks directly to what this person owns in their role; 2 if it matters to a conversation with this company; 1 if it is trivia or only loosely related.
- "source": the URL the research gives for it, else null.
- "currentTitle": the person's current title at ${i.accountName} if the research states it clearly, else null.
- Only facts actually present in the research. Do not infer, embellish or merge. If the research says nothing was found, return {"currentTitle": null, "facts": []}.
- At most 12 facts, most useful first. Skip anything about a different person or company with a similar name.

${block("PERSON RESEARCH", i.person)}${block("LINKEDIN / PROFESSIONAL PRESENCE", i.linkedin)}${block("COMPANY NEWS", i.company)}${block("COMPANY WEBSITE", i.site)}`;
}

const DATE_RE = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;

/** Tolerant parse of the digest model's JSON; drops anything malformed rather than failing the draft. */
export function parseDigest(raw: string): { facts: ResearchFact[]; currentTitle: string } | null {
  let j: unknown;
  try {
    j = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, "").trim());
  } catch {
    return null;
  }
  const obj = (j && typeof j === "object" ? j : {}) as { facts?: unknown; currentTitle?: unknown };
  if (!Array.isArray(obj.facts)) return null;
  const facts: ResearchFact[] = [];
  for (const f of obj.facts as Array<Record<string, unknown>>) {
    if (!f || typeof f.fact !== "string" || !f.fact.trim()) continue;
    const date = typeof f.date === "string" && DATE_RE.test(f.date.trim()) ? f.date.trim() : null;
    const source = typeof f.source === "string" && /^https?:\/\//i.test(f.source.trim()) ? f.source.trim() : null;
    const rel = Number(f.relevance);
    facts.push({
      fact: f.fact.trim().slice(0, 400),
      date,
      about: f.about === "company" ? "company" : "person",
      kind: f.kind === "event" ? "event" : "context",
      source,
      relevance: rel === 3 ? 3 : rel === 2 ? 2 : 1,
    });
    if (facts.length >= 12) break;
  }
  return { facts, currentTitle: typeof obj.currentTitle === "string" ? obj.currentTitle.trim().slice(0, 200) : "" };
}

/**
 * Latest moment a (possibly partial) date could refer to: "2026-06" → end of
 * June 2026. Used so "June 2026" counts as inside a window that starts
 * mid-June. Returns null for a missing/invalid date.
 */
export function latestPossible(date: string | null): Date | null {
  const m = date ? DATE_RE.exec(date) : null;
  if (!m) return null;
  const y = Number(m[1]);
  if (m[3]) return new Date(Date.UTC(y, Number(m[2]) - 1, Number(m[3]), 23, 59, 59));
  if (m[2]) return new Date(Date.UTC(y, Number(m[2]), 0, 23, 59, 59)); // day 0 of next month = last day of this one
  return new Date(Date.UTC(y, 11, 31, 23, 59, 59));
}

export interface QualifiedFacts {
  /** Dated events inside the news window: may be presented as news. */
  news: ResearchFact[];
  /** Durable context: usable any time, stated plainly. */
  context: ResearchFact[];
  /** How many facts were dropped as stale, undated news, or trivia. */
  dropped: number;
}

/**
 * The recency and relevance gate, in code. An event is news only when it has
 * a date that could fall inside the last `newsMonths` (default 6) and is not
 * in the future; a year-only date never qualifies as news. Undated or old
 * events are dropped, never passed along as "maybe". Context is kept. Trivia
 * (relevance 1) is dropped either way. Strongest first.
 */
export function qualifyFacts(facts: ResearchFact[], now: Date, newsMonths = 6): QualifiedFacts {
  const cutoff = new Date(now);
  cutoff.setMonth(cutoff.getMonth() - newsMonths);
  const out: QualifiedFacts = { news: [], context: [], dropped: 0 };
  for (const f of facts) {
    if (f.relevance < 2) { out.dropped++; continue; }
    if (f.kind === "context") { out.context.push(f); continue; }
    const latest = latestPossible(f.date);
    const yearOnly = !!f.date && f.date.length === 4;
    const earliest = f.date ? new Date(`${f.date.padEnd(7, "-01").padEnd(10, "-01")}T00:00:00Z`) : null;
    if (latest && !yearOnly && latest >= cutoff && earliest && earliest <= now) out.news.push(f);
    else out.dropped++;
  }
  const byStrength = (a: ResearchFact, b: ResearchFact) => b.relevance - a.relevance || (b.date ?? "").localeCompare(a.date ?? "");
  out.news.sort(byStrength);
  out.context.sort(byStrength);
  return out;
}

/** The research section of the writer's prompt, built from facts already cleared by qualifyFacts. */
export function formatQualifiedFacts(q: QualifiedFacts): string {
  const line = (f: ResearchFact) =>
    `- ${f.date ? `[${f.date}] ` : ""}(${f.about}${f.relevance === 3 ? ", directly relevant to their role" : ""}) ${f.fact}${f.source ? ` — source: ${f.source}` : ""}`;
  if (q.news.length === 0 && q.context.length === 0) {
    return "No usable research: nothing recent or specific was found about this person or company. Write from a role-based pain point. Do NOT invent facts.";
  }
  return [
    "These facts were extracted from web research and date-checked in code. Nothing else from the web is available, and nothing outside this list may be stated as fact about them.",
    "",
    "RECENT NEWS (confirmed inside the last 6 months — may be presented as news):",
    q.news.length ? q.news.map(line).join("\n") : "- none",
    "",
    "PERSONAL CONTEXT (durable — state plainly as something you know, never as \"I saw you recently…\"):",
    q.context.length ? q.context.map(line).join("\n") : "- none",
    "",
    "USE YOUR JUDGMENT: use a fact only when it genuinely sharpens the theme you chose for this person's role. One well-chosen fact beats two. If nothing here connects to the theme, use none — a clean role-based pain point is better than a forced hook.",
  ].join("\n");
}

/**
 * Run the digest on a fast JSON-extraction model. Returns null on any failure
 * (no AI client, timeout, bad JSON) so the caller falls back to handing the
 * writer the raw research, exactly as before the digest existed.
 */
export async function digestResearch(input: DigestInput): Promise<{ facts: ResearchFact[]; currentTitle: string } | null> {
  if (![input.person, input.linkedin, input.company, input.site].some((t) => t.trim())) return { facts: [], currentTitle: "" };
  const ai = getAIClient();
  if (!ai) return null;
  try {
    const res = await fetchWithTimeout(`${ai.baseURL}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ai.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: "You extract dated facts from research notes as strict JSON. You never add facts that are not in the notes." },
          { role: "user", content: buildDigestPrompt(input) },
        ],
      }),
    }, 15000);
    if (!res.ok) {
      console.warn(`[draft-email] digest http_error status=${res.status}`);
      return null;
    }
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const parsed = parseDigest(data.choices?.[0]?.message?.content ?? "");
    if (!parsed) console.warn("[draft-email] digest returned unparseable JSON");
    return parsed;
  } catch (err) {
    console.warn("[draft-email] digest failed:", err instanceof Error ? err.message : err);
    return null;
  }
}
