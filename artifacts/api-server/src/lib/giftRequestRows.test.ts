import { describe, expect, it } from "vitest";
import { QUEUED_PACED, parseNoteOptions, resolveNote, isEmail, makeLimiter, marketoLeads, marketoOutcomes, QUEUED_REP, QUEUED_WORKSPACE, audienceOf, parseRequestsTab, planRequests, planSends, sendWritesFor, sf15, tierOf, writesFor, OWNED_COLUMNS, STATUS_CREATED, STATUS_EXISTING, type PlanContext, type RequestsTab } from "./giftRequestRows";

const HEADER = ["Send?", "First name", "Company", "Email", "Rep email", "SF account ID", "SF contact ID", "Last name", "Title", "Gift tier", "Email template (pick one or write your own)", "Personal note"];
const row = (send: string, first: string, company: string, email: string, rep = "rep@dandy.test", extra: Partial<Record<"tier" | "template" | "note" | "acct" | "contact", string>> = {}) =>
  [send, first, company, email, rep, extra.acct ?? "", extra.contact ?? "", "Lee", "", extra.tier ?? "", extra.template ?? "", extra.note ?? ""];
const tab = (...rows: string[][]): RequestsTab => {
  const t = parseRequestsTab([HEADER, ...rows]);
  if (typeof t === "string") throw new Error(t);
  return t;
};
const ctx = (over: Partial<PlanContext> = {}): PlanContext => ({
  existing: new Map(), isRep: (e) => e === "rep@dandy.test", tiersReady: new Set(["premium", "mid", "swag"]), defaultTier: "mid", limit: 25, dayLeft: 1000, repLeft: () => 1000, maxNote: 600, ...over,
});

describe("gift requests tab", () => {
  it("reads the sheet's columns and plans the owned columns on the right", () => {
    const t = tab(row("Yes", "Jordan", "Acme", "Jordan@Acme.com"), row("", "Sam", "Acme", "sam@acme.com"), ["", "", "", ""]);
    expect(t.rows.map((r) => [r.row, r.send, r.email])).toEqual([[2, true, "jordan@acme.com"], [3, false, "sam@acme.com"]]);
    expect(t.addHeaders).toEqual({ names: [OWNED_COLUMNS.status, OWNED_COLUMNS.link, OWNED_COLUMNS.created, OWNED_COLUMNS.sent], startCol: 12 });
    expect(t.owned).toEqual({ status: 12, link: 13, created: 14, sent: 15 });
  });
  it("uses owned columns already on the tab, wherever they are", () => {
    const t = parseRequestsTab([["Gift link", ...HEADER, "LP Studio status"], ["https://x.test/p/1", ...row("Yes", "Jo", "Acme", "jo@acme.com"), "Page created"]]) as RequestsTab;
    expect(t.owned.link).toBe(0);
    expect(t.owned.status).toBe(13);
    expect(t.addHeaders.names).toEqual([OWNED_COLUMNS.created, OWNED_COLUMNS.sent]);
    expect(t.rows[0].link).toBe("https://x.test/p/1");
  });
  it("refuses a tab with no Create page? column, so a renamed header can't make a page for everyone", () => {
    expect(parseRequestsTab([["First name", "Company", "Email", "Rep email"], ["Jo", "Acme", "jo@acme.com", "rep@dandy.test"]])).toMatch(/no "Create page\?" column.*Nothing was created/);
    expect(parseRequestsTab([["Make page", "First name", "Company", "Email"], ["Yes", "Jo", "Acme", "jo@acme.com"]])).toMatch(/no "Create page\?" column/);
  });
  it("still reads the tick columns when someone adds a hint to their headers", () => {
    const t = parseRequestsTab([["Create page? (pick Yes)", "Approved to send? (optional)", "First name", "Company", "Email", "Personal note (paste from Note options tab or write your own)"], ["Yes", "yes", "Jo", "Acme", "jo@acme.com", "Enjoy!"], ["", "", "Bo", "Acme", "bo@acme.com", ""]]) as RequestsTab;
    expect(t.rows.map((r) => [r.send, r.approved, r.personal_note])).toEqual([[true, true, "Enjoy!"], [false, false, ""]]);
  });
  it("doesn't mistake another column that starts with Send for the tick", () => {
    expect(parseRequestsTab([["Send via", "First name", "Company", "Email"], ["Marketo", "Jo", "Acme", "jo@acme.com"]])).toMatch(/no "Create page\?" column/);
  });
  it("only a clear yes counts as a tick", () => {
    const t = tab(row("Yes", "A", "Acme", "a@acme.com"), row(" y ", "B", "Acme", "b@acme.com"), row("TRUE", "C", "Acme", "c@acme.com"), row("no", "D", "Acme", "d@acme.com"), row("maybe", "E", "Acme", "e@acme.com"), row("yes please", "F", "Acme", "f@acme.com"));
    expect(t.rows.map((r) => r.send)).toEqual([true, true, true, false, false, false]);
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

describe("create page and approved to send", () => {
  const H = ["Create page?", "First name", "Company", "Email", "Rep email", "Email template (pick one or write your own)", "Approved to send?", "LP Studio status", "Gift link", "Page created", "Email sent"];
  const r = (create: string, email: string, approved: string, link = "", sent = "", template = "") => [create, "Jo", "Acme", email, "rep@dandy.test", template, approved, "", link, "", sent];
  const read = (...rows: string[][]) => parseRequestsTab([H, ...rows]) as RequestsTab;

  it("reads Create page? like Send?, and the approval", () => {
    const t = read(r("Yes", "a@acme.com", "Yes"), r("", "b@acme.com", ""));
    expect(t.rows.map((x) => [x.send, x.approved])).toEqual([[true, true], [false, false]]);
    expect(t.addHeaders.names).toEqual([]);
  });
  it("an older tab with no approval column approves nobody", () => {
    const t = tab(row("Yes", "Jordan", "Acme", "jordan@acme.com"));
    expect(t.rows[0].approved).toBe(false);
  });
  it("emails only approved rows that have a link and aren't sent", () => {
    const t = read(
      r("Yes", "a@acme.com", "Yes", "https://x.test/p/a", "", "Existing customer"),
      r("Yes", "b@acme.com", "Yes"),
      r("Yes", "c@acme.com", "", "https://x.test/p/c"),
      r("Yes", "d@acme.com", "Yes", "https://x.test/p/d", "Sent 2026-12-12 from rep@dandy.test's Gmail"),
      r("Yes", "e@acme.com", "Yes", "https://x.test/p/e", "Not sent: something to fix"),
    );
    const plan = planSends(t.rows, 10);
    expect(plan.send.map((x) => x.email)).toEqual(["a@acme.com", "e@acme.com"]);
    expect(plan.send[0]).toMatchObject({ link: "https://x.test/p/a", template: "Existing customer", rep_email: "rep@dandy.test" });
  });
  it("sends one email per link and respects the limit", () => {
    const t = read(
      r("Yes", "a@acme.com", "Yes", "https://x.test/p/a"),
      r("Yes", "a@acme.com", "Yes", "https://x.test/p/a"),
      r("Yes", "b@acme.com", "Yes", "https://x.test/p/b", "Sent 2026-12-12"),
      r("Yes", "b@acme.com", "Yes", "https://x.test/p/b"),
      r("Yes", "c@acme.com", "Yes", "https://x.test/p/c"),
    );
    const plan = planSends(t.rows, 1);
    expect(plan.send.map((x) => x.link)).toEqual(["https://x.test/p/a"]);
    expect(plan.waiting).toBe(1);
  });
  it("writes each outcome on every approved row with that link", () => {
    const t = read(
      r("Yes", "a@acme.com", "Yes", "https://x.test/p/a"),
      r("Yes", "a@acme.com", "Yes", "https://x.test/p/a"),
      r("Yes", "a@acme.com", "", "https://x.test/p/a"),
      r("Yes", "e@acme.com", "Yes", "https://x.test/p/e", "Not sent: fix it"),
    );
    const writes = sendWritesFor(t, new Map([["https://x.test/p/a", "Sent 2026-12-12"], ["https://x.test/p/e", "Not sent: fix it"]]));
    expect(writes).toEqual([{ row: 2, col: 10, value: "Sent 2026-12-12" }, { row: 3, col: 10, value: "Sent 2026-12-12" }]);
  });
});

describe("daily limits", () => {
  const H2 = [...HEADER, "Approved to send?", "LP Studio status", "Gift link", "Page created", "Email sent"];
  it("holds a rep to their own limit without blocking other reps, and says so on the row", () => {
    const t = tab(row("Yes", "A", "Acme", "a@acme.com", "rep@dandy.test"), row("Yes", "B", "Acme", "b@acme.com", "rep@dandy.test"), row("Yes", "C", "Acme", "c@acme.com", "other@dandy.test"));
    const plan = planRequests(t.rows, ctx({ isRep: () => true, repLeft: (e) => (e === "rep@dandy.test" ? 1 : 5) }));
    expect(plan.create.map((c) => c.email)).toEqual(["a@acme.com", "c@acme.com"]);
    expect(plan.notes).toEqual([{ fingerprint: t.rows[1].fingerprint, status: QUEUED_REP }]);
    expect(plan.waiting).toBe(1);
  });
  it("stops at the workspace's limit and marks the rest queued, once", () => {
    const t = tab(row("Yes", "A", "Acme", "a@acme.com"), row("Yes", "B", "Acme", "b@acme.com"));
    const plan = planRequests(t.rows, ctx({ dayLeft: 1 }));
    expect(plan.create).toHaveLength(1);
    expect(plan.notes.map((n) => n.status)).toEqual([QUEUED_WORKSPACE]);
    const again = parseRequestsTab([H2, [...row("Yes", "B", "Acme", "b@acme.com"), "", QUEUED_WORKSPACE, "", "", ""]]) as RequestsTab;
    expect(planRequests(again.rows, ctx({ dayLeft: 0 })).notes).toEqual([]);
    // With room again, the queued row is made.
    expect(planRequests(again.rows, ctx()).create).toHaveLength(1);
  });
  it("applies the same limits to emails", () => {
    const r = (email: string, rep: string, link: string) => [...row("Yes", "Jo", "Acme", email, rep), "Yes", "Page created", link, "", ""];
    const t = parseRequestsTab([H2, r("a@acme.com", "rep@dandy.test", "https://x.test/p/aaaaaa"), r("b@acme.com", "rep@dandy.test", "https://x.test/p/bbbbbb"), r("c@acme.com", "other@dandy.test", "https://x.test/p/cccccc"), r("d@acme.com", "other@dandy.test", "https://x.test/p/dddddd")]) as RequestsTab;
    const plan = planSends(t.rows, { limit: 25, dayLeft: 2, repLeft: (e) => (e === "rep@dandy.test" ? 1 : 5) });
    expect(plan.send.map((x) => x.email)).toEqual(["a@acme.com", "c@acme.com"]);
    expect([...plan.queued]).toEqual([["https://x.test/p/bbbbbb", QUEUED_REP], ["https://x.test/p/dddddd", QUEUED_WORKSPACE]]);
  });
  it("treats a row handed to Marketo as done, so it isn't emailed as well", () => {
    const H2 = [...HEADER, "Approved to send?", "LP Studio status", "Gift link", "Page created", "Email sent"];
    const t = parseRequestsTab([H2, [...row("Yes", "Jo", "Acme", "a@acme.com"), "Yes", "Page created", "https://x.test/p/aaaaaa", "", "Added to Marketo list 2026-12-12"], [...row("Yes", "Bo", "Acme", "b@acme.com"), "Yes", "Page created", "https://x.test/p/bbbbbb", "", "Not sent: Marketo didn't take this person"]]) as RequestsTab;
    expect(planSends(t.rows, 25).send.map((x) => x.email)).toEqual(["b@acme.com"]);
  });
});

describe("email addresses", () => {
  it("takes one plain address and nothing that could carry a second recipient or a header", () => {
    expect(isEmail("jo@acme.com")).toBe(true);
    for (const bad of ["jo@acme", "jo acme.com", "jo@acme.com, x@y.com", "jo@acme.com;x@y.com", "jo@acme.com\nbcc: x@y.com", "Jo <jo@acme.com>", "", `${"a".repeat(250)}@acme.com`]) expect(isEmail(bad)).toBe(false);
  });
  it("won't create a page for a cell holding two addresses", () => {
    const t = tab(row("Yes", "Jo", "Acme", "jo@acme.com, sam@acme.com"));
    const plan = planRequests(t.rows, ctx());
    expect(plan.create).toEqual([]);
    expect(plan.notes[0].status).toMatch(/doesn't look right/);
  });
});

describe("limits across a check", () => {
  it("counts what was already used today, per rep and for the workspace", () => {
    const l = makeLimiter(25, 300, 100, new Map([["a@d.test", 100], ["b@d.test", 40]]));
    expect([l.limit, l.dayLeft, l.repLeft("a@d.test"), l.repLeft("b@d.test"), l.repLeft("new@d.test")]).toEqual([25, 160, 0, 60, 100]);
    l.use("b@d.test");
    expect([l.limit, l.dayLeft, l.repLeft("b@d.test")]).toEqual([24, 159, 59]);
  });
  it("never goes below zero, so an over-full day can't turn into a negative limit", () => {
    const l = makeLimiter(1, 300, 100, new Map([["a@d.test", 500]]));
    l.use("a@d.test"); l.use("a@d.test");
    expect([l.limit, l.dayLeft, l.repLeft("a@d.test")]).toEqual([0, 0, 0]);
  });
  it("carries one tab's use into the next tab's plan", () => {
    const l = makeLimiter(25, 300, 2, new Map());
    const first = tab(row("Yes", "A", "Acme", "a@acme.com"), row("Yes", "B", "Acme", "b@acme.com"));
    const p1 = planRequests(first.rows, ctx({ limit: l.limit, dayLeft: l.dayLeft, repLeft: l.repLeft }));
    for (const c of p1.create) l.use(c.variables.rep_email);
    const second = tab(row("Yes", "C", "Acme", "c@acme.com"));
    const p2 = planRequests(second.rows, ctx({ limit: l.limit, dayLeft: l.dayLeft, repLeft: l.repLeft }));
    expect([p1.create.length, p2.create.length, p2.notes[0].status]).toEqual([2, 0, QUEUED_REP]);
  });
});

describe("pushing to Marketo", () => {
  const H2 = [...HEADER, "Approved to send?", "LP Studio status", "Gift link", "Page created", "Email sent"];
  const r = (first: string, email: string, link: string, tier = "") => [...row("Yes", first, "Acme", email, "rep@dandy.test", { tier }), "Yes", "Page created", link, "", ""];
  const sends = () => planSends((parseRequestsTab([H2, r("Jo", "jo@acme.com", "https://x.test/p/aaaaaa", "Premium"), r("Bo", "bo@acme.com", "https://x.test/p/bbbbbb")]) as RequestsTab).rows, 300).send;
  it("puts the link, rep and tier on the fields that are set up, and nothing on ones that aren't", () => {
    const leads = marketoLeads(sends(), { linkField: "giftLink", repNameField: "giftRepName", repEmailField: "", tierField: "giftTier" }, () => "Sam Rep", "mid");
    expect(leads).toEqual([
      { email: "jo@acme.com", firstName: "Jo", lastName: "Lee", company: "Acme", link: "https://x.test/p/aaaaaa", extra: { giftRepName: "Sam Rep", giftTier: "Premium" } },
      { email: "bo@acme.com", firstName: "Bo", lastName: "Lee", company: "Acme", link: "https://x.test/p/bbbbbb", extra: { giftRepName: "Sam Rep", giftTier: "Mid" } },
    ]);
    expect(marketoLeads(sends(), { linkField: "giftLink", repNameField: "", repEmailField: "", tierField: "" }, () => "", "mid")[0].extra).toEqual({});
  });
  it("marks who went on the list and says why the rest didn't", () => {
    const done = marketoOutcomes(sends(), { listed: ["JO@acme.com"], rejected: { "bo@acme.com": "Invalid\nemail address" }, reasons: [] }, "2026-12-12");
    expect([...done.outcomes]).toEqual([
      ["https://x.test/p/aaaaaa", "Added to Marketo list 2026-12-12"],
      ["https://x.test/p/bbbbbb", "Not sent: Marketo didn't take this person (Invalid email address). It will try again on the next check."],
    ]);
    expect([done.pushed, done.notSent]).toEqual([1, 1]);
  });
  it("a row Marketo turned down is tried again; a row it took never is", () => {
    const done = marketoOutcomes(sends(), { listed: ["jo@acme.com"], rejected: {}, reasons: ["List not found"] }, "2026-12-12");
    const after = parseRequestsTab([H2, [...r("Jo", "jo@acme.com", "https://x.test/p/aaaaaa").slice(0, -1), done.outcomes.get("https://x.test/p/aaaaaa")!], [...r("Bo", "bo@acme.com", "https://x.test/p/bbbbbb").slice(0, -1), done.outcomes.get("https://x.test/p/bbbbbb")!]]) as RequestsTab;
    expect(planSends(after.rows, 300).send.map((x) => x.email)).toEqual(["bo@acme.com"]);
  });
});

describe("ready-made notes picked by name", () => {
  const notes = parseNoteOptions([["Note", "Good for"], ["Thank you so much for hosting us!", "Customer who hosted you"], ["Happy holidays!", " Cold  prospect "], ["Second one loses", "cold prospect"], ["", "No note"], ["No name", ""]]);
  it("reads the note from column A and its name from column B, skipping the heading and half-filled rows", () => {
    expect([...notes]).toEqual([["customer who hosted you", "Thank you so much for hosting us!"], ["cold prospect", "Happy holidays!"]]);
  });
  it("swaps a name for its note whatever the capitals or spacing, and leaves anything else as written", () => {
    expect(resolveNote("customer who  hosted you ", notes)).toBe("Thank you so much for hosting us!");
    expect(resolveNote("Thanks for lunch, Jo", notes)).toBe("Thanks for lunch, Jo");
    expect(resolveNote("Thank you so much for hosting us!", notes)).toBe("Thank you so much for hosting us!");
    expect(resolveNote("Cold prospect", undefined)).toBe("Cold prospect");
  });
});

describe("pacing a rep's emails", () => {
  const head = ["First name", "Company", "Email", "Rep email", "Create page?", "Approved to send?", "Gift link", "Email sent"];
  const row = (n: number, rep: string, sent = "") => [`P${n}`, "Acme", `p${n}@acme.com`, rep, "", "Yes", `https://x.test/p/token${n}`, sent];
  const tab = (rows: string[][]) => { const t = parseRequestsTab([head, ...rows]); if (typeof t === "string") throw new Error(t); return t; };
  it("sends a rep's first few and queues the rest with a note, without holding up another rep", () => {
    const t = tab([row(1, "a@dandy.test"), row(2, "a@dandy.test"), row(3, "a@dandy.test"), row(4, "a@dandy.test"), row(5, "b@dandy.test")]);
    const plan = planSends(t.rows, { limit: 25, dayLeft: 1000, repLeft: () => 1000, repCheckLeft: () => 2 });
    expect(plan.send.map((s) => s.email)).toEqual(["p1@acme.com", "p2@acme.com", "p5@acme.com"]);
    expect(plan.waiting).toBe(2);
    expect([...plan.queued]).toEqual([["https://x.test/p/token3", QUEUED_PACED], ["https://x.test/p/token4", QUEUED_PACED]]);
  });
  it("picks a queued row up on a later check", () => {
    const t = tab([row(1, "a@dandy.test", "Sent 2026-12-12 as A"), row(2, "a@dandy.test", QUEUED_PACED)]);
    expect(planSends(t.rows, { limit: 25, dayLeft: 1000, repLeft: () => 1000, repCheckLeft: () => 2 }).send.map((s) => s.email)).toEqual(["p2@acme.com"]);
  });
  it("doesn't pace when no pacing is given (the Marketo push)", () => {
    const t = tab([row(1, "a@dandy.test"), row(2, "a@dandy.test"), row(3, "a@dandy.test")]);
    expect(planSends(t.rows, 300).send).toHaveLength(3);
  });
});
