import { google } from "googleapis";
import { alignLeadRow } from "./sheet-rows";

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
    await sheets.spreadsheets.values.append({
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

  await sheets.spreadsheets.values.append({
    spreadsheetId,
    range,
    valueInputOption: "RAW",
    requestBody: { values },
  });

  return { appended: values.length };
}

export async function appendLeadRow(config: SheetsConfig, lead: LeadRow): Promise<void> {
  const auth = makeAuth(config);
  const sheets = google.sheets({ version: "v4", auth });
  const tabName = config.tabName || "Leads";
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
  // The whole header row (a bare A1 would return only the first cell).
  const existing = await sheets.spreadsheets.values.get({ spreadsheetId, range: `'${tabName}'!1:1` });
  const existingRows = existing.data.values ?? [];

  const { header, row, headerChanged } = alignLeadRow(
    existingRows[0] ?? null,
    [lead.submittedAt, lead.pageTitle, lead.pageSlug, lead.variantName ?? ""],
    lead.fields,
  );
  if (headerChanged) {
    // First row ever, or a field this tab has no column for yet: (re)write row 1.
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `'${tabName}'!A1`,
      valueInputOption: "RAW",
      requestBody: { values: [header] },
    });
  }

  await sheets.spreadsheets.values.append({
    spreadsheetId,
    range,
    valueInputOption: "RAW",
    requestBody: { values: [row] },
  });
}

/**
 * Append one row to a named tab, creating the tab with `header` as row 1 when
 * it doesn't exist yet. USER_ENTERED so numbers land as numbers (the gifting
 * sheet's SUMIFS read them).
 */
export async function appendRowToTab(config: SheetsConfig, tabName: string, header: string[], row: Array<string | number>): Promise<void> {
  const sheets = google.sheets({ version: "v4", auth: makeAuth(config) });
  const spreadsheetId = config.sheetId;
  const spreadsheet = await sheets.spreadsheets.get({ spreadsheetId });
  if (!(spreadsheet.data.sheets ?? []).some((s) => s.properties?.title === tabName)) {
    await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: [{ addSheet: { properties: { title: tabName } } }] } });
    await sheets.spreadsheets.values.update({ spreadsheetId, range: `'${tabName}'!A1`, valueInputOption: "RAW", requestBody: { values: [header] } });
  }
  await sheets.spreadsheets.values.append({ spreadsheetId, range: `'${tabName}'!A1`, valueInputOption: "USER_ENTERED", requestBody: { values: [row] } });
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
  if (!(spreadsheet.data.sheets ?? []).some((s) => s.properties?.title === tabName)) {
    await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: [{ addSheet: { properties: { title: tabName, gridProperties: { frozenRowCount: 1 } } } }] } });
  }
  await sheets.spreadsheets.values.clear({ spreadsheetId, range: `'${tabName}'!A:AZ` });
  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `'${tabName}'!A1`,
    valueInputOption: "RAW",
    requestBody: { values: [header, ...rows] },
  });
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
