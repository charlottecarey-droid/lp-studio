import { describe, expect, it } from "vitest";

import {
  buildDraftEmailPrompt,
  spaceOutEmailSections,
  type DraftEmailPromptArgs,
  type DraftEmailContactFields,
  type DraftEmailAccountFields,
  type DraftEmailResearch,
} from "./draft-email";
import type { SalesBrandContext } from "../../lib/salesBrandContext";

// ─── Fixtures ──────────────────────────────────────────────
// Minimal contact/account/research inputs — only the fields the
// prompt builder reads need to be populated.
const CONTACT: DraftEmailContactFields = {
  firstName: "Jordan",
  lastName: "Avery",
  title: "VP of Operations",
  titleLevel: "VP",
  contactRole: "Operations",
  department: "Operations",
  linkedinUrl: "",
  buyerPersona: "Economic Buyer",
  contactTier: "Tier 1",
};

const ACCOUNT: DraftEmailAccountFields = {
  accountName: "Summit Dental Group",
  domain: "summitdental.com",
  industry: "Dental",
  segment: "Mid-Market",
  dsoSize: "Medium",
  privateEquityFirm: "",
  numLocations: 12,
  abmTier: "Tier 1",
  abmStage: "",
  practiceSegment: "",
  msaSigned: "",
  enterprisePilot: "",
  city: "Austin",
  state: "TX",
  accountNotes: "",
};

const RESEARCH: DraftEmailResearch = {
  person: "",
  company: "",
  linkedin: "",
  site: "",
};

function makeBrandCtx(overrides: Partial<SalesBrandContext> = {}): SalesBrandContext {
  return {
    tenantId: 1,
    brandName: "",
    tagline: "",
    taglines: [],
    defaultCtaUrl: "",
    chilipiperUrl: "",
    senderName: "",
    senderLocalPart: "",
    sendingDomain: "",
    brandedEmailSubdomain: "",
    replyTo: "",
    notificationsLocalPart: "notifications",
    emailSignature: "",
    emailFooter: "",
    salesIntroLine: "",
    briefBlurb: "",
    useBuiltInExemplars: false,
    customerNameRules: "",
    valuePropPairs: [],
    trustedResearchDomains: [],
    ...overrides,
  };
}

function buildPrompt(
  brandCtx: SalesBrandContext,
  overrides: Partial<DraftEmailPromptArgs> = {},
): string {
  const { prompt } = buildDraftEmailPrompt({
    brandCtx,
    contact: CONTACT,
    account: ACCOUNT,
    briefing: null,
    research: RESEARCH,
    hasMicrosite: false,
    // Pin the date so recency-rule lines are deterministic across runs.
    now: new Date("2026-06-02T00:00:00Z"),
    ...overrides,
  });
  return prompt;
}

describe("buildDraftEmailPrompt — per-tenant brand framing", () => {
  it("frames a non-Dandy tenant (Royal Design) with its own brand and never leaks 'Dandy'", () => {
    const prompt = buildPrompt(
      makeBrandCtx({
        tenantId: 2,
        brandName: "Royal Design",
        briefBlurb: "a premium interior design studio",
        valuePropPairs: [
          {
            roles: ["Operations"],
            theme: "Project margins leak in handoffs",
            pain: "Design rework eats project profit",
            proof: "Studios cut rework 30% with shared specs",
          },
        ],
      }),
    );

    // Intro line is derived from the tenant's own brand name + blurb.
    expect(prompt).toContain(
      "You write short, human cold emails for Royal Design — a premium interior design studio.",
    );
    // The "don't over-explain" rule names the tenant's brand, not Dandy.
    expect(prompt).toContain("Don't over-explain Royal Design");
    // The tenant's value-prop pair drives the THEME OPTIONS section.
    expect(prompt).toContain('Theme: "Project margins leak in handoffs"');
    expect(prompt).toContain("Pain: Design rework eats project profit");
    // Critical isolation guarantee: no Dandy framing leaks in.
    expect(prompt).not.toMatch(/dandy/i);
  });

  it("honors a tenant's explicit salesIntroLine voice override", () => {
    const prompt = buildPrompt(
      makeBrandCtx({
        tenantId: 3,
        brandName: "Northwind Labs",
        salesIntroLine: "You write crisp, technical cold emails for Northwind Labs engineers.",
      }),
    );

    expect(prompt).toContain(
      "You write crisp, technical cold emails for Northwind Labs engineers.",
    );
    expect(prompt).toContain("Don't over-explain Northwind Labs");
    expect(prompt).not.toMatch(/dandy/i);
  });

  it("preserves the original Dandy (tenant 1) framing", () => {
    const prompt = buildPrompt(
      makeBrandCtx({
        tenantId: 1,
        brandName: "Dandy",
        briefBlurb: "a dental lab and clinical performance platform for DSOs",
        valuePropPairs: [
          {
            roles: ["Operations"],
            theme: "Remakes are silently destroying margin",
            pain: "Remakes erode lab spend and chair time",
            proof: "DSOs cut remakes 40% with Dandy",
          },
        ],
      }),
    );

    expect(prompt).toContain(
      "You write short, human cold emails for Dandy — a dental lab and clinical performance platform for DSOs.",
    );
    expect(prompt).toContain("Don't over-explain Dandy");
    expect(prompt).toContain('Theme: "Remakes are silently destroying margin"');
  });

  it("injects per-tenant customerNameRules verbatim as a mandatory phrasing rule", () => {
    const rule =
      'NEVER write that DCA consolidated practices "down to one"; always say "through a strategic partnership with Dandy".';
    const prompt = buildPrompt(
      makeBrandCtx({ tenantId: 1, brandName: "Dandy", customerNameRules: rule }),
    );

    expect(prompt).toContain("CUSTOMER NAMING & PHRASING RULES");
    expect(prompt).toContain(rule);
  });

  it("omits the phrasing-rules section entirely when customerNameRules is empty", () => {
    const prompt = buildPrompt(makeBrandCtx({ tenantId: 2, brandName: "Royal Design" }));
    expect(prompt).not.toContain("CUSTOMER NAMING & PHRASING RULES");
  });

  it("produces a coherent, brand-neutral prompt for a no-config tenant", () => {
    const prompt = buildPrompt(makeBrandCtx({ tenantId: 99 }));

    // No brand name → neutral "our team" framing in the intro line.
    expect(prompt).toContain("You write short, human cold emails for our team.");
    expect(prompt).toContain("Don't over-explain our team");
    // No value-prop pairs → the generic THEME GUIDANCE fallback, which
    // explicitly forbids inventing customer names/stats.
    expect(prompt).toContain("THEME GUIDANCE:");
    expect(prompt).toContain("Do NOT invent customer names, statistics, or case studies.");
    // No other tenant's brand leaks into the neutral fallback.
    expect(prompt).not.toMatch(/dandy/i);
    // No dangling template gaps from unfilled brand fields.
    expect(prompt).not.toContain("{{");
    expect(prompt).not.toContain("}}");
    // No stray "for  —" (empty brand name) or "for ." artifacts.
    expect(prompt).not.toContain("emails for  —");
    expect(prompt).not.toContain("emails for .");
  });
});

describe("spaceOutEmailSections", () => {
  it("inserts a blank line between sentences that arrived on consecutive lines", () => {
    const raw = "Hi Jason,\n\nProblem sentence.\nProof sentence.\nAsk sentence?\nBest,";
    expect(spaceOutEmailSections(raw)).toBe(
      "Hi Jason,\n\nProblem sentence.\n\nProof sentence.\n\nAsk sentence?\n\nBest,",
    );
  });

  it("collapses runs of blank lines and trailing whitespace to a single blank line", () => {
    const raw = "Hi Jason,   \n\n\n\nProblem.\n   \nProof.\n\n";
    expect(spaceOutEmailSections(raw)).toBe("Hi Jason,\n\nProblem.\n\nProof.");
  });
});

describe("draft email post-processing", () => {
  it("splits the metadata lines off the body and treats 'none' as absent", async () => {
    const { extractDraftMeta } = await import("./draft-email");
    const m = extractDraftMeta("Hi Ada,\n\nBody.\n\nBest,\nHOOK_SOURCE: pain point\nTHEME: Remakes\nPERSONALIZATION: [6 months into the role; 400+ clinics]\nTITLE_UPDATE: none");
    expect(m.body).toBe("Hi Ada,\n\nBody.\n\nBest,");
    expect(m.hookSource).toBe("pain point");
    expect(m.theme).toBe("Remakes");
    expect(m.personalization).toBe("6 months into the role; 400+ clinics");
    expect(m.titleUpdate).toBe("");
  });
  it("signs a bare closing with the sender's first name only", async () => {
    const { signOff } = await import("./draft-email");
    expect(signOff("Hi,\n\nBest,", "Charlotte Carey")).toBe("Hi,\n\nBest,\nCharlotte");
    expect(signOff("Hi,\n\nBest,", "")).toBe("Hi,\n\nBest,");
    expect(signOff("Hi,\n\nBest,", "a@b.com")).toBe("Hi,\n\nBest,");
    expect(signOff("Hi,\n\nBest,\nSam", "Charlotte")).toBe("Hi,\n\nBest,\nSam");
  });
  it("tells the model to personalize from durable context and lay the link out on its own line", () => {
    const prompt = buildPrompt(makeBrandCtx(), { hasMicrosite: true });
    expect(prompt).toContain("PERSONAL CONTEXT IS NOT NEWS");
    expect(prompt).toContain("PERSONALIZATION:");
    expect(prompt).toMatch(/\n\[MICROSITE_URL\]\n/);
  });
});

describe("draft email — digested research", () => {
  it("hands the writer only code-cleared facts in place of raw research prose", () => {
    const prompt = buildPrompt(makeBrandCtx(), {
      research: { person: "RAW PERSON PROSE", company: "RAW COMPANY PROSE", linkedin: "", site: "" },
      qualified: {
        news: [{ fact: "Spoke at the DSO Summit", date: "2026-05-01", about: "person", kind: "event", source: "https://x.com/a", relevance: 3 }],
        context: [{ fact: "Runs 12 locations in Texas", date: null, about: "company", kind: "context", source: null, relevance: 2 }],
        dropped: 2,
      },
    });
    expect(prompt).toContain("[2026-05-01] (person, directly relevant to their role) Spoke at the DSO Summit");
    expect(prompt).toContain("Runs 12 locations in Texas");
    expect(prompt).toContain("USE YOUR JUDGMENT");
    expect(prompt).not.toContain("RAW PERSON PROSE");
    expect(prompt).not.toContain("RAW COMPANY PROSE");
  });
  it("falls back to the raw research when the digest is unavailable", () => {
    const prompt = buildPrompt(makeBrandCtx(), { research: { person: "RAW PERSON PROSE", company: "", linkedin: "", site: "" }, qualified: null });
    expect(prompt).toContain("RAW PERSON PROSE");
  });
});
