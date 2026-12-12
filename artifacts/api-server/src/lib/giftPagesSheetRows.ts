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
}

/** Rows of the tab, one per page, aligned with GIFT_PAGES_HEADER. */
export function giftPagesSheetValues(pages: GiftPageRow[]): string[][] {
  return pages.map((p) => [
    p.title, giftStatusOf(p), p.sentVia || "rep", p.giftChosen ?? "", p.redeemedAt ? p.redeemedAt.toISOString() : "", p.shipDate ?? "", p.deliveredDate ?? "",
    p.status, p.url ?? "", p.slug, p.createdBy ?? "",
    p.createdAt.toISOString(), p.updatedAt.toISOString(), String(p.orders), String(p.id),
    p.recipientEmail ?? "", ...sfSheetColumns(p.sf),
  ]);
}

const keyOf = (h: unknown): string => String(h ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const SHIP_RE = /^ship(ped)?([ _-]?date)?$/i;
const DELIVERED_RE = /^deliver(ed|y)([ _-]?date)?$/i;

/** What people typed on the tab that LP Studio must not wipe when it rewrites it. */
export interface PagesTabEdits {
  /** Per slug: ship / delivered dates typed on the tab, and values of the team's own extra columns. */
  bySlug: Map<string, { shipDate: string; deliveredDate: string; extras: string[] }>;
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
 * added. Rows are matched to pages by Slug.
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
  if (slugCol >= 0) {
    for (const row of values.slice(1)) {
      const slug = String(row[slugCol] ?? "").trim();
      if (!slug || bySlug.has(slug)) continue;
      const cell = (i: number) => (i >= 0 ? String(row[i] ?? "").trim() : "");
      bySlug.set(slug, { shipDate: cell(shipCol), deliveredDate: cell(deliveredCol), extras: extraCols.map(cell) });
    }
  }
  return { bySlug, extraHeader: extraCols.map((i) => header[i]), rows };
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
