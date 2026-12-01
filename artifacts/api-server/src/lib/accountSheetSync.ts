/**
 * Account data from a Google Sheet.
 *
 * The sheet is the source of truth for each account's Salesforce id and owner.
 * Rows are matched to existing accounts first by Salesforce id (15 or 18
 * characters — the first 15 identify the record), then by cleaned account name
 * when exactly one account has that name. Matched accounts get the sheet's id
 * and owner. Accounts are never created or deleted here; rows with no match
 * are reported back.
 *
 * Reads through the workspace's Google Sheets connection (see
 * partnerRoomSheets), so the sheet must be shared with that account.
 */
import { and, eq } from "drizzle-orm";
import { db, salesAccountsTable } from "@workspace/db";
import { accountKey, cleanAccountName } from "./partnerRoomNames";
import { roomSheetsRequest, sheetProblem } from "./partnerRoomSheets";

export const ACCOUNT_SHEET_ID = "1qfsffljrUygjDzpLIAc9dq-p5V13kmprj_fpq-RQJkA";

const ID_HEADERS = ["account id", "account id (18)", "18 digit id", "account 18 digit id", "account: account id", "salesforce id", "sfdc id", "sfdc account id", "sfdc_id", "sfdc", "id"];
const OWNER_HEADERS = ["account owner", "owner", "account owner name", "account: owner", "owner name", "sfdc owner"];
const NAME_HEADERS = ["account name", "account", "name", "company", "company name"];
const SFDC_ID_RE = /^[a-zA-Z0-9]{15}([a-zA-Z0-9]{3})?$/;

export interface SheetAccountRow {
  row: number; // 1-based sheet row
  name: string;
  sfdcId: string | null;
  owner: string | null;
}

export interface ExistingAccount {
  id: number;
  name: string;
  displayName: string | null;
  salesforceId: string | null;
  owner: string | null;
}

export interface AccountChange {
  accountId: number;
  name: string;
  salesforceId?: { from: string | null; to: string };
  owner?: { from: string | null; to: string };
}

export interface AccountSyncPlan {
  changes: AccountChange[];
  unchanged: number;
  unmatched: Array<{ row: number; name: string; sfdcId: string | null; reason: string }>;
  conflicts: Array<{ row: number; name: string; reason: string }>;
}

export function parseAccountSheet(values: unknown): { rows: SheetAccountRow[]; columns: { name: boolean; sfdcId: boolean; owner: boolean } } | null {
  if (!Array.isArray(values) || !Array.isArray(values[0])) return null;
  const head = (values[0] as unknown[]).map((h) => String(h ?? "").trim().toLowerCase());
  const find = (names: string[]) => head.findIndex((h) => names.includes(h));
  const nameAt = find(NAME_HEADERS);
  const idAt = find(ID_HEADERS);
  const ownerAt = find(OWNER_HEADERS);
  const columns = { name: nameAt >= 0, sfdcId: idAt >= 0, owner: ownerAt >= 0 };
  if (nameAt < 0 && idAt < 0) return null;
  const cell = (row: unknown[], at: number): string | null => {
    if (at < 0) return null;
    const v = row[at];
    const s = typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "";
    return s || null;
  };
  const rows: SheetAccountRow[] = [];
  (values as unknown[]).slice(1, 20001).forEach((row, i) => {
    if (!Array.isArray(row)) return;
    const id = cell(row, idAt);
    const name = cell(row, nameAt) ?? "";
    if (!id && !name) return;
    rows.push({ row: i + 2, name, sfdcId: id && SFDC_ID_RE.test(id) ? id : null, owner: cell(row, ownerAt)?.slice(0, 120) ?? null });
  });
  return { rows, columns };
}

const id15 = (id: string) => id.slice(0, 15);

export function planAccountSync(rows: SheetAccountRow[], accounts: ExistingAccount[]): AccountSyncPlan {
  const byId = new Map<string, ExistingAccount>();
  const byName = new Map<string, ExistingAccount[]>();
  for (const a of accounts) {
    if (a.salesforceId) byId.set(id15(a.salesforceId), a);
    for (const n of new Set([a.name, a.displayName].filter((x): x is string => !!x))) {
      const k = accountKey(cleanAccountName(n));
      if (!k) continue;
      const list = byName.get(k) ?? [];
      if (!list.includes(a)) list.push(a);
      byName.set(k, list);
    }
  }

  const plan: AccountSyncPlan = { changes: [], unchanged: 0, unmatched: [], conflicts: [] };
  const claimed = new Map<number, number>(); // account id → sheet row that claimed it
  const idOwner = new Map<string, number>(); // sheet id15 → account id it was assigned to

  for (const r of rows) {
    let acct: ExistingAccount | undefined;
    if (r.sfdcId) acct = byId.get(id15(r.sfdcId));
    if (!acct && r.name) {
      const matches = byName.get(accountKey(cleanAccountName(r.name))) ?? [];
      if (matches.length > 1) {
        plan.conflicts.push({ row: r.row, name: r.name, reason: `${matches.length} accounts share this name; add the Salesforce id to the sheet or merge the duplicates.` });
        continue;
      }
      acct = matches[0];
    }
    if (!acct) {
      plan.unmatched.push({ row: r.row, name: r.name, sfdcId: r.sfdcId, reason: "No account in LP Studio with this Salesforce id or name." });
      continue;
    }
    if (claimed.has(acct.id)) {
      plan.conflicts.push({ row: r.row, name: r.name, reason: `Same account as sheet row ${claimed.get(acct.id)}.` });
      continue;
    }

    const change: AccountChange = { accountId: acct.id, name: acct.displayName || acct.name };
    if (r.sfdcId && (!acct.salesforceId || id15(acct.salesforceId) !== id15(r.sfdcId) || acct.salesforceId !== r.sfdcId)) {
      const holder = byId.get(id15(r.sfdcId));
      const taken = idOwner.get(id15(r.sfdcId));
      if ((holder && holder.id !== acct.id) || (taken !== undefined && taken !== acct.id)) {
        plan.conflicts.push({ row: r.row, name: r.name, reason: "This Salesforce id already belongs to a different account in LP Studio." });
        continue;
      }
      // Same record in 15- vs 18-character form: keep the longer, correct one.
      change.salesforceId = { from: acct.salesforceId, to: r.sfdcId };
    }
    if (r.sfdcId) idOwner.set(id15(r.sfdcId), acct.id);
    if (r.owner && r.owner !== acct.owner) change.owner = { from: acct.owner, to: r.owner };

    claimed.set(acct.id, r.row);
    if (change.salesforceId || change.owner) plan.changes.push(change);
    else plan.unchanged++;
  }
  return plan;
}

export interface AccountSyncResult {
  ok: boolean;
  error?: string;
  dryRun: boolean;
  tab?: string;
  columns?: { name: boolean; sfdcId: boolean; owner: boolean };
  sheetRows?: number;
  plan?: AccountSyncPlan;
  applied?: number;
}

export async function syncAccountsFromSheet(tenantId: number, opts: { sheetId?: string; tab?: string; dryRun: boolean }): Promise<AccountSyncResult> {
  const sheetId = opts.sheetId ?? ACCOUNT_SHEET_ID;
  let tab = opts.tab;
  if (!tab) {
    const meta = await roomSheetsRequest(tenantId, `/v4/spreadsheets/${sheetId}?fields=sheets.properties.title`);
    if (!meta.ok) return { ok: false, dryRun: opts.dryRun, error: sheetProblem(meta.status, meta.sharedWith) };
    const first = ((await meta.json()) as { sheets?: Array<{ properties?: { title?: string } }> }).sheets?.[0]?.properties?.title;
    if (!first) return { ok: false, dryRun: opts.dryRun, error: "The workbook has no tabs." };
    tab = first;
  }
  const res = await roomSheetsRequest(tenantId, `/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(`'${tab.replace(/'/g, "''")}'`)}?valueRenderOption=FORMATTED_VALUE`);
  if (!res.ok) return { ok: false, dryRun: opts.dryRun, tab, error: sheetProblem(res.status, res.sharedWith, tab) };
  const parsed = parseAccountSheet(((await res.json()) as { values?: unknown }).values);
  if (!parsed) return { ok: false, dryRun: opts.dryRun, tab, error: `Tab “${tab}” needs a header row with an Account Name and/or Account ID column.` };
  if (!parsed.columns.sfdcId && !parsed.columns.owner) return { ok: false, dryRun: opts.dryRun, tab, columns: parsed.columns, error: "No Account ID or Account Owner column found on the tab." };

  const accounts = await db
    .select({ id: salesAccountsTable.id, name: salesAccountsTable.name, displayName: salesAccountsTable.displayName, salesforceId: salesAccountsTable.salesforceId, owner: salesAccountsTable.owner })
    .from(salesAccountsTable)
    .where(eq(salesAccountsTable.tenantId, tenantId));
  const plan = planAccountSync(parsed.rows, accounts);

  let applied = 0;
  if (!opts.dryRun) {
    for (const c of plan.changes) {
      const set: { salesforceId?: string; owner?: string } = {};
      if (c.salesforceId) set.salesforceId = c.salesforceId.to;
      if (c.owner) set.owner = c.owner.to;
      await db.update(salesAccountsTable).set(set).where(and(eq(salesAccountsTable.id, c.accountId), eq(salesAccountsTable.tenantId, tenantId)));
      applied++;
    }
  }
  return { ok: true, dryRun: opts.dryRun, tab, columns: parsed.columns, sheetRows: parsed.rows.length, plan, applied };
}
