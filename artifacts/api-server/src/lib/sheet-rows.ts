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

/** A column name as compared: case, extra spaces and a trailing colon don't matter. */
export function headerKey(name: string): string {
  return String(name ?? "").trim().replace(/:$/, "").replace(/\s+/g, " ").toLowerCase();
}

export function alignLeadRow(
  existingHeader: string[] | null,
  fixed: [string, string, string, string],
  fields: Record<string, unknown>,
): { header: string[]; row: string[]; headerChanged: boolean } {
  const fieldKeys = Object.keys(fields).filter((k) => !k.startsWith("_"));
  const header = existingHeader && existingHeader.length ? existingHeader.map((h) => String(h ?? "")) : [...FIXED_LEAD_COLUMNS];
  const before = header.length;
  // Match names loosely ("ZIP " = "zip"), so a column someone retyped,
  // re-cased or moved (or hid) still gets its value; only a truly new field
  // adds a column, on the far right.
  const known = new Set(header.map(headerKey));
  for (const k of fieldKeys) if (!known.has(headerKey(k))) { header.push(k); known.add(headerKey(k)); }
  // A fixed column someone renamed or removed ("Timestamp" → "Claimed at")
  // comes back on the right rather than its value being dropped. An empty
  // one (Variant, usually) isn't forced back.
  FIXED_LEAD_COLUMNS.forEach((c, i) => {
    if (fixed[i] && !known.has(headerKey(c))) { header.push(c); known.add(headerKey(c)); }
  });
  const byName: Record<string, string> = {};
  FIXED_LEAD_COLUMNS.forEach((c, i) => { byName[headerKey(c)] = fixed[i]; });
  for (const k of fieldKeys) byName[headerKey(k)] = String(fields[k] ?? "");
  const row = header.map((h) => byName[headerKey(h)] ?? "");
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

/**
 * Row 1 is this tab's lead header: it looks like column names AND names at
 * least one column LP Studio writes (a fixed column or one of this lead's
 * fields). A title or note someone put above the header ("Holiday gift
 * claims") looks like names but matches none, and must not be taken as the
 * header: Timestamp, Page and Slug would be dropped from every new row.
 */
export function isLeadHeaderRow(row: unknown[] | null | undefined, fields: Record<string, unknown>): boolean {
  if (!looksLikeHeaderRow(row)) return false;
  const ours = new Set([...FIXED_LEAD_COLUMNS, ...Object.keys(fields).filter((k) => !k.startsWith("_"))].map(headerKey));
  return (row ?? []).some((c) => { const k = headerKey(String(c ?? "")); return !!k && ours.has(k); });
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
 *  - "insert": row 1 holds data (the header row was deleted) or a title
 *    someone put above the header: insert a new row 1 above it and write the
 *    header there.
 * A blank or missing header is rebuilt from the remembered one when there is
 * one, so old rows line up again; columns this lead adds go on the end.
 */
export function planLeadRow(
  row1: string[] | null | undefined,
  remembered: string[] | null,
  fixed: [string, string, string, string],
  fields: Record<string, unknown>,
): { header: string[]; row: string[]; action: "keep" | "write" | "insert" } {
  if (isLeadHeaderRow(row1, fields)) {
    const { header, row, headerChanged } = alignLeadRow(row1 as string[], fixed, fields);
    return { header, row, action: headerChanged ? "write" : "keep" };
  }
  const blank = !(row1 ?? []).some((c) => String(c ?? "").trim());
  const { header, row } = alignLeadRow(remembered, fixed, fields);
  return { header, row, action: blank ? "write" : "insert" };
}
