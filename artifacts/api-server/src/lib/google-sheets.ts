import { google } from "googleapis";
import { HEADER_MEMORY_KEY, headerKey, looksLikeHeaderRow, parseRememberedHeader, planLeadRow } from "./sheet-rows";

export interface SheetsConfig {
  sheetId: string;
  serviceAccountEmail: string;
  privateKey: string;
  tabName?: string;
}

export interface LeadRow {
  submittedAt: string;
  pageTitle: string;
  pageSlug: string;
  variantName?: string;
  fields: Record<string, unknown>;
}

function makeAuth(config: SheetsConfig) {
  const key = config.privateKey.replace(/\\n/g, "\n");
  return new google.auth.JWT({
    email: config.serviceAccountEmail,
    key,
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
}

export async function testSheetsConnection(config: SheetsConfig): Promise<{ ok: boolean; title?: string; error?: string }> {
  try {
    const auth = makeAuth(config);
    const sheets = google.sheets({ version: "v4", auth });
    const meta = await sheets.spreadsheets.get({ spreadsheetId: config.sheetId });
    return { ok: true, title: meta.data.properties?.title ?? "Untitled" };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: msg };
  }
}

export interface PersonalizedLinkRow {
  fullName: string;
  email: string;
  company: string;
  title: string;
  link: string;
}

/**
 * Append personalized-link rows to a tab in the connected Google Sheet.
 * Creates the tab + header row on first use, then appends one row per contact.
 * Used by the no-email "Generate personalized links only" export flow.
 */
export async function appendPersonalizedLinkRows(
  config: SheetsConfig,
  args: { pageTitle: string; rows: PersonalizedLinkRow[] },
): Promise<{ appended: number }> {
  if (args.rows.length === 0) return { appended: 0 };
  const auth = makeAuth(config);
  const sheets = google.sheets({ version: "v4", auth });
  const tabName = config.tabName || "Personalized Links";
  const spreadsheetId = config.sheetId;

  const spreadsheet = await sheets.spreadsheets.get({ spreadsheetId });
  const existingSheets = spreadsheet.data.sheets ?? [];
  const tabExists = existingSheets.some(s => s.properties?.title === tabName);

  if (!tabExists) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [{ addSheet: { properties: { title: tabName } } }],
      },
    });
  }

  const range = `'${tabName}'!A1`;
  const existing = await sheets.spreadsheets.values.get({ spreadsheetId, range });
  const existingRows = existing.data.values ?? [];

  if (existingRows.length === 0) {
    const headers = ["Generated", "Page", "Name", "Email", "Company", "Title", "Personalized Link"];
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range,
      valueInputOption: "RAW",
      requestBody: { values: [headers] },
    });
  }

  const generatedAt = new Date().toISOString();
  const values = args.rows.map(r => [
    generatedAt,
    args.pageTitle,
    r.fullName,
    r.email,
    r.company,
    r.title,
    r.link,
  ]);

  const tab = await findTab(sheets, spreadsheetId, tabName);
  if (tab?.sheetId == null) throw new Error(`Tab "${tabName}" not found`);
  await appendBelowLastRow(sheets, spreadsheetId, tab.sheetId, values, "text");

  return { appended: values.length };
}

export async function appendLeadRow(config: SheetsConfig, lead: LeadRow): Promise<void> {
  await appendLeadRows(config, [lead]);
}

/**
 * Append lead rows (in order) under the tab's header, matching columns by
 * name. Creates the tab if needed, adds columns for new fields, and puts the
 * header row back if it was deleted (from the header remembered on the tab).
 */
export async function appendLeadRows(config: SheetsConfig, leads: LeadRow[]): Promise<void> {
  if (!leads.length) return;
  const auth = makeAuth(config);
  const sheets = google.sheets({ version: "v4", auth });
  const tabName = config.tabName || "Leads";
  const spreadsheetId = config.sheetId;

  let tab = await findTab(sheets, spreadsheetId, tabName);
  if (!tab) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [{ addSheet: { properties: { title: tabName } } }],
      },
    });
    tab = await findTab(sheets, spreadsheetId, tabName);
  }

  // The whole header row (a bare A1 would return only the first cell).
  const existing = await sheets.spreadsheets.values.get({ spreadsheetId, range: `'${tabName}'!1:1` });
  const row1 = ((existing.data.values ?? [])[0] ?? null) as string[] | null;

  // Plan the header once, growing it as later leads bring new fields.
  const fixedOf = (l: LeadRow): [string, string, string, string] => [l.submittedAt, l.pageTitle, l.pageSlug, l.variantName ?? ""];
  const first = planLeadRow(row1, parseRememberedHeader(tab?.memory?.value), fixedOf(leads[0]), leads[0].fields);
  let header = first.header;
  let changed = first.action !== "keep";
  const rows = [first.row];
  for (const l of leads.slice(1)) {
    const next = planLeadRow(header, null, fixedOf(l), l.fields);
    if (next.action !== "keep") changed = true;
    header = next.header;
    rows.push(next.row);
  }

  if (first.action === "insert" && tab?.sheetId != null) {
    // Row 1 holds data: the header row was deleted. Put a new one back above it.
    console.warn(`google-sheets: "${tabName}" had no header row; restoring it`);
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: { requests: [{ insertDimension: { range: { sheetId: tab.sheetId, dimension: "ROWS", startIndex: 0, endIndex: 1 }, inheritFromBefore: false } }] },
    });
  }
  if (changed) {
    // A header that's there is never rewritten: someone may have renamed,
    // hidden or tidied its cells. Only the names of new columns go in, to the
    // right of the last one. A blank or restored row 1 gets the whole header.
    const keepFrom = first.action === "keep" || first.action === "write" && looksLikeHeaderRow(row1) ? (row1 ?? []).length : 0;
    const added = header.slice(keepFrom);
    if (added.length) {
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: `'${tabName}'!${columnLetter(keepFrom)}1`,
        valueInputOption: "RAW",
        requestBody: { values: [added] },
      });
    }
  }
  if (tab?.sheetId != null) await rememberHeader(sheets, spreadsheetId, tab, header);

  if (tab?.sheetId == null) throw new Error(`Tab "${tabName}" not found`);
  await appendBelowLastRow(sheets, spreadsheetId, tab.sheetId, rows, "text");
}

type SheetsClient = ReturnType<typeof google.sheets>;

/**
 * `row` (laid out as `ours`) placed under the tab's own header `theirs`, by
 * column name. Names the tab lacks go on the right (`added`).
 */
export function placeByHeader(theirs: string[], ours: string[], row: Array<string | number>): { row: Array<string | number>; added: string[] } {
  const value = new Map<string, string | number>();
  ours.forEach((h, i) => value.set(headerKey(h), row[i] ?? ""));
  const keys = theirs.map((h) => headerKey(String(h ?? "")));
  const added = ours.filter((h) => !keys.includes(headerKey(h)));
  const out = [...keys, ...added.map(headerKey)].map((k) => (k ? value.get(k) ?? "" : ""));
  return { row: out, added };
}

/** 0 → "A", 25 → "Z", 26 → "AA". */
export function columnLetter(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) { const r = (n - 1) % 26; out = String.fromCharCode(65 + r) + out; n = Math.floor((n - 1) / 26); }
  return out;
}

/** Sheets cells for one row: text as plain strings (never parsed as formulas); with "typed", numbers stay numbers. */
export function toCells(row: Array<string | number | null | undefined>, mode: "text" | "typed"): Array<{ userEnteredValue?: { stringValue?: string; numberValue?: number } }> {
  return row.map((v) => {
    if (v == null || v === "") return {};
    if (mode === "typed" && typeof v === "number" && Number.isFinite(v)) return { userEnteredValue: { numberValue: v } };
    return { userEnteredValue: { stringValue: String(v) } };
  });
}

/**
 * Add rows below the last row that has data on the tab. Deliberately NOT
 * values.append: that guesses a "table" from the range and, by default,
 * overwrites what's there, which is how claims ended up written over the
 * header row. appendCells always goes after the tab's last row with data.
 */
async function appendBelowLastRow(sheets: SheetsClient, spreadsheetId: string, sheetId: number, rows: Array<Array<string | number | null | undefined>>, mode: "text" | "typed"): Promise<void> {
  if (!rows.length) return;
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: { requests: [{ appendCells: { sheetId, rows: rows.map((r) => ({ values: toCells(r, mode) })), fields: "userEnteredValue" } }] },
  });
}
interface TabInfo { sheetId: number | null; memory: { id: number; value: string } | null }

/** A tab's numeric id and the header LP Studio remembered for it, or null when the tab doesn't exist. */
async function findTab(sheets: SheetsClient, spreadsheetId: string, tabName: string): Promise<TabInfo | null> {
  const res = await sheets.spreadsheets.get({ spreadsheetId, fields: "sheets(properties(sheetId,title),developerMetadata(metadataId,metadataKey,metadataValue))" });
  const sheet = (res.data.sheets ?? []).find((s) => s.properties?.title === tabName);
  if (!sheet) return null;
  const m = (sheet.developerMetadata ?? []).find((d) => d.metadataKey === HEADER_MEMORY_KEY);
  return { sheetId: sheet.properties?.sheetId ?? null, memory: m?.metadataId != null ? { id: m.metadataId, value: m.metadataValue ?? "" } : null };
}

/** Save the tab's header on the tab itself (survives the row being deleted). Best effort: never stops the row being written. */
async function rememberHeader(sheets: SheetsClient, spreadsheetId: string, tab: TabInfo, header: string[]): Promise<void> {
  const value = JSON.stringify(header);
  if (tab.memory?.value === value || value.length > 20000) return;
  try {
    const request = tab.memory
      ? { updateDeveloperMetadata: { dataFilters: [{ developerMetadataLookup: { metadataId: tab.memory.id } }], developerMetadata: { metadataValue: value }, fields: "metadataValue" } }
      : { createDeveloperMetadata: { developerMetadata: { metadataKey: HEADER_MEMORY_KEY, metadataValue: value, location: { sheetId: tab.sheetId ?? undefined }, visibility: "DOCUMENT" } } };
    await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: [request] } });
  } catch (err) {
    console.error("google-sheets: couldn't remember the header row:", err);
  }
}

/**
 * Append one row to a named tab, creating the tab with `header` as row 1 when
 * it doesn't exist yet. USER_ENTERED so numbers land as numbers (the gifting
 * sheet's SUMIFS read them).
 */
export async function appendRowToTab(config: SheetsConfig, tabName: string, header: string[], row: Array<string | number>): Promise<void> {
  const sheets = google.sheets({ version: "v4", auth: makeAuth(config) });
  const spreadsheetId = config.sheetId;
  const tab = await findTab(sheets, spreadsheetId, tabName);
  if (!tab) {
    await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: [{ addSheet: { properties: { title: tabName } } }] } });
    await sheets.spreadsheets.values.update({ spreadsheetId, range: `'${tabName}'!A1`, valueInputOption: "RAW", requestBody: { values: [header] } });
  } else {
    // Header row deleted or blanked: put it back (inserting a row when row 1 now holds data).
    const row1 = ((await sheets.spreadsheets.values.get({ spreadsheetId, range: `'${tabName}'!1:1` })).data.values ?? [])[0] ?? null;
    if (!looksLikeHeaderRow(row1)) {
      if ((row1 ?? []).some((c) => String(c ?? "").trim()) && tab.sheetId != null) {
        await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: [{ insertDimension: { range: { sheetId: tab.sheetId, dimension: "ROWS", startIndex: 0, endIndex: 1 }, inheritFromBefore: false } }] } });
      }
      await sheets.spreadsheets.values.update({ spreadsheetId, range: `'${tabName}'!A1`, valueInputOption: "RAW", requestBody: { values: [header] } });
    } else {
      // The tab has its own header (maybe reordered, renamed in case, or with
      // extra columns): lay the row out under it by name.
      const placed = placeByHeader(row1 as string[], header, row);
      if (placed.added.length) {
        await sheets.spreadsheets.values.update({ spreadsheetId, range: `'${tabName}'!${columnLetter(row1!.length)}1`, valueInputOption: "RAW", requestBody: { values: [placed.added] } });
      }
      row = placed.row;
    }
  }
  const sheetId = tab?.sheetId ?? (await findTab(sheets, spreadsheetId, tabName))?.sheetId;
  if (sheetId == null) throw new Error(`Tab "${tabName}" not found`);
  await appendBelowLastRow(sheets, spreadsheetId, sheetId, [row], "typed");
}

/** Every cell of a tab (columns A–ZZ) as strings; a missing tab throws. */
export async function readTabValues(config: SheetsConfig, tabName: string): Promise<string[][]> {
  const sheets = google.sheets({ version: "v4", auth: makeAuth(config) });
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: config.sheetId, range: `'${tabName}'!A:ZZ` });
  return (res.data.values ?? []) as string[][];
}

/**
 * Replace a whole tab with `header` + `rows` (creating it if missing). For tabs
 * this app owns outright; never use on a tab people type into.
 */
export async function replaceTabValues(config: SheetsConfig, tabName: string, header: string[], rows: string[][]): Promise<void> {
  const sheets = google.sheets({ version: "v4", auth: makeAuth(config) });
  const spreadsheetId = config.sheetId;
  const spreadsheet = await sheets.spreadsheets.get({ spreadsheetId });
  const existingTab = (spreadsheet.data.sheets ?? []).find((s) => s.properties?.title === tabName);
  if (!existingTab) {
    await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: [{ addSheet: { properties: { title: tabName, gridProperties: { frozenRowCount: 1 } } } }] } });
  }
  // Rows the tab's grid had before this write; nothing can sit below that.
  const gridRows = existingTab?.properties?.gridProperties?.rowCount ?? 0;
  // Row 1 is left alone when it already says what we'd write, so a tab whose
  // header row is protected (a common way to stop it being deleted) can still
  // be refreshed: only rows 2 and down are cleared and rewritten.
  const row1 = ((await sheets.spreadsheets.values.get({ spreadsheetId, range: `'${tabName}'!1:1` })).data.values ?? [])[0] ?? [];
  const sameHeader = row1.length === header.length && header.every((h, i) => String(row1[i] ?? "").trim() === h.trim());
  if (!sameHeader) {
    await sheets.spreadsheets.values.update({ spreadsheetId, range: `'${tabName}'!1:1`, valueInputOption: "RAW", requestBody: { values: [[...header, ...Array(Math.max(0, row1.length - header.length)).fill("")]] } });
  }
  // Write the new rows over the old ones, then clear what's left below them.
  // Never clear first: if the write after it failed (or another server read
  // the tab in between), the tab was empty and the dates typed on it were
  // gone for good. Each row is padded so stale cells to its right are blanked.
  const width = Math.max(52, header.length, ...rows.map((r) => r.length));
  if (rows.length) {
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `'${tabName}'!A2`,
      valueInputOption: "RAW",
      requestBody: { values: rows.map((r) => padRow(r, width)) },
    });
  }
  const firstStale = rows.length + 2;
  if (firstStale <= gridRows) {
    await sheets.spreadsheets.values.clear({ spreadsheetId, range: `'${tabName}'!A${firstStale}:${columnLetter(width - 1)}` });
  }
}

/** `row` with blanks added on the right up to `width` cells. */
export function padRow(row: string[], width: number): string[] {
  return row.length >= width ? row : [...row, ...Array<string>(width - row.length).fill("")];
}

/**
 * A form's backup Google Sheet (lp_forms.sheets_config.backupSheetId): same
 * service account and tab names as the main sheet, a different spreadsheet.
 * Null when none is set or it's the main sheet itself.
 */
export function backupSheetConfig(main: SheetsConfig, override: { backupSheetId?: string } | null | undefined): SheetsConfig | null {
  const id = override?.backupSheetId?.trim();
  return id && id !== main.sheetId ? { ...main, sheetId: id } : null;
}

/**
 * Run one sheet write on the main sheet and, if set, the backup sheet. Each
 * runs on its own, so one failing never stops the other; a backup failure is
 * only logged, a main-sheet failure is thrown (after the backup has run).
 */
export async function writeToSheets(main: SheetsConfig, backup: SheetsConfig | null, write: (cfg: SheetsConfig) => Promise<void>, what: string): Promise<void> {
  const [m, b] = await Promise.allSettled([write(main), backup ? write(backup) : Promise.resolve()]);
  if (b.status === "rejected") console.error(`google-sheets: ${what} failed on the backup sheet:`, b.reason);
  if (m.status === "rejected") throw m.reason;
}

/**
 * Write single cells on a tab people type into (0-based column, 1-based row).
 * Text is stored as plain text (never parsed as a formula); a number is stored
 * as a number, so the sheet's own sums still count it. Adds columns on the right when
 * a cell falls outside the tab's grid. Touches nothing but the cells named.
 */
export async function writeCells(config: SheetsConfig, tabName: string, cells: Array<{ row: number; col: number; value: string | number }>): Promise<void> {
  if (!cells.length) return;
  const sheets = google.sheets({ version: "v4", auth: makeAuth(config) });
  const spreadsheetId = config.sheetId;
  const res = await sheets.spreadsheets.get({ spreadsheetId, fields: "sheets(properties(sheetId,title,gridProperties(columnCount)))" });
  const tab = (res.data.sheets ?? []).find((s) => s.properties?.title === tabName);
  if (tab?.properties?.sheetId == null) throw new Error(`Tab "${tabName}" not found`);
  const have = tab.properties.gridProperties?.columnCount ?? 0;
  const need = Math.max(...cells.map((c) => c.col)) + 1;
  if (have && need > have) {
    await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: [{ appendDimension: { sheetId: tab.properties.sheetId, dimension: "COLUMNS", length: need - have } }] } });
  }
  const quoted = tabName.replace(/'/g, "''");
  for (let i = 0; i < cells.length; i += 500) {
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId,
      requestBody: {
        valueInputOption: "RAW",
        data: cells.slice(i, i + 500).map((c) => ({ range: `'${quoted}'!${columnLetter(c.col)}${c.row}`, values: [[c.value]] })),
      },
    });
  }
}
