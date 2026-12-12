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

/**
 * One CSV cell. Text a spreadsheet would run as a formula is prefixed with ':
 * anything starting with =, @, a tab or a return, and anything starting with
 * + or - unless the whole cell is a plain number or phone number ("-3",
 * "+1 (555) 010-0100"). "-1+cmd|..." and "+1+HYPERLINK(...)" are formulas too.
 */
export function csvCell(v: unknown): string {
  let s = v == null ? "" : String(v);
  if (/^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && !/^[+-][\d\s().-]*$/.test(s))) s = `'${s}`;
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

/**
 * Claims not yet on the sheet's claims tab. Searched across every cell, so
 * it works even when the header row is gone or columns have drifted. A claim
 * is on the tab when its exact timestamp is; for a page with a single claim
 * its page slug being there also counts (rows pasted in by hand may show the
 * timestamp as a formatted date). Pages claimed more than once, like a
 * shared gift link, are matched by timestamp only, so each claim is checked.
 */
export function claimsMissingFromTab(claims: GiftClaimRow[], tabValues: string[][]): GiftClaimRow[] {
  const seen = new Set<string>();
  for (const row of tabValues) for (const c of row) { const v = String(c ?? "").trim(); if (v) seen.add(v); }
  const perSlug = new Map<string, number>();
  for (const c of claims) perSlug.set(c.pageSlug, (perSlug.get(c.pageSlug) ?? 0) + 1);
  return claims.filter((c) => {
    if (!c.pageSlug) return false;
    if (seen.has(c.submittedAt.toISOString())) return false;
    return !(perSlug.get(c.pageSlug) === 1 && seen.has(c.pageSlug));
  });
}

/** A claim as the sheet writer's lead row: the form fields plus the Salesforce columns the live writer adds. */
export function claimAsLeadRow(c: GiftClaimRow): { submittedAt: string; pageTitle: string; pageSlug: string; variantName: string; fields: Record<string, unknown> } {
  const [contact, account, match] = c.sf ?? ["", "", ""];
  return {
    submittedAt: c.submittedAt.toISOString(), pageTitle: c.pageTitle, pageSlug: c.pageSlug, variantName: c.variantName,
    fields: { ...c.fields, [SF_COLUMNS[0]]: contact, [SF_COLUMNS[1]]: account, [SF_COLUMNS[2]]: match },
  };
}
