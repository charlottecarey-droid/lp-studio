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
