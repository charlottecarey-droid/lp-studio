import { SF_COLUMNS, sfSheetColumns, type SfdcMatch } from "./sales/sfdc-match";

/** Pure pieces of the "Gifting Landing Pages" tab (no DB), so they can be unit-tested. */
export const GIFT_PAGES_TAB = "Gifting Landing Pages";
export const GIFT_PAGES_HEADER = [
  "Page", "Gift status", "Sent via", "Gift chosen", "Redeemed", "Ship date", "Delivered date", "Page status", "Link", "Slug",
  "Created by", "Created", "Last updated", "Orders", "Page ID", "Recipient email", ...SF_COLUMNS,
];

/** The gift's journey, one word per stage so it maps cleanly to a Salesforce picklist. */
export type GiftStatus = "draft" | "sent" | "redeemed" | "shipped" | "delivered";
export function giftStatusOf(p: Pick<GiftPageRow, "status" | "orders" | "shipDate" | "deliveredDate">): GiftStatus {
  if (p.deliveredDate) return "delivered";
  if (p.shipDate) return "shipped";
  if (p.orders > 0) return "redeemed";
  return p.status === "published" ? "sent" : "draft";
}

export interface GiftPageRow {
  id: number; slug: string; title: string; status: string; createdBy: string | null;
  createdAt: Date; updatedAt: Date; orders: number; url?: string; formId?: number;
  /** How the link went out: "rep" (default) or "email" (marketing wave; set the `sent_via` column on the bulk upload). */
  sentVia?: string;
  /** First redemption: when and which gift (from the lead). */
  redeemedAt?: Date | null; giftChosen?: string;
  /** From the order sheet's "Ship date" / "Delivered date" columns, as written there. */
  shipDate?: string; deliveredDate?: string;
  /** The recipient email the rep entered, and its Salesforce match (null when none). */
  recipientEmail?: string; sf?: SfdcMatch | null;
  /** The recipient's first name the rep entered, for the email greeting. */
  recipientFirstName?: string;
  /** A team page: one link several people claim from (see giftPageAllowsManyClaims). */
  team?: boolean;
  /** The rep who sent it: the page's rep_email, else the address on its gift form. "" when neither is an email. */
  repEmail?: string;
}

/** One person's order on a team page, as the orders tab has it. */
export interface TeamOrder { slug: string; email: string; gift: string; timestamp?: string; shipDate?: string; deliveredDate?: string }

/** How a row on the tab is matched to one person on a team page. */
export const recipientKey = (slug: string, email: string): string => `${slug.trim()}|${email.trim().toLowerCase()}`;

/** The first order per person on each team page, in the order they came in. Orders with no email can't be told apart, so they're left out. */
export function teamOrdersBySlug(pages: Array<Pick<GiftPageRow, "slug" | "team">>, orders: TeamOrder[]): Map<string, TeamOrder[]> {
  const team = new Set(pages.filter((p) => p.team).map((p) => p.slug));
  const out = new Map<string, TeamOrder[]>();
  const seen = new Set<string>();
  for (const o of orders) {
    const email = (o.email ?? "").trim().toLowerCase();
    if (!team.has(o.slug) || !email.includes("@") || seen.has(recipientKey(o.slug, email))) continue;
    seen.add(recipientKey(o.slug, email));
    out.set(o.slug, [...(out.get(o.slug) ?? []), { ...o, email }]);
  }
  return out;
}

/**
 * The ship / delivered dates for one order: the dates typed on that person's
 * own row of the tab, else the order's own, else dates typed on the page's
 * row (which stand for everyone on that page).
 */
export function datesForOrder(edits: Pick<PagesTabEdits, "bySlug" | "byRecipient">, o: { slug: string; email?: string; shipDate?: string; deliveredDate?: string }): { shipDate: string; deliveredDate: string } {
  const mine = o.email ? edits.byRecipient.get(recipientKey(o.slug, o.email)) : undefined;
  const page = edits.bySlug.get(o.slug);
  return {
    shipDate: mine?.shipDate || o.shipDate || page?.shipDate || "",
    deliveredDate: mine?.deliveredDate || o.deliveredDate || page?.deliveredDate || "",
  };
}

/**
 * The gift pages of the campaign running now: those whose gift form is the
 * one on the default gift pages, so their claims land on the same sheet.
 * A new campaign uses a new gift form (linked to its own sheet), which
 * starts it with nobody gifted. With no form to go by, every page counts.
 */
export function pagesInCampaign<T extends { formId?: number }>(pages: T[], campaignFormIds: number[]): T[] {
  if (!campaignFormIds.length) return pages;
  return pages.filter((p) => p.formId !== undefined && campaignFormIds.includes(p.formId));
}

export interface ExistingGiftRecipient {
  email: string;
  /** Their gift page's link and when it was made; absent when they only appear on the order sheet. */
  url?: string; createdAt?: string;
  /** "sheet" (made from the reps' sheet), "wizard", or "" when unknown. */
  madeBy: string;
  claimed: boolean; gift: string;
}

/** Of these emails, the ones that already have a gift page or an order this campaign (newest page first in `pages`). */
export function existingGiftRecipients(emails: string[], pages: GiftPageRow[], orders: Array<{ email?: string; gift: string }>): ExistingGiftRecipient[] {
  const out: ExistingGiftRecipient[] = [];
  for (const email of emails) {
    const page = pages.find((p) => p.recipientEmail === email);
    const order = orders.find((o) => !!o.email && o.email === email);
    if (!page && !order) continue;
    const claimed = !!order || (page?.orders ?? 0) > 0;
    out.push({
      email,
      ...(page?.url ? { url: page.url } : {}),
      ...(page ? { createdAt: page.createdAt.toISOString() } : {}),
      madeBy: !page ? "" : page.createdBy === "gift-requests-sheet" ? "sheet" : "wizard",
      claimed, gift: claimed ? order?.gift || page?.giftChosen || "" : "",
    });
  }
  return out;
}

const pageRow = (p: GiftPageRow): string[] => [
  p.title, giftStatusOf(p), p.sentVia || "rep", p.giftChosen ?? "", p.redeemedAt ? p.redeemedAt.toISOString() : "", p.shipDate ?? "", p.deliveredDate ?? "",
  p.status, p.url ?? "", p.slug, p.createdBy ?? "",
  p.createdAt.toISOString(), p.updatedAt.toISOString(), String(p.orders), String(p.id),
  p.recipientEmail ?? "", ...sfSheetColumns(p.sf),
];

/** Rows of the tab, one per page, aligned with GIFT_PAGES_HEADER. */
export function giftPagesSheetValues(pages: GiftPageRow[]): string[][] {
  return pages.map(pageRow);
}

/** A row of the tab and what it stands for: a page, or one person's order on a team page. */
export interface PagesTabRow { cells: string[]; slug: string; recipient: string }

/**
 * The tab's rows: one per page, and under each team page one more per person
 * who claimed from it, so each has their own ship and delivered date. The
 * team page's own row stays as the page (its dates, if typed, stand for
 * everyone who has none of their own).
 */
export function giftPagesTabRows(
  pages: GiftPageRow[], teamOrders: Map<string, TeamOrder[]>, edits: Pick<PagesTabEdits, "bySlug" | "byRecipient">,
  sfByEmail: Map<string, SfdcMatch | null> = new Map(),
): PagesTabRow[] {
  return pages.flatMap((p) => {
    const rows: PagesTabRow[] = [{ cells: pageRow(p), slug: p.slug, recipient: "" }];
    if (!p.team) return rows;
    for (const o of teamOrders.get(p.slug) ?? []) {
      const d = datesForOrder(edits, o);
      const when = Date.parse(o.timestamp ?? "");
      const person: GiftPageRow = {
        ...p, orders: 1, giftChosen: o.gift, redeemedAt: Number.isFinite(when) ? new Date(when) : null,
        shipDate: d.shipDate, deliveredDate: d.deliveredDate, recipientEmail: o.email, sf: sfByEmail.get(o.email) ?? null,
      };
      rows.push({ cells: pageRow(person), slug: p.slug, recipient: o.email });
    }
    return rows;
  });
}

const keyOf = (h: unknown): string => String(h ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const SHIP_RE = /^ship(ped)?([ _-]?date)?$/i;
const DELIVERED_RE = /^deliver(ed|y)([ _-]?date)?$/i;

/** What people typed on the tab that LP Studio must not wipe when it rewrites it. */
export interface PagesTabEdits {
  /** Per slug: ship / delivered dates typed on the page's own row, and values of the team's own extra columns. */
  bySlug: Map<string, { shipDate: string; deliveredDate: string; extras: string[] }>;
  /** The same per person on a team page (see recipientKey): each row that names a recipient email. */
  byRecipient: Map<string, { shipDate: string; deliveredDate: string; extras: string[] }>;
  /** Columns the team added that LP Studio doesn't write (notes, tracking numbers...), in their order. */
  extraHeader: string[];
  /** Every row as column name (lower-cased) → value, to carry over rows for pages LP Studio no longer lists. */
  rows: Array<{ slug: string; cells: Map<string, string> }>;
}

/**
 * Old tab rows typed in by hand, laid out under `header` by column name. A row
 * LP Studio wrote has a Page ID; when that page is deleted (or now left off as
 * a test), its row goes. Only rows with no Page ID, and not one of `slugs`, stay.
 */
export function keptPagesTabRows(edits: PagesTabEdits, slugs: Set<string>, header: string[]): string[][] {
  return edits.rows
    .filter((r) => !r.slug || !slugs.has(r.slug))
    .filter((r) => !(r.cells.get("page id") ?? ""))
    .filter((r) => [...r.cells.values()].some(Boolean))
    .map((r) => header.map((h) => r.cells.get(keyOf(h)) ?? ""));
}

/**
 * Read the current "Gifting Landing Pages" tab before it's rewritten: the
 * Ship date / Delivered date the team fills in by hand, and any columns they
 * added. Rows are matched to pages by Slug, and to one person on a team page
 * by Slug plus Recipient email.
 *
 * A slug with several rows is a team page: its page row is the one with no
 * recipient email. If that row is missing (deleted, say), no row speaks for
 * the whole page, so one person's dates are never applied to everyone.
 */
export function readPagesTabEdits(values: string[][]): PagesTabEdits {
  const header = (values[0] ?? []).map((h) => String(h ?? "").trim());
  const ours = new Set(GIFT_PAGES_HEADER.map(keyOf));
  const slugCol = header.findIndex((h) => /^slug$/i.test(h));
  const shipCol = header.findIndex((h) => SHIP_RE.test(h));
  const deliveredCol = header.findIndex((h) => DELIVERED_RE.test(h));
  const extraCols = header.map((h, i) => (h && !ours.has(keyOf(h)) && i !== shipCol && i !== deliveredCol ? i : -1)).filter((i) => i >= 0);
  const bySlug: PagesTabEdits["bySlug"] = new Map();
  const rows: PagesTabEdits["rows"] = values.slice(1).map((row) => ({
    slug: slugCol >= 0 ? String(row[slugCol] ?? "").trim() : "",
    cells: new Map(header.map((h, i) => [keyOf(h), String(row[i] ?? "").trim()] as [string, string]).filter(([k]) => k)),
  }));
  const byRecipient: PagesTabEdits["byRecipient"] = new Map();
  if (slugCol >= 0) {
    const emailCol = header.findIndex((h) => /^recipient[ _-]?email$/i.test(h));
    const perSlug = new Map<string, Array<{ email: string; entry: { shipDate: string; deliveredDate: string; extras: string[] } }>>();
    for (const row of values.slice(1)) {
      const slug = String(row[slugCol] ?? "").trim();
      if (!slug) continue;
      const cell = (i: number) => (i >= 0 ? String(row[i] ?? "").trim() : "");
      const email = cell(emailCol).toLowerCase();
      const entry = { shipDate: cell(shipCol), deliveredDate: cell(deliveredCol), extras: extraCols.map(cell) };
      perSlug.set(slug, [...(perSlug.get(slug) ?? []), { email, entry }]);
      if (email && !byRecipient.has(recipientKey(slug, email))) byRecipient.set(recipientKey(slug, email), entry);
    }
    for (const [slug, found] of perSlug) {
      const page = found.find((f) => !f.email) ?? (new Set(found.map((f) => f.email)).size === 1 ? found[0] : undefined);
      if (page) bySlug.set(slug, page.entry);
    }
  }
  return { bySlug, byRecipient, extraHeader: extraCols.map((i) => header[i]), rows };
}

/** The tab's layout is wrong in a way LP Studio won't guess around; the message is shown to the user as is. */
export class SheetLayoutError extends Error {
  constructor(message: string) { super(message); this.name = "SheetLayoutError"; }
}

/**
 * The tab's cells with a usable header row, before readPagesTabEdits. The tab
 * is matched to pages by its "Slug" column; if row 1 was deleted or sorted
 * away, reading it as is would lose every typed ship / delivered date and turn
 * a page's row into column names. So:
 *  - an empty tab, or one whose row 1 names a Slug column: returned as is;
 *  - no Slug header, but most rows hold a known page slug where LP Studio
 *    writes it: the header row is gone, so the rows are read as LP Studio laid
 *    them out (columns past its own are kept as "Column N");
 *  - anything else: null. The caller must not rewrite the tab.
 */
export function pagesTabWithHeader(values: string[][], knownSlugs: Set<string>): string[][] | null {
  const filled = values.filter((r) => r.some((c) => String(c ?? "").trim()));
  if (!filled.length) return values;
  if ((values[0] ?? []).some((h) => /^slug$/i.test(String(h ?? "").trim()))) return values;
  const slugAt = GIFT_PAGES_HEADER.indexOf("Slug");
  const hits = filled.filter((r) => knownSlugs.has(String(r[slugAt] ?? "").trim())).length;
  if (!hits || hits * 2 < filled.length) return null;
  const width = Math.max(GIFT_PAGES_HEADER.length, ...filled.map((r) => r.length));
  const header = [...GIFT_PAGES_HEADER, ...Array.from({ length: width - GIFT_PAGES_HEADER.length }, (_, i) => `Column ${GIFT_PAGES_HEADER.length + i + 1}`)];
  return [header, ...values];
}

/** Emails whose pages are testing, left out of the tracking sheet (comma list in GIFT_SHEET_TEST_EMAILS). */
export function testEmails(env: string | undefined = process.env.GIFT_SHEET_TEST_EMAILS): string[] {
  return (env ?? "charlotte.carey@meetdandy.com").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
}

/**
 * A test page: addressed to a test user, or named as a test ("test" as a word
 * in its slug or title). Who built it doesn't matter: the marketing team
 * builds real pages for reps (and shared team pages like /mb2-gift), and the
 * sheet should list every one the Sales Console does.
 */
export function isTestGiftPage(p: Pick<GiftPageRow, "recipientEmail"> & { slug?: string; title?: string }, tests: string[] = testEmails()): boolean {
  const to = (p.recipientEmail ?? "").trim().toLowerCase();
  if (to && tests.includes(to)) return true;
  return /(^|[^a-z])test([^a-z]|$)/i.test(`${p.slug ?? ""} ${p.title ?? ""}`);
}
