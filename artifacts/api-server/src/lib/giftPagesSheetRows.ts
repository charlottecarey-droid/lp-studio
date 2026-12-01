import { SF_COLUMNS, sfSheetColumns, type SfdcMatch } from "./sales/sfdc-match";

/** Pure pieces of the "Gifting Landing Pages" tab (no DB), so they can be unit-tested. */
export const GIFT_PAGES_TAB = "Gifting Landing Pages";
export const GIFT_PAGES_HEADER = ["Page", "Status", "Link", "Slug", "Created by", "Created", "Last updated", "Orders", "Page ID", "Recipient email", ...SF_COLUMNS];

export interface GiftPageRow {
  id: number; slug: string; title: string; status: string; createdBy: string | null;
  createdAt: Date; updatedAt: Date; orders: number; url?: string; formId?: number;
  /** The recipient email the rep entered, and its Salesforce match (null when none). */
  recipientEmail?: string; sf?: SfdcMatch | null;
}

/** Rows of the tab, one per page, aligned with GIFT_PAGES_HEADER. */
export function giftPagesSheetValues(pages: GiftPageRow[]): string[][] {
  return pages.map((p) => [
    p.title, p.status, p.url ?? "", p.slug, p.createdBy ?? "",
    p.createdAt.toISOString(), p.updatedAt.toISOString(), String(p.orders), String(p.id),
    p.recipientEmail ?? "", ...sfSheetColumns(p.sf),
  ]);
}
