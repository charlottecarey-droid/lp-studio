import { describe, expect, it } from "vitest";
import { audienceOf, parseRequestsTab, planRequests, sf15, tierOf, writesFor, OWNED_COLUMNS, STATUS_CREATED, STATUS_EXISTING, type PlanContext, type RequestsTab } from "./giftRequestRows";

const HEADER = ["Send?", "First name", "Company", "Email", "Rep email", "SF account ID", "SF contact ID", "Last name", "Title", "Gift tier", "Email template (pick one or write your own)", "Personal note"];
const row = (send: string, first: string, company: string, email: string, rep = "rep@dandy.test", extra: Partial<Record<"tier" | "template" | "note" | "acct" | "contact", string>> = {}) =>
  [send, first, company, email, rep, extra.acct ?? "", extra.contact ?? "", "Lee", "", extra.tier ?? "", extra.template ?? "", extra.note ?? ""];
const tab = (...rows: string[][]): RequestsTab => {
  const t = parseRequestsTab([HEADER, ...rows]);
  if (typeof t === "string") throw new Error(t);
  return t;
};
const ctx = (over: Partial<PlanContext> = {}): PlanContext => ({
  existing: new Map(), isRep: (e) => e === "rep@dandy.test", tiersReady: new Set(["premium", "mid", "swag"]), defaultTier: "mid", limit: 25, maxNote: 600, ...over,
});

describe("gift requests tab", () => {
  it("reads the sheet's columns and plans the owned columns on the right", () => {
    const t = tab(row("Yes", "Jordan", "Acme", "Jordan@Acme.com"), row("", "Sam", "Acme", "sam@acme.com"), ["", "", "", ""]);
    expect(t.rows.map((r) => [r.row, r.send, r.email])).toEqual([[2, true, "jordan@acme.com"], [3, false, "sam@acme.com"]]);
    expect(t.addHeaders).toEqual({ names: [OWNED_COLUMNS.status, OWNED_COLUMNS.link, OWNED_COLUMNS.created], startCol: 12 });
    expect(t.owned).toEqual({ status: 12, link: 13, created: 14 });
  });
  it("uses owned columns already on the tab, wherever they are", () => {
    const t = parseRequestsTab([["Gift link", ...HEADER, "LP Studio status"], ["https://x.test/p/1", ...row("Yes", "Jo", "Acme", "jo@acme.com"), "Page created"]]) as RequestsTab;
    expect(t.owned.link).toBe(0);
    expect(t.owned.status).toBe(13);
    expect(t.addHeaders.names).toEqual([OWNED_COLUMNS.created]);
    expect(t.rows[0].link).toBe("https://x.test/p/1");
  });
  it("treats every row as a request when the tab has no Send? column", () => {
    const t = parseRequestsTab([["First name", "Company", "Email", "Rep email"], ["Jo", "Acme", "jo@acme.com", "rep@dandy.test"]]) as RequestsTab;
    expect(t.hasSendColumn).toBe(false);
    expect(t.rows[0].send).toBe(true);
  });
  it("says why a tab can't be read", () => {
    expect(parseRequestsTab([["Name", "Company"]])).toMatch(/first name.*email/);
    expect(parseRequestsTab([[]])).toMatch(/row 1 is empty/);
  });
});

describe("planning gift requests", () => {
  it("creates only rows marked yes that have no link", () => {
    const t = tab(row("Yes", "Jordan", "Acme", "jordan@acme.com", "rep@dandy.test", { tier: "Premium", note: "Thanks!", acct: "0015d00003ktffLAAQ", contact: "003Po0000210SxBIAU" }), row("", "Sam", "Acme", "sam@acme.com"));
    const plan = planRequests(t.rows, ctx());
    expect(plan.create).toHaveLength(1);
    expect(plan.create[0]).toMatchObject({ email: "jordan@acme.com", tier: "premium", audience: "customer", sfContactId: "003Po0000210SxB" });
    expect(plan.create[0].variables).toMatchObject({ first_name: "Jordan", company: "Acme", rep_email: "rep@dandy.test", personal_note: "Thanks!", sf_account_id: "0015d00003ktffL", sent_via: "email" });
    expect(plan.notes).toEqual([]);
  });
  it("never makes a second page for an email that has one", () => {
    const t = tab(row("Yes", "Jordan", "Acme", "jordan@acme.com"));
    const plan = planRequests(t.rows, ctx({ existing: new Map([["jordan@acme.com", "https://x.test/p/abc"]]) }));
    expect(plan.create).toEqual([]);
    expect(plan.notes).toEqual([{ fingerprint: t.rows[0].fingerprint, status: STATUS_EXISTING, link: "https://x.test/p/abc" }]);
  });
  it("makes one page when the same email is requested twice", () => {
    const t = tab(row("Yes", "Jordan", "Acme", "jordan@acme.com"), row("Yes", "Jordan", "Acme West", "jordan@acme.com"));
    expect(planRequests(t.rows, ctx()).create).toHaveLength(1);
  });
  it("explains rows it can't create", () => {
    const t = tab(
      row("Yes", "Jordan", "Acme", "not-an-email"),
      row("Yes", "", "Acme", "a@acme.com"),
      row("Yes", "Al", "Acme", "b@acme.com", ""),
      row("Yes", "Al", "Acme", "c@acme.com", "stranger@dandy.test"),
      row("Yes", "Al", "Acme", "d@acme.com", "rep@dandy.test", { tier: "Gold" }),
      row("Yes", "Al", "Acme", "e@acme.com", "rep@dandy.test", { tier: "Swag" }),
    );
    const plan = planRequests(t.rows, ctx({ tiersReady: new Set(["mid"]) }));
    expect(plan.create).toEqual([]);
    expect(plan.notes.map((n) => n.status)).toEqual([
      "Not created: the email address doesn't look right",
      "Not created: add a first name",
      "Not created: add the rep's email",
      "Not created: stranger@dandy.test isn't in Sales Reps in LP Studio",
      "Not created: gift tier must be Premium, Mid or Swag",
      "Waiting: no gift setup is saved for the Swag tier yet",
    ]);
  });
  it("doesn't rewrite a problem the row already shows", () => {
    const t = parseRequestsTab([[...HEADER, "LP Studio status"], [...row("Yes", "", "Acme", "a@acme.com"), "Not created: add a first name"]]) as RequestsTab;
    expect(planRequests(t.rows, ctx()).notes).toEqual([]);
  });
  it("stops at the run's limit and counts the rest", () => {
    const t = tab(row("Yes", "A", "Acme", "a@acme.com"), row("Yes", "B", "Acme", "b@acme.com"), row("Yes", "C", "Acme", "c@acme.com"));
    const plan = planRequests(t.rows, ctx({ limit: 2 }));
    expect(plan.create.map((c) => c.email)).toEqual(["a@acme.com", "b@acme.com"]);
    expect(plan.waiting).toBe(1);
  });
  it("reads tier and audience", () => {
    expect(tierOf("", "mid")).toBe("mid");
    expect(tierOf("Mid-tier", "premium")).toBe("mid");
    expect(tierOf("Dandy swag", "mid")).toBe("swag");
    expect(tierOf("Gold", "mid")).toBeNull();
    expect(audienceOf("", "Cold prospect")).toBe("prospect");
    expect(audienceOf("", "Existing customer")).toBe("customer");
    expect(audienceOf("Customer", "Cold prospect")).toBe("customer");
    expect(sf15("0015d00003ktffLAAQ")).toBe("0015d00003ktffL");
    expect(sf15("not an id")).toBe("");
  });
});

describe("writing back", () => {
  it("finds rows again after the tab is sorted, and links every row with that email", () => {
    const before = tab(row("Yes", "Jordan", "Acme", "jordan@acme.com"), row("Yes", "", "Acme", "sam@acme.com"));
    const plan = planRequests(before.rows, ctx());
    // Sorted the other way, with a new row on top and the same person on a second row.
    const after = tab(row("", "New", "Acme", "new@acme.com"), row("Yes", "", "Acme", "sam@acme.com"), row("Yes", "Jordan", "Acme", "jordan@acme.com"), row("Yes", "Jordan", "Acme West", "jordan@acme.com"));
    const writes = writesFor(after, new Map([["jordan@acme.com", "https://x.test/p/abc"]]), plan.notes, "2026-12-12");
    expect(writes).toEqual([
      { row: 3, col: 12, value: "Not created: add a first name" },
      { row: 4, col: 12, value: STATUS_CREATED }, { row: 4, col: 13, value: "https://x.test/p/abc" }, { row: 4, col: 14, value: "2026-12-12" },
      { row: 5, col: 12, value: STATUS_CREATED }, { row: 5, col: 13, value: "https://x.test/p/abc" }, { row: 5, col: 14, value: "2026-12-12" },
    ]);
  });
  it("leaves rows that are unmarked or already linked alone", () => {
    const t = parseRequestsTab([[...HEADER, "Gift link"], [...row("Yes", "Jo", "Acme", "jo@acme.com"), "https://x.test/p/1"], [...row("", "Al", "Acme", "al@acme.com"), ""]]) as RequestsTab;
    expect(writesFor(t, new Map([["jo@acme.com", "https://x.test/p/2"], ["al@acme.com", "https://x.test/p/3"]]), [], "2026-12-12")).toEqual([]);
  });
});
