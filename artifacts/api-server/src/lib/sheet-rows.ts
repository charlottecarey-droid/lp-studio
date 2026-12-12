/**
 * Place a lead's fields under the right sheet columns BY HEADER NAME.
 *
 * The sheet writer used to append `Object.keys(fields)` positionally under
 * whatever header the first-ever row wrote. Two forms (or one form whose
 * optional fields vary, e.g. the gift form's Size, which only swag pages
 * ask) sharing a tab then shifted values under the wrong columns. Here a
 * field with no column yet gets one appended to the header, and every row is
 * laid out against the header as it stands.
 */
export const FIXED_LEAD_COLUMNS = ["Timestamp", "Page", "Slug", "Variant"] as const;

export function alignLeadRow(
  existingHeader: string[] | null,
  fixed: [string, string, string, string],
  fields: Record<string, unknown>,
): { header: string[]; row: string[]; headerChanged: boolean } {
  const fieldKeys = Object.keys(fields).filter((k) => !k.startsWith("_"));
  const header = existingHeader && existingHeader.length ? [...existingHeader] : [...FIXED_LEAD_COLUMNS];
  const before = header.length;
  for (const k of fieldKeys) if (!header.includes(k)) header.push(k);
  const byName: Record<string, string> = {};
  FIXED_LEAD_COLUMNS.forEach((c, i) => { byName[c] = fixed[i]; });
  for (const k of fieldKeys) byName[k] = String(fields[k] ?? "");
  const row = header.map((h) => byName[h] ?? "");
  return { header, row, headerChanged: !existingHeader || !existingHeader.length || header.length !== before };
}

/** Where LP Studio remembers a tab's column names (Google Sheets developer metadata on the tab), so a deleted header row can be put back exactly. */
export const HEADER_MEMORY_KEY = "lpstudio-header";

/**
 * A row LP Studio would take as column names: not blank, and no cell that
 * looks like the data it writes (an ISO timestamp or an email address). A
 * claim that landed in row 1 after the header was deleted fails this.
 */
export function looksLikeHeaderRow(row: unknown[] | null | undefined): boolean {
  const cells = (row ?? []).map((c) => String(c ?? "").trim());
  if (!cells.some(Boolean)) return false;
  return !cells.some((c) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(c) || /[^\s@]+@[^\s@]+\.[^\s@]+/.test(c));
}

/** The remembered header, from its stored JSON; null when missing or malformed. */
export function parseRememberedHeader(raw: string | null | undefined): string[] | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) && v.length && v.every((c) => typeof c === "string") ? (v as string[]) : null;
  } catch {
    return null;
  }
}

/**
 * How to file one lead row given what's in row 1 now:
 *  - "keep": row 1 is the header and already has every column;
 *  - "write": rewrite row 1 (a new column, or row 1 is blank);
 *  - "insert": row 1 holds data, i.e. the header row was deleted: insert a
 *    new row 1 above it and write the header there.
 * A blank or missing header is rebuilt from the remembered one when there is
 * one, so old rows line up again; columns this lead adds go on the end.
 */
export function planLeadRow(
  row1: string[] | null | undefined,
  remembered: string[] | null,
  fixed: [string, string, string, string],
  fields: Record<string, unknown>,
): { header: string[]; row: string[]; action: "keep" | "write" | "insert" } {
  if (looksLikeHeaderRow(row1)) {
    const { header, row, headerChanged } = alignLeadRow(row1 as string[], fixed, fields);
    return { header, row, action: headerChanged ? "write" : "keep" };
  }
  const blank = !(row1 ?? []).some((c) => String(c ?? "").trim());
  const { header, row } = alignLeadRow(remembered, fixed, fields);
  return { header, row, action: blank ? "write" : "insert" };
}
