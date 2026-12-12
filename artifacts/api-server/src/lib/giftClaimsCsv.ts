/**
 * "Export all gift claims": every gift claim LP Studio has stored, as a CSV
 * laid out like the gifting sheet's orders tab (Timestamp, Page, Slug,
 * Variant, then each form field in the order the sheet would have added it,
 * then the Salesforce columns). The backup for when the sheet is wrong:
 * paste it back in, or compare. Ship / delivered dates aren't here; those
 * only ever live on the sheet.
 */
import { FIXED_LEAD_COLUMNS } from "./sheet-rows";
import { SF_COLUMNS } from "./sales/sfdc-match";

export interface GiftClaimRow {
  leadId: number;
  submittedAt: Date;
  pageTitle: string;
  pageSlug: string;
  variantName: string;
  fields: Record<string, unknown>;
  /** [Contact ID, Account ID, match label] as the sheet writes them; omit when unknown. */
  sf?: readonly [string, string, string];
}

export const LEAD_ID_COLUMN = "LP Studio lead ID";

/** One CSV cell. Text a spreadsheet would run as a formula (=, @, or +/- not followed by a number) is prefixed with '. */
export function csvCell(v: unknown): string {
  let s = v == null ? "" : String(v);
  if (/^[=@]/.test(s) || /^[+-](?![\d.\s(])/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Claims oldest first, so the rows read like the sheet. */
export function giftClaimsCsv(claims: GiftClaimRow[]): string {
  const sorted = [...claims].sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime() || a.leadId - b.leadId);
  const fieldCols: string[] = [];
  for (const c of sorted) for (const k of Object.keys(c.fields)) {
    if (k.startsWith("_") || fieldCols.includes(k) || (FIXED_LEAD_COLUMNS as readonly string[]).includes(k) || (SF_COLUMNS as readonly string[]).includes(k)) continue;
    fieldCols.push(k);
  }
  const header = [...FIXED_LEAD_COLUMNS, ...fieldCols, ...SF_COLUMNS, LEAD_ID_COLUMN];
  const lines = [header.map(csvCell).join(",")];
  for (const c of sorted) {
    const row = [
      c.submittedAt.toISOString(), c.pageTitle, c.pageSlug, c.variantName,
      ...fieldCols.map((k) => c.fields[k]),
      ...(c.sf ?? ["", "", ""]),
      c.leadId,
    ];
    lines.push(row.map(csvCell).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}
