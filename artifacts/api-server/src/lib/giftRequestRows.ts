/**
 * Gift requests typed on a Google Sheet (the reps' "send on my behalf" sheet).
 * Pure helpers: read a tab, decide what each row needs, and say which cells to
 * write back. The sheet work and page creation live in giftRequestsSheet.ts.
 *
 * A row is a request when its "Create page?" cell says yes ("Send?" on older
 * copies). A tab without that column is refused: guessing that every row is a
 * request would make a page for everyone on the list. A row whose
 * "Approved to send?" cell says yes is emailed its gift link once it has one.
 * LP Studio owns four columns it adds on the right: its status, the gift
 * link, when the page was made, and how the email went. It never writes
 * anywhere else on the tab.
 */

export type RequestTier = "premium" | "mid" | "swag";
export type RequestAudience = "customer" | "prospect";

export const REQUEST_TIERS: RequestTier[] = ["premium", "mid", "swag"];
export const TIER_LABEL: Record<RequestTier, string> = { premium: "Premium", mid: "Mid", swag: "Swag" };

/** The columns LP Studio writes (added to the right of the tab's header when missing). */
export const OWNED_COLUMNS = { status: "LP Studio status", link: "Gift link", created: "Page created", sent: "Email sent" } as const;
type OwnedKey = keyof typeof OWNED_COLUMNS;
const OWNED_KEYS = Object.keys(OWNED_COLUMNS) as OwnedKey[];

export const STATUS_CREATED = "Page created";
export const STATUS_EXISTING = "Already had a gift page";
export const QUEUED_WORKSPACE = "Queued: today's limit for the workspace is reached. LP Studio will do this automatically when there's room.";
export const QUEUED_REP = "Queued: this rep's limit for today is reached. LP Studio will do this automatically when there's room.";
export const QUEUED_PACED = "Queued: emails go out a few at a time so they land in the inbox. This one will send by itself, usually within a few hours.";

/** "First Name" / "Send?" / "Email template (pick one…)" → "first_name" / "send" / "email_template_pick_one". */
export function headerKey(h: unknown): string {
  return String(h ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/[^a-z0-9_]/g, "");
}

type Field = "send" | "approved" | "first_name" | "last_name" | "company" | "email" | "rep_email" | "sf_account_id" | "sf_contact_id" | "gift_tier" | "personal_note" | "audience" | "email_template";
const FIELD_KEYS: Record<Field, string[]> = {
  send: ["create_page", "send"],
  approved: ["approved_to_send", "approved"],
  first_name: ["first_name", "firstname"],
  last_name: ["last_name", "lastname"],
  company: ["company", "account_name", "account"],
  email: ["email", "recipient_email"],
  rep_email: ["rep_email"],
  sf_account_id: ["sf_account_id", "sfdc_account_id", "salesforce_account_id"],
  sf_contact_id: ["sf_contact_id", "sfdc_contact_id", "salesforce_contact_id"],
  gift_tier: ["gift_tier", "tier"],
  personal_note: ["personal_note"],
  audience: ["audience"],
  email_template: ["email_template"],
};
/** Headers that may carry a hint after the name ("Email template (pick one or write your own)", "Create page? (pick Yes)"). */
const PREFIX_FIELDS: Field[] = ["email_template", "personal_note", "send", "approved"];

export interface RequestRow {
  /** 1-based row on the tab. */
  row: number;
  send: boolean;
  first_name: string; last_name: string; company: string; email: string; rep_email: string;
  sf_account_id: string; sf_contact_id: string; gift_tier: string; personal_note: string; audience: string; email_template: string;
  /** "Approved to send?" says yes. */
  approved: boolean;
  status: string; link: string;
  /** LP Studio's "Email sent" cell: "Sent …" once it went, or why it didn't. */
  sent: string;
  /** What the rep typed, joined: finds the row again if the tab was sorted meanwhile. */
  fingerprint: string;
}

export interface RequestsTab {
  /** Column index of each owned column; -1 when the tab doesn't have it yet. */
  owned: Record<OwnedKey, number>;
  /** Header names to add on the right, and the column the first goes in. */
  addHeaders: { names: string[]; startCol: number };
  rows: RequestRow[];
}

const cell = (r: string[], i: number): string => (i >= 0 ? String(r[i] ?? "").trim() : "");
const isYes = (v: string): boolean => /^(y|yes|true|x|✓|✔)$/i.test(v.trim());

/** Read a requests tab. A string back means the tab can't be used, and why. */
export function parseRequestsTab(values: string[][]): RequestsTab | string {
  const header = values[0] ?? [];
  if (!header.some((h) => String(h ?? "").trim())) return "row 1 is empty, so there are no column names to read";
  const keys = header.map(headerKey);
  const find = (f: Field): number => {
    const exact = keys.findIndex((k) => FIELD_KEYS[f].includes(k));
    if (exact >= 0 || !PREFIX_FIELDS.includes(f)) return exact;
    // Only the two-word names: a bare "send" would also claim "Send via" or "Send date".
    return keys.findIndex((k) => FIELD_KEYS[f].some((name) => name.includes("_") && k.startsWith(`${name}_`)));
  };
  const col = Object.fromEntries((Object.keys(FIELD_KEYS) as Field[]).map((f) => [f, find(f)])) as Record<Field, number>;
  const missing = (["first_name", "company", "email"] as Field[]).filter((f) => col[f] < 0);
  if (missing.length) return `row 1 has no ${missing.map((m) => `"${m.replace(/_/g, " ")}"`).join(" or ")} column`;
  if (col.send < 0) return `row 1 has no "Create page?" column, so LP Studio can't tell which rows are requests. Nothing was created`;

  const ownedIdx = (name: string): number => keys.indexOf(headerKey(name));
  const owned = Object.fromEntries(OWNED_KEYS.map((k) => [k, ownedIdx(OWNED_COLUMNS[k])])) as Record<OwnedKey, number>;
  const absent = OWNED_KEYS.filter((k) => owned[k] < 0);
  const names = absent.map((k) => OWNED_COLUMNS[k]);
  let startCol = header.length;
  while (startCol > 0 && !String(header[startCol - 1] ?? "").trim()) startCol--;
  // The new columns' places, so this run can already write under them.
  absent.forEach((k, i) => { owned[k] = startCol + i; });
  // Only columns already on the tab hold what was written before.
  const before = (r: string[], k: OwnedKey): string => (absent.includes(k) ? "" : cell(r, owned[k]));

  const rows: RequestRow[] = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i] ?? [];
    const get = (f: Field): string => cell(r, col[f]);
    const email = get("email").toLowerCase();
    const first = get("first_name");
    const company = get("company");
    if (!email && !first && !company) continue;
    rows.push({
      row: i + 1,
      send: isYes(get("send")),
      first_name: first, last_name: get("last_name"), company, email, rep_email: get("rep_email").toLowerCase(),
      sf_account_id: get("sf_account_id"), sf_contact_id: get("sf_contact_id"), gift_tier: get("gift_tier"),
      personal_note: get("personal_note"), audience: get("audience"), email_template: get("email_template"),
      approved: col.approved >= 0 && isYes(get("approved")),
      status: before(r, "status"), link: before(r, "link"), sent: before(r, "sent"),
      fingerprint: [first, get("last_name"), company, email, get("rep_email").toLowerCase(), get("sf_account_id")].join("\u0001").toLowerCase(),
    });
  }
  return { owned, addHeaders: { names, startCol }, rows };
}

/** "Premium" / "mid-tier" / "Dandy swag" → the tier; blank → `fallback`; anything else → null. */
export function tierOf(v: string, fallback: RequestTier): RequestTier | null {
  const s = v.trim().toLowerCase();
  if (!s) return fallback;
  if (s.startsWith("prem")) return "premium";
  if (s.startsWith("mid")) return "mid";
  if (s.includes("swag")) return "swag";
  return null;
}

/** The audience column when filled; else a "Cold prospect" email template means prospect; else customer. */
export function audienceOf(audience: string, emailTemplate: string): RequestAudience {
  const a = audience.trim().toLowerCase();
  if (a.startsWith("prospect")) return "prospect";
  if (a.startsWith("customer")) return "customer";
  return /\bprospect\b/i.test(emailTemplate) ? "prospect" : "customer";
}

const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]{2,}$/;
/** One plain address: no spaces, line breaks, lists or angle brackets. */
export const isEmail = (v: string): boolean => v.length <= 254 && EMAIL_RE.test(v);
/** Salesforce ids are stored as their first 15 characters (the 18-character form adds a checksum). */
export const sf15 = (id: string): string => (/^[a-zA-Z0-9]{15}([a-zA-Z0-9]{3})?$/.test(id.trim()) ? id.trim().slice(0, 15) : "");

export interface PlanContext {
  /** Emails that already have a gift page, with its link ("" when the page has no link yet). */
  existing: Map<string, string>;
  /** Is this rep email in Sales Reps? */
  isRep: (email: string) => boolean;
  /** Tiers that have a saved gift setup. */
  tiersReady: Set<RequestTier>;
  defaultTier: RequestTier;
  /** Most pages to create this run. */
  limit: number;
  /** Pages the workspace may still make today. */
  dayLeft: number;
  /** Pages this rep may still have made today. */
  repLeft: (repEmail: string) => number;
  /** The longest personal note a page takes. */
  maxNote: number;
  /** Ready-made notes by their short name (see parseNoteOptions). A cell holding a name gets the note. */
  notes?: Map<string, string>;
}

const noteKey = (s: string): string => s.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * The "Note options" tab: column A is the note, column B its short name
 * ("Good for"). Row 1 is headings. A name that appears twice keeps its first note.
 */
export function parseNoteOptions(values: string[][]): Map<string, string> {
  const out = new Map<string, string>();
  for (const row of values.slice(1)) {
    const note = String(row[0] ?? "").trim();
    const name = noteKey(String(row[1] ?? ""));
    if (note && name && !out.has(name)) out.set(name, note);
  }
  return out;
}

/** What goes on the page: the ready-made note when the cell holds one's name, otherwise the rep's own words. */
export function resolveNote(cell: string, notes?: Map<string, string>): string {
  return notes?.get(noteKey(cell)) ?? cell;
}

export interface CreateRequest {
  fingerprint: string; email: string; tier: RequestTier; audience: RequestAudience;
  variables: Record<string, string>; sfContactId: string;
}
export interface CellNote { fingerprint: string; status: string; link?: string }

export interface RequestPlan {
  create: CreateRequest[];
  /** Rows to mark without creating anything: a problem to fix, or the page they already have. */
  notes: CellNote[];
  /** Asked for but left for a later run (over this run's limit or a daily limit). */
  waiting: number;
}

/** Decide what each requested row needs. Rows that already carry a link are done and left alone. */
export function planRequests(rows: RequestRow[], ctx: PlanContext): RequestPlan {
  const plan: RequestPlan = { create: [], notes: [], waiting: 0 };
  const queued = new Set<string>();
  const usedByRep = new Map<string, number>();
  const note = (r: RequestRow, status: string, link?: string) => {
    // Don't rewrite a cell that already says so.
    if (r.status === status && (!link || r.link === link)) return;
    plan.notes.push({ fingerprint: r.fingerprint, status, ...(link ? { link } : {}) });
  };
  for (const r of rows) {
    if (!r.send || r.link) continue;
    if (!r.email || !isEmail(r.email)) { note(r, r.email ? "Not created: the email address doesn't look right" : "Not created: add the recipient's email"); continue; }
    if (ctx.existing.has(r.email)) {
      const link = ctx.existing.get(r.email) ?? "";
      note(r, STATUS_EXISTING, link || undefined);
      continue;
    }
    // The same person asked for twice on the tab: one page; both rows get its link.
    if (queued.has(r.email)) continue;
    if (!r.first_name) { note(r, "Not created: add a first name"); continue; }
    if (!r.company) { note(r, "Not created: add the company"); continue; }
    if (!r.rep_email) { note(r, "Not created: add the rep's email"); continue; }
    if (!ctx.isRep(r.rep_email)) { note(r, `Not created: ${r.rep_email} isn't in Sales Reps in LP Studio`); continue; }
    const tier = tierOf(r.gift_tier, ctx.defaultTier);
    if (!tier) { note(r, "Not created: gift tier must be Premium, Mid or Swag"); continue; }
    if (!ctx.tiersReady.has(tier)) { note(r, `Waiting: no gift setup is saved for the ${TIER_LABEL[tier]} tier yet`); continue; }
    // Daily limits say so on the row (it may be a day); the per-check limit clears within minutes, so it doesn't.
    if (plan.create.length >= ctx.dayLeft) { plan.waiting++; note(r, QUEUED_WORKSPACE); continue; }
    const repUsed = usedByRep.get(r.rep_email) ?? 0;
    if (repUsed >= ctx.repLeft(r.rep_email)) { plan.waiting++; note(r, QUEUED_REP); continue; }
    if (plan.create.length >= ctx.limit) { plan.waiting++; continue; }
    usedByRep.set(r.rep_email, repUsed + 1);
    queued.add(r.email);
    const variables: Record<string, string> = {
      first_name: r.first_name.slice(0, 80), last_name: r.last_name.slice(0, 80), company: r.company.slice(0, 160),
      email: r.email, rep_email: r.rep_email, sent_via: "email", request_source: "sheet",
    };
    if (r.personal_note) variables.personal_note = resolveNote(r.personal_note, ctx.notes).slice(0, ctx.maxNote);
    const acct = sf15(r.sf_account_id);
    if (acct) variables.sf_account_id = acct;
    plan.create.push({ fingerprint: r.fingerprint, email: r.email, tier, audience: audienceOf(r.audience, r.email_template), variables, sfContactId: sf15(r.sf_contact_id) });
  }
  return plan;
}

export interface CellWrite { row: number; col: number; value: string }

/**
 * The cells to write, against the tab as it is NOW (re-read after the pages
 * were made): rows are found again by what the rep typed, so a tab sorted or
 * added to in the meantime still gets each link on the right row. A created
 * page's link goes on every requested row with that email.
 */
export function writesFor(tab: RequestsTab, created: Map<string, string>, notes: CellNote[], today: string): CellWrite[] {
  const out: CellWrite[] = [];
  const noteBy = new Map(notes.map((n) => [n.fingerprint, n]));
  for (const r of tab.rows) {
    if (!r.send || r.link) continue;
    const link = created.get(r.email);
    if (link) {
      out.push({ row: r.row, col: tab.owned.status, value: STATUS_CREATED }, { row: r.row, col: tab.owned.link, value: link }, { row: r.row, col: tab.owned.created, value: today });
      continue;
    }
    const n = noteBy.get(r.fingerprint);
    if (!n) continue;
    if (r.status !== n.status) out.push({ row: r.row, col: tab.owned.status, value: n.status });
    if (n.link) out.push({ row: r.row, col: tab.owned.link, value: n.link });
  }
  return out;
}

export interface SendRequest {
  link: string; email: string; first_name: string; last_name: string; company: string; rep_email: string;
  /** The row's "Gift tier" cell, as typed. */
  gift_tier: string;
  /** The row's "Email template" cell: a template's name, the rep's own email, or blank. */
  template: string;
}

/** Done either way: emailed by LP Studio, or handed to Marketo to send. */
export const isSent = (cellText: string): boolean => /^(sent|added to marketo)\b/i.test(cellText.trim());

export interface SendLimits {
  limit: number;
  dayLeft: number;
  repLeft: (repEmail: string) => number;
  /** Emails this rep may still send in this check; the rest wait for the next one. Unset: no pacing. */
  repCheckLeft?: (repEmail: string) => number;
}

/**
 * Rows to email: approved, with a gift link, not sent yet. One email per link
 * (the same person approved on two rows gets one), up to the limits. Links
 * held back by a daily limit come back in `queued` with the text for their row.
 */
export function planSends(rows: RequestRow[], limits: number | SendLimits): { send: SendRequest[]; waiting: number; queued: Map<string, string> } {
  const l: SendLimits = typeof limits === "number" ? { limit: limits, dayLeft: Infinity, repLeft: () => Infinity } : limits;
  const send: SendRequest[] = [];
  const seen = new Set<string>();
  const queued = new Map<string, string>();
  const usedByRep = new Map<string, number>();
  let waiting = 0;
  for (const r of rows) {
    if (!r.approved || !r.link || isSent(r.sent) || seen.has(r.link)) continue;
    // Someone else on the tab already got this link's email.
    if (rows.some((o) => o.link === r.link && isSent(o.sent))) continue;
    seen.add(r.link);
    if (send.length >= l.dayLeft) { waiting++; queued.set(r.link, QUEUED_WORKSPACE); continue; }
    const repUsed = usedByRep.get(r.rep_email) ?? 0;
    if (repUsed >= l.repLeft(r.rep_email)) { waiting++; queued.set(r.link, QUEUED_REP); continue; }
    // A rep's emails go a few per check, not all at once: a burst from one mailbox is what spam filters look for.
    if (l.repCheckLeft && repUsed >= l.repCheckLeft(r.rep_email)) { waiting++; queued.set(r.link, QUEUED_PACED); continue; }
    if (send.length >= l.limit) { waiting++; continue; }
    usedByRep.set(r.rep_email, repUsed + 1);
    send.push({ link: r.link, email: r.email, first_name: r.first_name, last_name: r.last_name, gift_tier: r.gift_tier, company: r.company, rep_email: r.rep_email, template: r.email_template });
  }
  return { send, waiting, queued };
}

/** "Email sent" cells to write, against the tab as it is now: each link's outcome on every approved row that carries it. */
export function sendWritesFor(tab: RequestsTab, outcomes: Map<string, string>): CellWrite[] {
  const out: CellWrite[] = [];
  for (const r of tab.rows) {
    if (!r.approved || !r.link || isSent(r.sent)) continue;
    const text = outcomes.get(r.link);
    if (text && text !== r.sent) out.push({ row: r.row, col: tab.owned.sent, value: text });
  }
  return out;
}

/** What's left of the per-check, workspace-per-day and rep-per-day limits; `use` spends one. */
export function makeLimiter(perRun: number, dayLimit: number, repDayLimit: number, usedToday: Map<string, number>) {
  let runLeft = perRun;
  let dayLeft = Math.max(0, dayLimit - [...usedToday.values()].reduce((a, b) => a + b, 0));
  const byRep = new Map(usedToday);
  return {
    get limit() { return Math.max(0, runLeft); },
    get dayLeft() { return Math.max(0, dayLeft); },
    repLeft: (rep: string) => Math.max(0, repDayLimit - (byRep.get(rep) ?? 0)),
    use(rep: string) { runLeft--; dayLeft--; byRep.set(rep, (byRep.get(rep) ?? 0) + 1); },
  };
}

export interface MarketoFields { linkField: string; repNameField: string; repEmailField: string; tierField: string }
export interface MarketoLead { email: string; firstName: string; lastName: string; company: string; link: string; extra: Record<string, string> }

/** The Marketo lead for each approved row: the link, plus the rep and tier on whichever fields are set up. */
export function marketoLeads(sends: SendRequest[], fields: MarketoFields, repName: (repEmail: string) => string, defaultTier: RequestTier): MarketoLead[] {
  return sends.map((s) => {
    const extra: Record<string, string> = {};
    if (fields.repNameField) extra[fields.repNameField] = repName(s.rep_email);
    if (fields.repEmailField) extra[fields.repEmailField] = s.rep_email;
    if (fields.tierField) extra[fields.tierField] = TIER_LABEL[tierOf(s.gift_tier, defaultTier) ?? defaultTier];
    return { email: s.email, firstName: s.first_name, lastName: s.last_name, company: s.company, link: s.link, extra };
  });
}

/** Each row's "Email sent" text after a Marketo push, by gift link, and how many went on the list. */
export function marketoOutcomes(sends: SendRequest[], result: { listed: string[]; rejected: Record<string, string>; reasons: string[] }, today: string): { outcomes: Map<string, string>; pushed: number; notSent: number } {
  const listed = new Set(result.listed.map((e) => e.toLowerCase()));
  const outcomes = new Map<string, string>();
  let pushed = 0;
  let notSent = 0;
  for (const s of sends) {
    if (listed.has(s.email)) { outcomes.set(s.link, `Added to Marketo list ${today}`); pushed++; continue; }
    const why = (result.rejected[s.email] ?? result.reasons[0] ?? "it couldn't add them to the list").replace(/\s+/g, " ").slice(0, 160);
    outcomes.set(s.link, `Not sent: Marketo didn't take this person (${why}). It will try again on the next check.`);
    notSent++;
  }
  return { outcomes, pushed, notSent };
}
