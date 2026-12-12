/**
 * Gift requests typed on a Google Sheet (the reps' "send on my behalf" sheet).
 * Pure helpers: read a tab, decide what each row needs, and say which cells to
 * write back. The sheet work and page creation live in giftRequestsSheet.ts.
 *
 * A row is a request when its "Send?" cell says yes (tabs without that column:
 * every row with an email). LP Studio owns three columns it adds on the right:
 * its status, the gift link and when the page was made. It never writes
 * anywhere else on the tab.
 */

export type RequestTier = "premium" | "mid" | "swag";
export type RequestAudience = "customer" | "prospect";

export const REQUEST_TIERS: RequestTier[] = ["premium", "mid", "swag"];
export const TIER_LABEL: Record<RequestTier, string> = { premium: "Premium", mid: "Mid", swag: "Swag" };

/** The columns LP Studio writes (added to the right of the tab's header when missing). */
export const OWNED_COLUMNS = { status: "LP Studio status", link: "Gift link", created: "Page created" } as const;
const OWNED_ORDER = [OWNED_COLUMNS.status, OWNED_COLUMNS.link, OWNED_COLUMNS.created];

export const STATUS_CREATED = "Page created";
export const STATUS_EXISTING = "Already had a gift page";

/** "First Name" / "Send?" / "Email template (pick one…)" → "first_name" / "send" / "email_template_pick_one". */
export function headerKey(h: unknown): string {
  return String(h ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/[^a-z0-9_]/g, "");
}

type Field = "send" | "first_name" | "last_name" | "company" | "email" | "rep_email" | "sf_account_id" | "sf_contact_id" | "gift_tier" | "personal_note" | "audience" | "email_template";
const FIELD_KEYS: Record<Field, string[]> = {
  send: ["send"],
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
/** Headers that carry a hint after the name ("Email template (pick one or write your own)"). */
const PREFIX_FIELDS: Field[] = ["email_template", "personal_note"];

export interface RequestRow {
  /** 1-based row on the tab. */
  row: number;
  send: boolean;
  first_name: string; last_name: string; company: string; email: string; rep_email: string;
  sf_account_id: string; sf_contact_id: string; gift_tier: string; personal_note: string; audience: string; email_template: string;
  status: string; link: string;
  /** What the rep typed, joined: finds the row again if the tab was sorted meanwhile. */
  fingerprint: string;
}

export interface RequestsTab {
  /** Column index of each owned column; -1 when the tab doesn't have it yet. */
  owned: { status: number; link: number; created: number };
  /** Header names to add on the right, and the column the first goes in. */
  addHeaders: { names: string[]; startCol: number };
  hasSendColumn: boolean;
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
    return keys.findIndex((k) => FIELD_KEYS[f].some((name) => k.startsWith(`${name}_`)));
  };
  const col = Object.fromEntries((Object.keys(FIELD_KEYS) as Field[]).map((f) => [f, find(f)])) as Record<Field, number>;
  const missing = (["first_name", "company", "email"] as Field[]).filter((f) => col[f] < 0);
  if (missing.length) return `row 1 has no ${missing.map((m) => `"${m.replace(/_/g, " ")}"`).join(" or ")} column`;

  const ownedIdx = (name: string): number => keys.indexOf(headerKey(name));
  const owned = { status: ownedIdx(OWNED_COLUMNS.status), link: ownedIdx(OWNED_COLUMNS.link), created: ownedIdx(OWNED_COLUMNS.created) };
  const names = OWNED_ORDER.filter((n) => ownedIdx(n) < 0);
  let startCol = header.length;
  while (startCol > 0 && !String(header[startCol - 1] ?? "").trim()) startCol--;
  // The new columns' places, so this run can already write under them.
  names.forEach((n, i) => {
    const k = n === OWNED_COLUMNS.status ? "status" : n === OWNED_COLUMNS.link ? "link" : "created";
    owned[k] = startCol + i;
  });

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
      send: col.send >= 0 ? isYes(get("send")) : true,
      first_name: first, last_name: get("last_name"), company, email, rep_email: get("rep_email").toLowerCase(),
      sf_account_id: get("sf_account_id"), sf_contact_id: get("sf_contact_id"), gift_tier: get("gift_tier"),
      personal_note: get("personal_note"), audience: get("audience"), email_template: get("email_template"),
      // Only columns already on the tab hold what was written before.
      status: names.includes(OWNED_COLUMNS.status) ? "" : cell(r, owned.status),
      link: names.includes(OWNED_COLUMNS.link) ? "" : cell(r, owned.link),
      fingerprint: [first, get("last_name"), company, email, get("rep_email").toLowerCase(), get("sf_account_id")].join("\u0001").toLowerCase(),
    });
  }
  return { owned, addHeaders: { names, startCol }, hasSendColumn: col.send >= 0, rows };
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

const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/;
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
  /** The longest personal note a page takes. */
  maxNote: number;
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
  /** Asked for but left for a later run (over this run's limit). */
  waiting: number;
}

/** Decide what each requested row needs. Rows that already carry a link are done and left alone. */
export function planRequests(rows: RequestRow[], ctx: PlanContext): RequestPlan {
  const plan: RequestPlan = { create: [], notes: [], waiting: 0 };
  const queued = new Set<string>();
  const note = (r: RequestRow, status: string, link?: string) => {
    // Don't rewrite a cell that already says so.
    if (r.status === status && (!link || r.link === link)) return;
    plan.notes.push({ fingerprint: r.fingerprint, status, ...(link ? { link } : {}) });
  };
  for (const r of rows) {
    if (!r.send || r.link) continue;
    if (!r.email || !EMAIL_RE.test(r.email)) { note(r, r.email ? "Not created: the email address doesn't look right" : "Not created: add the recipient's email"); continue; }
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
    if (plan.create.length >= ctx.limit) { plan.waiting++; continue; }
    queued.add(r.email);
    const variables: Record<string, string> = {
      first_name: r.first_name.slice(0, 80), last_name: r.last_name.slice(0, 80), company: r.company.slice(0, 160),
      email: r.email, rep_email: r.rep_email, sent_via: "email", request_source: "sheet",
    };
    if (r.personal_note) variables.personal_note = r.personal_note.slice(0, ctx.maxNote);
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
