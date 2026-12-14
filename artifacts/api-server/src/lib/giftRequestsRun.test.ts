/**
 * A whole sheet check, end to end, against a sheet held in memory: what gets
 * created, what gets written on which row, and what is (and isn't) sent.
 * Google Sheets, the database, page creation, email and Marketo are stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const state = {
    tabs: {} as Record<string, string[][]>,
    integrations: {} as Record<string, { config: unknown; enabled: boolean }>,
    pages: [] as Array<{ recipientEmail: string; slug?: string; url: string; id?: number; redeemedAt?: Date | null; giftChosen?: string; shipDate?: string; deliveredDate?: string; repEmail?: string }>,
    repMail: [] as Array<{ to: string; subject: string; html: string }>,
    repMailFails: false,
    custMail: [] as Array<{ to: string; subject: string; text: string; brand: string; replyTo: string }>,
    unsubscribed: new Set<string>(),
    locked: true,
    writeFails: null as null | { code: number; message: string },
    emails: [] as Array<{ email: string; link: string; rep: string }>,
    teamDates: new Map<string, { shipDate: string; deliveredDate: string }>(),
    marketoNew: new Set<string>(),
    teamClaims: [] as Array<{ pageId: number; email: string; firstName: string; lastName: string; company: string; gift: string; claimedOn: string }>,
    marketo: [] as Array<{ listId: string; linkFieldName: string; rows: Array<{ email: string; link: string; extra?: Record<string, string> }> }>,
    marketoRejects: new Set<string>(),
    marks: new Set<string>(),
    blocked: new Map<string, string>(),
    created: [] as Array<Record<string, string>>,
    seq: 0,
  };
  // Any chain of query-builder calls, awaited: an empty result, or the gift source page when a whole row is selected.
  const chain = (result: unknown[]) => {
    const c: Record<string, unknown> = {};
    for (const m of ["from", "where", "groupBy", "limit", "orderBy", "innerJoin", "set", "returning", "values"]) c[m] = () => c;
    c.then = (ok: (v: unknown[]) => unknown) => Promise.resolve(result).then(ok);
    return c;
  };
  return { state, chain };
});

vi.mock("@workspace/db", () => ({
  db: { select: (cols?: unknown) => h.chain(cols ? [] : [{ id: 1, slug: "source" }]), update: () => h.chain([]) },
  pool: { connect: async () => ({ query: async (q: string) => (/pg_try_advisory_xact_lock/.test(q) ? { rows: [{ locked: h.state.locked }] } : { rows: [] }), release: () => {} }) },
  lpPagesTable: {}, lpIntegrationsTable: {}, salesContactsTable: {},
}));
vi.mock("./lpIntegrationsStore", () => ({
  getIntegration: async (provider: string) => h.state.integrations[provider] ?? null,
  upsertIntegration: async (provider: string, config: unknown, enabled: boolean) => { h.state.integrations[provider] = { config: JSON.parse(JSON.stringify(config)), enabled }; },
}));
vi.mock("./google-sheets", () => ({
  readTabValues: async (_cfg: unknown, tab: string) => {
    if (!h.state.tabs[tab]) throw new Error(`Unable to parse range: '${tab}'`);
    return h.state.tabs[tab].map((r) => [...r]);
  },
  writeCells: async (_cfg: unknown, tab: string, cells: Array<{ row: number; col: number; value: string }>) => {
    if (h.state.writeFails) throw Object.assign(new Error(h.state.writeFails.message), { code: h.state.writeFails.code });
    const t = h.state.tabs[tab];
    for (const c of cells) {
      while (t.length < c.row) t.push([]);
      const r = t[c.row - 1];
      while (r.length <= c.col) r.push("");
      r[c.col] = c.value;
    }
  },
}));
vi.mock("./giftPagesSheet", () => ({ campaignGiftPages: async () => ({ pages: h.state.pages, formIds: [7] }), addShipStatus: async () => h.state.teamDates, GIFT_SOURCE_SLUGS: { mid: "holiday-gifts-mid", premium: "holiday-gifts-premium", swag: "holiday-gifts-swag" } }));
vi.mock("./sales/rep-directory", async () => ({
  loadRepDirectory: async () => new Map([["rep@dandy.test", { name: "Sam Rep", email: "rep@dandy.test", phone: "" }], ["other@dandy.test", { name: "Other Rep", email: "other@dandy.test", phone: "" }]]),
  sanitizeGiftProps: (await vi.importActual<typeof import("./sales/rep-directory-match")>("./sales/rep-directory-match")).sanitizeGiftProps,
}));
vi.mock("./bulkGeneratePages", () => ({
  generatePagesFromTemplate: async (input: { rows: Array<{ variables: Record<string, string> }> }) => ({
    created: input.rows.map((r, index) => {
      const url = `https://gifts.test/p/tok${String(++h.state.seq).padStart(4, "0")}`;
      h.state.created.push(r.variables);
      h.state.pages.unshift({ recipientEmail: r.variables.email, url });
      return { index, id: h.state.seq, slug: `gift-${h.state.seq}`, status: "published", url, contactId: h.state.seq };
    }),
    errors: [], repUnmatched: [], usedGifts: true,
  }),
}));
vi.mock("./giftRequestSend", () => ({
  sheetEmailsInLastDay: async () => new Map<string, number>(),
  checkGiftLink: async (_t: number, r: { link: string }) => (h.state.blocked.has(r.link) ? { ok: false, why: h.state.blocked.get(r.link) } : { ok: true }),
  sendGiftRequestEmail: async (_t: number, r: { email: string; link: string; rep_email: string }, ctx: { today: string }) => {
    if (h.state.blocked.has(r.link)) return { sent: false, text: `Not sent: ${h.state.blocked.get(r.link)}` };
    h.state.emails.push({ email: r.email, link: r.link, rep: r.rep_email });
    return { sent: true, text: `Sent ${ctx.today} as Sam Rep (replies go to ${r.rep_email})` };
  },
}));
vi.mock("./marketo-service", () => ({ marketoService: { getFormSyncCredentials: async () => (h.state.integrations.marketo ? { munchkinId: "x" } : null) } }));
vi.mock("./giftRepAlerts", async () => {
  const real = await vi.importActual<typeof import("./giftRepAlerts")>("./giftRepAlerts");
  return {
    ...real,
    loadRepTold: async (_t: number, kind: string, ids: number[], who = "rep") => new Map(ids.map((id) => [id, new Set([...h.state.marks].filter((m) => m.startsWith(`told-${who}-${kind}:${id}:`)).map((m) => m.split(":").slice(2).join(":")))])),
    markRepTold: async (_t: number, kind: string, items: Array<{ pageId: number; recipientEmail: string }>, who = "rep") => { for (const it of items) h.state.marks.add(`told-${who}-${kind}:${it.pageId}:${it.recipientEmail}`); },
  };
});
vi.mock("./giftRecipientAlerts", async () => {
  const real = await vi.importActual<typeof import("./giftRecipientAlerts")>("./giftRecipientAlerts");
  return {
    ...real,
    blockedRecipients: async (_t: number, emails: string[]) => new Set(emails.filter((e) => h.state.unsubscribed.has(e))),
    giftBrandName: async () => "Dandy",
    sendRecipientAlert: async (_t: number, to: string, mail: { subject: string; text: string }, brand: string, replyTo = "") => { h.state.custMail.push({ to, subject: mail.subject, text: mail.text, brand, replyTo }); return { ok: true }; },
  };
});
vi.mock("./notifications", () => ({
  sendGiftRepAlertEmail: async (m: { recipientEmail: string; subject: string; html: string }) => { if (h.state.repMailFails) return false; h.state.repMail.push({ to: m.recipientEmail, subject: m.subject, html: m.html }); return true; },
  syncLinksToMarketoStaticList: async (_cfg: unknown, args: { listId: string; linkFieldName: string; rows: Array<{ email: string; link: string; extra?: Record<string, string> }> }) => {
    if (args.linkFieldName === "noSuchField") throw new Error('Marketo has no lead field named "noSuchField".');
    h.state.marketo.push(args);
    const listed = args.rows.map((r) => r.email).filter((e) => !h.state.marketoRejects.has(e));
    return { created: listed.length, failed: args.rows.length - listed.length, addedToList: listed.length, reasons: [], listed, rejected: Object.fromEntries([...h.state.marketoRejects].map((e) => [e, "Invalid email"])), newPeople: listed.filter((e) => h.state.marketoNew.has(e)) };
  },
}));
vi.mock("./giftMarketoTracking", async () => { const real = await vi.importActual<typeof import("./giftMarketoTracking")>("./giftMarketoTracking"); return ({
  trackingBatch: (await vi.importActual<typeof import("./giftMarketoTracking")>("./giftMarketoTracking")).trackingBatch,
  loadTrackPages: async (_t: number, pages: Array<{ id?: number; recipientEmail: string; url: string; redeemedAt?: Date | null; giftChosen?: string; shipDate?: string; deliveredDate?: string }>) =>
    pages.map((p, i) => ({ id: p.id ?? i + 1, email: p.recipientEmail, firstName: "", lastName: "", company: "", link: p.url, claimed: !!p.redeemedAt, gift: p.giftChosen ?? "", claimedOn: p.redeemedAt ? p.redeemedAt.toISOString().slice(0, 10) : "", shipped: !!p.shipDate, shippedOn: real.marketoDate(p.shipDate), delivered: !!p.deliveredDate, deliveredOn: real.marketoDate(p.deliveredDate), detailed: h.state.marks.has(`detail:${p.recipientEmail}`), repEmail: (p as { repEmail?: string }).repEmail ?? "", repDetailed: h.state.marks.has(`rep:${p.recipientEmail}`), listed: Object.fromEntries(["page", "claimed", "shipped", "delivered"].map((k) => [k, h.state.marks.has(`${k}:${p.recipientEmail}`)])) })),
  trackingExtra: (await vi.importActual<typeof import("./giftMarketoTracking")>("./giftMarketoTracking")).trackingExtra,
  teamClaimBatch: (await vi.importActual<typeof import("./giftMarketoTracking")>("./giftMarketoTracking")).teamClaimBatch,
  withTeamDates: (await vi.importActual<typeof import("./giftMarketoTracking")>("./giftMarketoTracking")).withTeamDates,
  loadTeamClaims: async () => h.state.teamClaims.map((c) => ({ ...c, listed: Object.fromEntries(["claimed", "shipped", "delivered"].map((k) => [k, h.state.marks.has(`team-${k}:${c.email}`)])) })),
  markTeamClaims: async (_t: number, kind: string, byPage: Map<number, string[]>) => { for (const emails of byPage.values()) for (const e of emails) h.state.marks.add(`team-${kind}:${e}`); },
  markTracked: async (_t: number, kind: string, ids: number[], withDetails = false, withRep = false) => { for (const id of ids) { const p = h.state.pages.find((x, i) => ((x as { id?: number }).id ?? i + 1) === id); if (p) { h.state.marks.add(`${kind}:${p.recipientEmail}`); if (withDetails && kind === "claimed") h.state.marks.add(`detail:${p.recipientEmail}`); if (withRep && kind === "page") h.state.marks.add(`rep:${p.recipientEmail}`); } } },
}); });
vi.mock("./logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { runGiftRequests, saveGiftRequests, loadGiftRequests, baselineRecipientAlerts, SEND_PACING } from "./giftRequestsSheet";
SEND_PACING.gapMs = [0, 0];

const HEADER = ["First name", "Company", "Email", "Rep email", "SF account ID", "Last name", "Title", "Gift tier", "Email template (pick one or write your own)", "Personal note", "Create page?", "Approved to send?", "LP Studio status", "Gift link", "Email sent", "SF contact ID", "Page created"];
const COL = Object.fromEntries(HEADER.map((n, i) => [n, i])) as Record<string, number>;
const person = (first: string, email: string, o: { create?: string; approved?: string; rep?: string; tier?: string } = {}) => {
  const r = HEADER.map(() => "");
  r[COL["First name"]] = first; r[COL.Company] = "Acme Dental"; r[COL.Email] = email; r[COL["Rep email"]] = o.rep ?? "rep@dandy.test";
  r[COL["SF account ID"]] = "001Po00001AAAAA"; r[COL["Gift tier"]] = o.tier ?? ""; r[COL["Create page?"]] = o.create ?? ""; r[COL["Approved to send?"]] = o.approved ?? "";
  return r;
};
const gifts = { "gift-form": { gifts: [{ id: "g1", name: "Gift one" }] } };
const preset = { templateId: 1, customer: gifts, prospect: gifts, gifts: ["Gift one"], savedBy: null, savedAt: "2026-12-12T00:00:00.000Z" };
const PICK = "Pick existing contacts";
const cellOf = (tab: string, row: number, name: string): string => h.state.tabs[tab][row][COL[name]] ?? "";
const setup = (config: Record<string, unknown> = {}) => {
  h.state.integrations.google_sheets = { enabled: true, config: { serviceAccountEmail: "svc@lp.test", privateKey: "k" } };
  h.state.integrations.gift_requests = { enabled: true, config: { sheetId: "sheet-id-0123456789abcdef", origin: "https://gifts.test", presets: { premium: preset, mid: preset, swag: preset }, ...config } };
};

beforeEach(() => {
  Object.assign(h.state, { tabs: {}, integrations: {}, pages: [], locked: true, writeFails: null, emails: [], marketo: [], teamClaims: [], teamDates: new Map(), marketoNew: new Set(), repMail: [], repMailFails: false, custMail: [], unsubscribed: new Set(), created: [], seq: 0 });
  h.state.marketoRejects.clear(); h.state.blocked.clear(); h.state.marks.clear();
  setup();
});

describe("a sheet check, start to finish", () => {
  it("makes a page for each ticked row, writes its link on that row, and leaves every other row and column alone", async () => {
    h.state.tabs[PICK] = [HEADER, person("Jo", "jo@acme.com", { create: "Yes", tier: "Premium" }), person("Bo", "bo@acme.com"), person("Cy", "cy@acme.com", { create: "Yes" })];
    const before = h.state.tabs[PICK].map((r) => [...r]);
    const run = await runGiftRequests(1);
    expect(run).toMatchObject({ created: 2, flagged: 0, waiting: 0, problems: [] });
    expect([cellOf(PICK, 1, "LP Studio status"), cellOf(PICK, 1, "Gift link"), cellOf(PICK, 1, "Page created")]).toEqual(["Page created", "https://gifts.test/p/tok0001", run!.at.slice(0, 10)]);
    expect(cellOf(PICK, 3, "Gift link")).toMatch(/^https:\/\/gifts\.test\/p\/tok000\d$/);
    expect(h.state.tabs[PICK][2]).toEqual(before[2]);
    const owned = new Set(["LP Studio status", "Gift link", "Page created", "Email sent"].map((n) => COL[n]));
    h.state.tabs[PICK].forEach((r, i) => r.forEach((v, c) => { if (!owned.has(c)) expect(v).toBe(before[i][c] ?? ""); }));
    expect(h.state.tabs[PICK][0]).toEqual(HEADER);
    expect(h.state.created.map((v) => [v.email, v.rep_email, v.request_source])).toEqual(expect.arrayContaining([["jo@acme.com", "rep@dandy.test", "sheet"], ["cy@acme.com", "rep@dandy.test", "sheet"]]));
  });

  it("running again makes nothing new", async () => {
    h.state.tabs[PICK] = [HEADER, person("Jo", "jo@acme.com", { create: "Yes" })];
    await runGiftRequests(1);
    const after = h.state.tabs[PICK].map((r) => [...r]);
    const again = await runGiftRequests(1);
    expect(again).toMatchObject({ created: 0, linked: 0, flagged: 0 });
    expect(h.state.created).toHaveLength(1);
    expect(h.state.tabs[PICK]).toEqual(after);
  });

  it("gives someone who already has a gift page that page's link instead of a second page", async () => {
    h.state.pages = [{ recipientEmail: "jo@acme.com", url: "https://gifts.test/p/earlier" }];
    h.state.tabs[PICK] = [HEADER, person("Jo", "jo@acme.com", { create: "Yes" })];
    const run = await runGiftRequests(1);
    expect(run).toMatchObject({ created: 0, linked: 1 });
    expect([cellOf(PICK, 1, "LP Studio status"), cellOf(PICK, 1, "Gift link")]).toEqual(["Already had a gift page", "https://gifts.test/p/earlier"]);
    expect(h.state.created).toEqual([]);
  });

  it("one page for a person ticked on both tabs", async () => {
    h.state.tabs[PICK] = [HEADER, person("Jo", "jo@acme.com", { create: "Yes" })];
    h.state.tabs["Add new recipients"] = [HEADER, person("Jo", "jo@acme.com", { create: "Yes" })];
    const run = await runGiftRequests(1);
    expect(run).toMatchObject({ created: 1, linked: 1 });
    expect(cellOf("Add new recipients", 1, "Gift link")).toBe(cellOf(PICK, 1, "Gift link"));
  });

  it("says on the row what to fix, and makes nothing for it", async () => {
    h.state.tabs[PICK] = [HEADER, person("Jo", "jo@acme.com", { create: "Yes", rep: "stranger@dandy.test" }), person("Bo", "not-an-email", { create: "Yes" }), person("Cy", "cy@acme.com", { create: "Yes", tier: "Gold" })];
    const run = await runGiftRequests(1);
    expect(run).toMatchObject({ created: 0, flagged: 3 });
    expect([1, 2, 3].map((i) => cellOf(PICK, i, "LP Studio status"))).toEqual(["Not created: stranger@dandy.test isn't in Sales Reps in LP Studio", "Not created: the email address doesn't look right", "Not created: gift tier must be Premium, Mid or Swag"]);
    expect([1, 2, 3].map((i) => cellOf(PICK, i, "Gift link"))).toEqual(["", "", ""]);
  });

  it("creates nothing when the Create page? column is missing or renamed", async () => {
    const renamed = HEADER.map((n) => (n === "Create page?" ? "Make it" : n));
    h.state.tabs[PICK] = [renamed, person("Jo", "jo@acme.com", { create: "Yes" }), person("Bo", "bo@acme.com")];
    const run = await runGiftRequests(1);
    expect(run!.created).toBe(0);
    expect(run!.problems.join(" ")).toMatch(/no "Create page\?" column/);
    expect(h.state.created).toEqual([]);
  });

  it("makes no pages when it can't write to the sheet", async () => {
    h.state.tabs[PICK] = [HEADER.filter((n) => n !== "Email sent"), person("Jo", "jo@acme.com", { create: "Yes" })];
    h.state.writeFails = { code: 403, message: "The caller does not have permission" };
    const run = await runGiftRequests(1);
    expect(run!.created).toBe(0);
    expect(run!.problems[0]).toMatch(/Share it with svc@lp\.test as an Editor/);
    expect(h.state.created).toEqual([]);
  });

  it("holds each rep to the daily limit and says Queued on the rows that wait", async () => {
    setup({ repDayLimit: 2 });
    h.state.tabs[PICK] = [HEADER, person("A", "a@acme.com", { create: "Yes" }), person("B", "b@acme.com", { create: "Yes" }), person("C", "c@acme.com", { create: "Yes" }), person("D", "d@acme.com", { create: "Yes", rep: "other@dandy.test" })];
    const run = await runGiftRequests(1);
    expect(run).toMatchObject({ created: 3, waiting: 1 });
    expect(cellOf(PICK, 3, "LP Studio status")).toMatch(/^Queued: this rep's limit/);
    expect(cellOf(PICK, 4, "Gift link")).not.toBe("");
  });

  it("returns nothing when another check is already running", async () => {
    h.state.tabs[PICK] = [HEADER, person("Jo", "jo@acme.com", { create: "Yes" })];
    h.state.locked = false;
    expect(await runGiftRequests(1)).toBeNull();
    expect(h.state.created).toEqual([]);
  });
});

describe("sending", () => {
  const approvedTab = () => [HEADER, person("Jo", "jo@acme.com", { create: "Yes", approved: "Yes" }), person("Bo", "bo@acme.com", { create: "Yes" })];

  it("with sending off, approved rows get a page and wait: nothing is emailed or pushed", async () => {
    h.state.tabs[PICK] = approvedTab();
    const run = await runGiftRequests(1);
    expect(run!.created).toBe(2);
    expect([h.state.emails, h.state.marketo]).toEqual([[], []]);
    expect(cellOf(PICK, 1, "Email sent")).toBe("");
  });

  it("switching email on later sends the rows that were approved while it was off, once", async () => {
    h.state.tabs[PICK] = approvedTab();
    await runGiftRequests(1);
    await saveGiftRequests(1, { sendVia: "email" });
    const run = await runGiftRequests(1);
    expect(run).toMatchObject({ created: 0, sent: 1, notSent: 0 });
    expect(h.state.emails).toEqual([{ email: "jo@acme.com", link: cellOf(PICK, 1, "Gift link"), rep: "rep@dandy.test" }]);
    expect(cellOf(PICK, 1, "Email sent")).toMatch(/^Sent \d{4}-\d\d-\d\d as Sam Rep/);
    expect(cellOf(PICK, 2, "Email sent")).toBe("");
    await runGiftRequests(1);
    expect(h.state.emails).toHaveLength(1);
  });

  it("creates the page and emails it in the same check when a row has both ticks", async () => {
    setup({ sendVia: "email" });
    h.state.tabs[PICK] = approvedTab();
    const run = await runGiftRequests(1);
    expect(run).toMatchObject({ created: 2, sent: 1 });
  });

  it("writes why an email didn't go, and tries it again next time", async () => {
    setup({ sendVia: "email" });
    h.state.tabs[PICK] = approvedTab();
    h.state.blocked.set("https://gifts.test/p/tok0001", "this person has unsubscribed from emails");
    const run = await runGiftRequests(1);
    expect(run).toMatchObject({ sent: 0, notSent: 1 });
    expect(cellOf(PICK, 1, "Email sent")).toBe("Not sent: this person has unsubscribed from emails");
    h.state.blocked.clear();
    expect(await runGiftRequests(1)).toMatchObject({ sent: 1 });
  });

  it("an emailing setup saved before the send choice existed still emails", async () => {
    setup({ sendEnabled: true });
    h.state.tabs[PICK] = approvedTab();
    expect(await runGiftRequests(1)).toMatchObject({ sent: 1 });
  });

  it("pushes approved rows to the Marketo list with the link, rep and tier, and never emails them", async () => {
    h.state.integrations.marketo = { enabled: true, config: {} };
    setup({ sendVia: "marketo", marketo: { listId: "1042", linkField: "giftLink", repNameField: "giftRepName", repEmailField: "giftRepEmail", tierField: "giftTier" } });
    h.state.tabs[PICK] = [HEADER, person("Jo", "jo@acme.com", { create: "Yes", approved: "Yes", tier: "Premium" }), person("Bo", "bo@acme.com", { create: "Yes" })];
    const run = await runGiftRequests(1);
    expect(run).toMatchObject({ created: 2, pushed: 1, notSent: 0, problems: [] });
    expect(h.state.marketo).toEqual([{ listId: "1042", linkFieldName: "giftLink", rows: [{ email: "jo@acme.com", firstName: "Jo", lastName: "", company: "Acme Dental", link: cellOf(PICK, 1, "Gift link"), extra: { giftRepName: "Sam Rep", giftRepEmail: "rep@dandy.test", giftTier: "Premium" } }] }]);
    expect(cellOf(PICK, 1, "Email sent")).toMatch(/^Added to Marketo list \d{4}-\d\d-\d\d$/);
    expect(h.state.emails).toEqual([]);
    // Not pushed twice, and not emailed if the choice later changes to email.
    await runGiftRequests(1);
    await saveGiftRequests(1, { sendVia: "email" });
    await runGiftRequests(1);
    expect([h.state.marketo.length, h.state.emails.length]).toEqual([1, 0]);
  });

  it("keeps making pages, pushes nothing, and says so when Marketo isn't filled in or connected", async () => {
    setup({ sendVia: "marketo" });
    h.state.tabs[PICK] = approvedTab();
    const notConnected = await runGiftRequests(1);
    expect(notConnected!.created).toBe(2);
    expect(notConnected!.problems.join(" ")).toMatch(/Marketo isn't connected/);
    h.state.integrations.marketo = { enabled: true, config: {} };
    const notFilledIn = await runGiftRequests(1);
    expect(notFilledIn!.problems.join(" ")).toMatch(/list ID or the gift link field isn't filled in/);
    expect(h.state.marketo).toEqual([]);
    expect(cellOf(PICK, 1, "Email sent")).toBe("");
  });

  it("a wrong Marketo field name is reported once and no row is marked sent", async () => {
    h.state.integrations.marketo = { enabled: true, config: {} };
    setup({ sendVia: "marketo", marketo: { listId: "1042", linkField: "noSuchField" } });
    h.state.tabs[PICK] = approvedTab();
    const run = await runGiftRequests(1);
    expect(run!.problems).toEqual(['Marketo: Marketo has no lead field named "noSuchField".']);
    expect(cellOf(PICK, 1, "Email sent")).toBe("");
  });

  it("doesn't push someone who unsubscribed or already claimed, and retries a person Marketo turned down", async () => {
    h.state.integrations.marketo = { enabled: true, config: {} };
    setup({ sendVia: "marketo", marketo: { listId: "1042", linkField: "giftLink" } });
    h.state.tabs[PICK] = [HEADER, person("Jo", "jo@acme.com", { create: "Yes", approved: "Yes" }), person("Bo", "bo@acme.com", { create: "Yes", approved: "Yes" }), person("Cy", "cy@acme.com", { create: "Yes", approved: "Yes" })];
    h.state.blocked.set("https://gifts.test/p/tok0001", "they already claimed their gift on 2026-12-10");
    h.state.marketoRejects.add("bo@acme.com");
    const run = await runGiftRequests(1);
    expect(run).toMatchObject({ pushed: 1, notSent: 2 });
    expect(h.state.marketo[0].rows.map((r) => r.email)).toEqual(["bo@acme.com", "cy@acme.com"]);
    expect([1, 2, 3].map((i) => cellOf(PICK, i, "Email sent").slice(0, 34))).toEqual(["Not sent: they already claimed the", "Not sent: Marketo didn't take this", "Added to Marketo list " + run!.at.slice(0, 10)]);
    h.state.marketoRejects.clear();
    const again = await runGiftRequests(1);
    expect(again).toMatchObject({ pushed: 1 });
    expect(h.state.marketo[1].rows.map((r) => r.email)).toEqual(["bo@acme.com"]);
  });
});

describe("settings", () => {
  it("a check saving its result keeps a setting changed while it ran", async () => {
    h.state.tabs[PICK] = [HEADER, person("Jo", "jo@acme.com", { create: "Yes" })];
    await saveGiftRequests(1, { sendVia: "email", dayLimit: 500 });
    await runGiftRequests(1);
    const { config, enabled } = await loadGiftRequests(1);
    expect(config).toMatchObject({ sendVia: "email", dayLimit: 500, repDayLimit: 100 });
    expect(config.lastRun?.created).toBe(1);
    expect(Object.keys(config.presets)).toEqual(["premium", "mid", "swag"]);
    expect(enabled).toBe(true);
  });
});

describe("campaigns", () => {
  it("only this campaign's pages count as already having one: someone gifted last campaign gets a new page", async () => {
    // campaignGiftPages returns only the current campaign's pages, so an earlier campaign's page isn't in the list.
    h.state.pages = [];
    h.state.tabs[PICK] = [HEADER, person("Jo", "jo@acme.com", { create: "Yes" })];
    const run = await runGiftRequests(1);
    expect(run).toMatchObject({ created: 1, linked: 0 });
    expect(cellOf(PICK, 1, "LP Studio status")).toBe("Page created");
  });

  it("puts the full note on the page when the Personal note cell holds a ready-made note's name", async () => {
    const named = person("Jo", "jo@acme.com", { create: "Yes" }); named[COL["Personal note"]] = "Customer who hosted you";
    const own = person("Bo", "bo@acme.com", { create: "Yes" }); own[COL["Personal note"]] = "Great seeing you in Austin";
    h.state.tabs[PICK] = [HEADER, named, own];
    h.state.tabs["Note options"] = [["Note", "Good for"], ["Thank you so much for hosting us!", "Customer who hosted you"]];
    await runGiftRequests(1);
    expect(h.state.created.map((v) => v.personal_note)).toEqual(["Thank you so much for hosting us!", "Great seeing you in Austin"]);
    // The rep's cell is theirs: the name stays in the sheet.
    expect(cellOf(PICK, 1, "Personal note")).toBe("Customer who hosted you");
  });
  it("uses the cell as written when the sheet has no Note options tab", async () => {
    const named = person("Jo", "jo@acme.com", { create: "Yes" }); named[COL["Personal note"]] = "Customer who hosted you";
    h.state.tabs[PICK] = [HEADER, named];
    const run = await runGiftRequests(1);
    expect(h.state.created[0].personal_note).toBe("Customer who hosted you");
    expect(run?.problems).toEqual([]);
  });

  it("sends a rep's approved rows a few per check, across both tabs, until all have gone", async () => {
    const linked = (n: number, rep?: string) => { const r = person(`P${n}`, `p${n}@acme.com`, { approved: "Yes", rep }); r[COL["Gift link"]] = `https://gifts.test/p/token${n}`; return r; };
    h.state.tabs[PICK] = [HEADER, linked(1), linked(2), linked(3), linked(4), linked(9, "other@dandy.test")];
    h.state.tabs["Add new recipients"] = [HEADER, linked(5), linked(6)];
    h.state.pages = [1, 2, 3, 4, 5, 6, 9].map((n) => ({ recipientEmail: `p${n}@acme.com`, url: `https://gifts.test/p/token${n}` }));
    setup({ sendVia: "email" });
    const first = await runGiftRequests(1);
    expect(h.state.emails.map((e) => e.email)).toEqual(["p1@acme.com", "p2@acme.com", "p3@acme.com", "p9@acme.com"]);
    expect(first?.sent).toBe(4);
    expect(first?.waiting).toBe(3);
    expect(cellOf(PICK, 4, "Email sent")).toMatch(/^Queued: emails go out a few at a time/);
    expect(cellOf("Add new recipients", 1, "Email sent")).toMatch(/^Queued: emails go out a few at a time/);
    await runGiftRequests(1);
    expect(h.state.emails.map((e) => e.email).slice(4)).toEqual(["p4@acme.com", "p5@acme.com", "p6@acme.com"]);
    expect(cellOf(PICK, 4, "Email sent")).toMatch(/^Sent /);
    await runGiftRequests(1);
    expect(h.state.emails).toHaveLength(7);
  });

  it("adds everyone with a gift page, and everyone who claimed, to their Marketo tracking lists once", async () => {
    h.state.integrations.marketo = { enabled: true, config: {} };
    h.state.tabs[PICK] = [HEADER, person("Jo", "jo@acme.com", { create: "Yes" })];
    h.state.pages = [{ id: 50, recipientEmail: "old@acme.com", url: "https://gifts.test/p/old", redeemedAt: new Date("2026-12-10T00:00:00Z") }];
    setup({ marketo: { listId: "", linkField: "", repNameField: "", repEmailField: "", tierField: "", pageListId: "700", claimedListId: "701" } });
    const run = await runGiftRequests(1);
    // Sending is off: nothing is emailed, the lists still fill. The page made in this same check is included.
    expect(h.state.emails).toEqual([]);
    expect(h.state.marketo.map((m) => [m.listId, m.rows.map((r) => r.email).sort()])).toEqual([["700", ["jo@acme.com", "old@acme.com"]], ["701", ["old@acme.com"]]]);
    expect([run?.tracked, run?.trackedClaims, run?.problems]).toEqual([2, 1, []]);
    h.state.marketo.length = 0;
    await runGiftRequests(1);
    expect(h.state.marketo).toEqual([]);
  });
  it("sends the gift and dates with each list, adds shipped and delivered, and backfills details once", async () => {
    h.state.integrations.marketo = { enabled: true, config: {} };
    h.state.tabs[PICK] = [HEADER];
    h.state.pages = [
      { id: 50, recipientEmail: "old@acme.com", url: "https://gifts.test/p/old", redeemedAt: new Date("2026-12-10T00:00:00Z"), giftChosen: "Yeti Mug", shipDate: "2026-12-11" },
      { id: 51, recipientEmail: "new@acme.com", url: "https://gifts.test/p/new" },
    ];
    // Lists only at first: nobody's details are sent.
    setup({ marketo: { pageListId: "700", claimedListId: "701" } });
    await runGiftRequests(1);
    expect(h.state.marketo.find((m) => m.listId === "701")?.rows[0].extra).toEqual({});
    h.state.marketo.length = 0;
    // The fields and two more lists are added later.
    setup({ marketo: { pageListId: "700", claimedListId: "701", shippedListId: "702", deliveredListId: "703", giftField: "giftChosen", claimedDateField: "giftClaimed", shipDateField: "giftShipped", deliveredDateField: "giftDelivered" } });
    const run = await runGiftRequests(1);
    expect(h.state.marketo.map((m) => [m.listId, m.rows.map((r) => [r.email, r.extra])])).toEqual([
      ["701", [["old@acme.com", { giftChosen: "Yeti Mug", giftClaimed: "2026-12-10" }]]],
      ["702", [["old@acme.com", { giftShipped: "2026-12-11" }]]],
    ]);
    expect([run?.trackedClaims, run?.trackedShipped, run?.trackedDelivered, run?.problems]).toEqual([1, 1, undefined, []]);
    h.state.marketo.length = 0;
    await runGiftRequests(1);
    expect(h.state.marketo).toEqual([]);
  });
  it("team pages: each person who claimed goes to the claimed list under the email they typed, once, with no gift link", async () => {
    h.state.integrations.marketo = { enabled: true, config: {} };
    h.state.tabs[PICK] = [HEADER];
    h.state.teamClaims = [{ pageId: 90, email: "jo@mb2.com", firstName: "Jo", lastName: "Lee", company: "MB2", gift: "Yeti Mug", claimedOn: "2026-12-13" }];
    setup({ marketo: { claimedListId: "701", linkField: "giftLink", giftField: "giftChosen", claimedDateField: "giftClaimed" } });
    const run = await runGiftRequests(1);
    expect(h.state.marketo).toHaveLength(1);
    expect(h.state.marketo[0]).toMatchObject({ listId: "701", linkFieldName: "" });
    expect(h.state.marketo[0].rows).toEqual([{ email: "jo@mb2.com", firstName: "Jo", lastName: "Lee", company: "MB2", link: "", extra: { giftChosen: "Yeti Mug", giftClaimed: "2026-12-13" } }]);
    expect([run?.trackedClaims, run?.problems]).toEqual([1, []]);
    h.state.marketo.length = 0;
    await runGiftRequests(1);
    expect(h.state.marketo).toEqual([]);
    // Their own gift ships: they go to the shipped list with their ship date, once.
    h.state.pages = [{ id: 90, slug: "mb2-gift", recipientEmail: "", url: "https://gifts.test/mb2-gift" }];
    h.state.teamDates = new Map([["mb2-gift|jo@mb2.com", { shipDate: "12/15/2026", deliveredDate: "" }]]);
    setup({ marketo: { claimedListId: "701", shippedListId: "702", deliveredListId: "703", shipDateField: "giftShipped" } });
    const shipRun = await runGiftRequests(1);
    expect(h.state.marketo.map((x) => [x.listId, x.rows.map((r) => [r.email, r.extra])])).toEqual([["702", [["jo@mb2.com", { giftShipped: "2026-12-15" }]]]]);
    expect([shipRun?.trackedShipped, shipRun?.trackedDelivered]).toEqual([1, undefined]);
    h.state.marketo.length = 0;
    await runGiftRequests(1);
    expect(h.state.marketo).toEqual([]);
    h.state.pages = [];
    // Only the claimed list: with just a "page made" list, team claimers go nowhere.
    h.state.marks.clear();
    setup({ marketo: { claimedListId: "", shippedListId: "", deliveredListId: "", pageListId: "700" } });
    await runGiftRequests(1);
    expect(h.state.marketo).toEqual([]);
  });
  it("tracking uses each person's existing Marketo record, passes their Salesforce id, and says who was new", async () => {
    h.state.integrations.marketo = { enabled: true, config: {} };
    h.state.tabs[PICK] = [HEADER];
    h.state.pages = [{ id: 50, recipientEmail: "old@acme.com", url: "https://gifts.test/p/old" }, { id: 51, recipientEmail: "brand-new@acme.com", url: "https://gifts.test/p/new" }];
    h.state.marketoNew = new Set(["brand-new@acme.com"]);
    setup({ marketo: { pageListId: "700", claimedListId: "", shippedListId: "", deliveredListId: "" } });
    const run = await runGiftRequests(1);
    expect(h.state.marketo[0]).toMatchObject({ listId: "700", preferExisting: true });
    expect(run?.newInMarketo).toEqual(["brand-new@acme.com"]);
    expect(run?.problems).toEqual([]);
  });
  it("puts the sending rep on the lead with every push, and once more for people already on the page-made list", async () => {
    h.state.integrations.marketo = { enabled: true, config: {} };
    h.state.tabs[PICK] = [HEADER];
    h.state.pages = [{ id: 60, recipientEmail: "amy@acme.com", url: "https://gifts.test/p/amy", repEmail: "rep@dandy.test" }, { id: 61, recipientEmail: "norep@acme.com", url: "https://gifts.test/p/norep" }];
    h.state.marks.add("page:amy@acme.com"); h.state.marks.add("page:norep@acme.com");
    setup({ marketo: { pageListId: "700", repNameField: "giftRepName", repEmailField: "giftRepEmail" } });
    await runGiftRequests(1);
    // Already listed, but Marketo doesn't know who sent the gift yet. The page with no rep has nothing to add.
    expect(h.state.marketo).toHaveLength(1);
    expect(h.state.marketo[0].rows.map((r) => [r.email, r.extra])).toEqual([["amy@acme.com", { giftRepName: "Sam Rep", giftRepEmail: "rep@dandy.test" }]]);
    h.state.marketo = [];
    await runGiftRequests(1);
    expect(h.state.marketo).toEqual([]);
  });

  describe("emails to the rep who sent the gift", () => {
    const shipped = { id: 70, recipientEmail: "amy@acme.com", url: "https://gifts.test/p/amy", repEmail: "rep@dandy.test", shipDate: "2026-12-10" };
    beforeEach(() => { h.state.tabs[PICK] = [HEADER]; });
    it("says nothing unless it's turned on", async () => {
      h.state.pages = [shipped];
      const run = await runGiftRequests(1);
      expect(h.state.repMail).toEqual([]);
      expect(run?.repAlerts).toBeUndefined();
    });
    it("tells the rep once when a gift ships, and again when it's delivered, with no Marketo involved", async () => {
      setup({ repAlerts: true });
      h.state.pages = [shipped, { id: 71, recipientEmail: "bo@acme.com", url: "https://gifts.test/p/bo", repEmail: "rep@dandy.test" }];
      const run = await runGiftRequests(1);
      expect(h.state.repMail.map((m) => [m.to, m.subject])).toEqual([["rep@dandy.test", "amy@acme.com's gift has shipped"]]);
      expect(run?.repAlerts).toBe(1);
      expect(run?.problems).toEqual([]);
      await runGiftRequests(1);
      expect(h.state.repMail).toHaveLength(1);
      h.state.pages = [{ ...shipped, deliveredDate: "2026-12-12" }];
      await runGiftRequests(1);
      expect(h.state.repMail.map((m) => m.subject)).toEqual(["amy@acme.com's gift has shipped", "amy@acme.com's gift has been delivered"]);
    });
    it("goes to the sender, one email for all their gifts, and never to an address outside the rep library", async () => {
      setup({ repAlerts: true });
      h.state.pages = [
        shipped,
        { id: 72, recipientEmail: "cy@acme.com", url: "https://gifts.test/p/cy", repEmail: "rep@dandy.test", shipDate: "12/11/2026" },
        { id: 73, recipientEmail: "di@acme.com", url: "https://gifts.test/p/di", repEmail: "other@dandy.test", shipDate: "12/11/2026" },
        { id: 74, recipientEmail: "ed@acme.com", url: "https://gifts.test/p/ed", repEmail: "stranger@elsewhere.test", shipDate: "12/11/2026" },
        { id: 75, recipientEmail: "fi@acme.com", url: "https://gifts.test/p/fi", shipDate: "12/11/2026" },
      ];
      await runGiftRequests(1);
      expect(h.state.repMail.map((m) => [m.to, m.subject])).toEqual([["rep@dandy.test", "2 of your gifts have shipped"], ["other@dandy.test", "di@acme.com's gift has shipped"]]);
    });
    it("covers each person on a team page on their own dates, to the rep on that page", async () => {
      setup({ repAlerts: true });
      h.state.pages = [{ id: 80, slug: "office-gift", recipientEmail: "", url: "https://gifts.test/office-gift", repEmail: "other@dandy.test" }];
      h.state.teamClaims = [
        { pageId: 80, email: "one@office.com", firstName: "Uma", lastName: "One", company: "Office", gift: "Mug", claimedOn: "2026-12-01" },
        { pageId: 80, email: "two@office.com", firstName: "Tom", lastName: "Two", company: "Office", gift: "Mug", claimedOn: "2026-12-02" },
      ];
      h.state.teamDates = new Map([["office-gift|one@office.com", { shipDate: "2026-12-10", deliveredDate: "" }]]);
      await runGiftRequests(1);
      expect(h.state.repMail.map((m) => [m.to, m.subject])).toEqual([["other@dandy.test", "Uma One's gift has shipped"]]);
      expect(h.state.repMail[0].html).not.toContain("Tom");
    });
    it("tries again next time when the email couldn't be sent", async () => {
      setup({ repAlerts: true });
      h.state.pages = [shipped];
      h.state.repMailFails = true;
      const run = await runGiftRequests(1);
      expect(run?.problems.join(" ")).toMatch(/Couldn't email rep@dandy.test/);
      h.state.repMailFails = false;
      await runGiftRequests(1);
      expect(h.state.repMail).toHaveLength(1);
    });
  });

  describe("emails to the person receiving the gift", () => {
    const amy = { id: 90, recipientEmail: "amy@acme.com", url: "https://gifts.test/p/amy", repEmail: "rep@dandy.test" };
    beforeEach(() => { h.state.tabs[PICK] = [HEADER]; });
    it("sends nothing unless it's turned on, even with rep emails on", async () => {
      setup({ repAlerts: true });
      h.state.pages = [{ ...amy, shipDate: "2026-12-10" }];
      await runGiftRequests(1);
      expect(h.state.custMail).toEqual([]);
    });
    it("tells them once when it ships and once when it's delivered, from the brand and not the rep", async () => {
      setup({ recipientAlerts: true });
      h.state.pages = [{ ...amy, shipDate: "2026-12-10" }];
      const run = await runGiftRequests(1);
      expect(h.state.custMail).toEqual([{ to: "amy@acme.com", subject: "Your gift has shipped", text: expect.stringContaining("has shipped and is on its way"), brand: "Dandy", replyTo: "rep@dandy.test" }]);
      expect(h.state.custMail[0].text).not.toContain("Sam Rep");
      expect(run?.recipientAlerts).toBe(1);
      await runGiftRequests(1);
      expect(h.state.custMail).toHaveLength(1);
      h.state.pages = [{ ...amy, shipDate: "2026-12-10", deliveredDate: "2026-12-12" }];
      await runGiftRequests(1);
      await runGiftRequests(1);
      expect(h.state.custMail.map((m) => m.subject)).toEqual(["Your gift has shipped", "Your gift has arrived"]);
    });
    it("sends only 'arrived' when both dates turn up together", async () => {
      setup({ recipientAlerts: true });
      h.state.pages = [{ ...amy, shipDate: "2026-12-10", deliveredDate: "2026-12-12" }];
      await runGiftRequests(1);
      await runGiftRequests(1);
      expect(h.state.custMail.map((m) => m.subject)).toEqual(["Your gift has arrived"]);
    });
    it("waits for a real date: a note in the cell emails nobody", async () => {
      setup({ recipientAlerts: true });
      h.state.pages = [{ ...amy, shipDate: "pending" }];
      await runGiftRequests(1);
      expect(h.state.custMail).toEqual([]);
    });
    it("never writes to someone who unsubscribed", async () => {
      setup({ recipientAlerts: true });
      h.state.unsubscribed.add("amy@acme.com");
      h.state.pages = [{ ...amy, shipDate: "2026-12-10" }];
      await runGiftRequests(1);
      expect(h.state.custMail).toEqual([]);
    });
    it("turning it on covers what already shipped or arrived, so only later dates send", async () => {
      h.state.pages = [{ ...amy, shipDate: "2026-12-01" }, { id: 91, recipientEmail: "bo@acme.com", url: "https://gifts.test/p/bo", repEmail: "rep@dandy.test" }];
      expect(await baselineRecipientAlerts(1)).toBe(1);
      setup({ recipientAlerts: true });
      await runGiftRequests(1);
      expect(h.state.custMail).toEqual([]);
      h.state.pages = [{ ...amy, shipDate: "2026-12-01", deliveredDate: "2026-12-14" }, { id: 91, recipientEmail: "bo@acme.com", url: "https://gifts.test/p/bo", repEmail: "rep@dandy.test", shipDate: "2026-12-14" }];
      await runGiftRequests(1);
      expect(h.state.custMail.map((m) => [m.to, m.subject])).toEqual([["amy@acme.com", "Your gift has arrived"], ["bo@acme.com", "Your gift has shipped"]]);
    });
    it("emails each person on a team page at the address they typed, on their own dates", async () => {
      setup({ recipientAlerts: true });
      h.state.pages = [{ id: 95, slug: "office-gift", recipientEmail: "", url: "https://gifts.test/office-gift", repEmail: "other@dandy.test" }];
      h.state.teamClaims = [
        { pageId: 95, email: "one@office.com", firstName: "Uma", lastName: "One", company: "Office", gift: "Mug", claimedOn: "2026-12-01" },
        { pageId: 95, email: "two@office.com", firstName: "Tom", lastName: "Two", company: "Office", gift: "Mug", claimedOn: "2026-12-02" },
      ];
      h.state.teamDates = new Map([["office-gift|one@office.com", { shipDate: "2026-12-10", deliveredDate: "" }]]);
      await runGiftRequests(1);
      expect(h.state.custMail.map((m) => [m.to, m.replyTo])).toEqual([["one@office.com", "other@dandy.test"]]);
      expect(h.state.custMail[0].text).toMatch(/^Hi Uma,/);
      expect(h.state.custMail[0].text).toContain("Your gift from Dandy (Mug) has shipped");
    });
  });

  it("leaves Marketo alone when no tracking list is set, and says so when Marketo isn't connected", async () => {
    h.state.pages = [{ id: 50, recipientEmail: "old@acme.com", url: "https://gifts.test/p/old" }];
    h.state.tabs[PICK] = [HEADER];
    await runGiftRequests(1);
    expect(h.state.marketo).toEqual([]);
    setup({ marketo: { pageListId: "700" } });
    const run = await runGiftRequests(1);
    expect(h.state.marketo).toEqual([]);
    expect(run?.problems.join(" ")).toMatch(/Marketo isn't connected/);
  });
});
