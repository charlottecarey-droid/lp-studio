/**
 * Gift requests from a Google Sheet: reps mark people on the "send on my
 * behalf" sheet, and this makes each one a gift page and writes the link back
 * on their row. Runs on a timer (giftRequestsPoller) and from "Check now".
 *
 * - The sheet is read and written with the workspace's Google Sheets service
 *   account, so it must be shared with that account as an editor.
 * - Each tier's gifts and look are saved from the gifting wizard ("presets"),
 *   so a page made here is the page the wizard would make.
 * - One page per email, ever: an email that already has a gift page gets that
 *   page's link instead of a new page. That also makes a run safe to repeat
 *   when writing back failed.
 * - Nothing is emailed from here.
 */
import { and, eq, sql } from "drizzle-orm";
import { db, pool, lpPagesTable, lpIntegrationsTable, salesContactsTable } from "@workspace/db";
import { logger } from "./logger";
import { getIntegration, upsertIntegration } from "./lpIntegrationsStore";
import { readTabValues, writeCells, type SheetsConfig } from "./google-sheets";
import { listGiftPages, GIFT_SOURCE_SLUGS } from "./giftPagesSheet";
import { loadRepDirectory, sanitizeGiftProps } from "./sales/rep-directory";
import { generatePagesFromTemplate } from "./bulkGeneratePages";
import { isUniqueViolation } from "./dbErrors";
import { parseRequestsTab, planRequests, writesFor, REQUEST_TIERS, type CellNote, type CreateRequest, type RequestAudience, type RequestTier, type RequestsTab } from "./giftRequestRows";

export const GIFT_REQUESTS_PROVIDER = "gift_requests";
/**
 * The tabs read, by name; a tab the sheet doesn't have is skipped. The first
 * two are the sheet's current names (and the ones shown to people); the last
 * two are what those tabs were called before, so an older copy still works.
 */
export const DEFAULT_REQUEST_TABS = ["Pick existing contacts", "Add new recipients", "Pick recipients", "Gift requests"];
/** The tab names to show people. */
export const SHOWN_REQUEST_TABS = DEFAULT_REQUEST_TABS.slice(0, 2);
const MAX_NOTE = 600;
const ADVISORY_LOCK_CLASSID = 20261212;

export interface GiftRequestPreset {
  templateId: number;
  customer: Record<string, unknown>;
  prospect: Record<string, unknown>;
  gifts: string[];
  savedBy: string | null;
  savedAt: string;
}

export interface GiftRequestsRun {
  at: string;
  created: number;
  /** Rows given the link of a page they already had. */
  linked: number;
  /** Rows marked with something to fix. */
  flagged: number;
  /** Requested rows left for a later run (over the per-run or daily limit). */
  waiting: number;
  problems: string[];
}

export interface GiftRequestsConfig {
  sheetId: string;
  tabs: string[];
  defaultTier: RequestTier;
  perRun: number;
  perDay: number;
  /** Site address links are built on, saved whenever someone opens the setup. */
  origin: string;
  presets: Partial<Record<RequestTier, GiftRequestPreset>>;
  lastRun: GiftRequestsRun | null;
}

const num = (v: unknown, fallback: number, max: number): number => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : fallback;
};

export function readGiftRequestsConfig(raw: unknown): GiftRequestsConfig {
  const c = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const presets: GiftRequestsConfig["presets"] = {};
  const rawPresets = c.presets && typeof c.presets === "object" ? (c.presets as Record<string, unknown>) : {};
  for (const tier of REQUEST_TIERS) {
    const p = rawPresets[tier] as Partial<GiftRequestPreset> | undefined;
    const customer = sanitizeGiftProps(p?.customer);
    const prospect = sanitizeGiftProps(p?.prospect);
    if (!p || !customer || !prospect || !Number.isInteger(Number(p.templateId))) continue;
    presets[tier] = {
      templateId: Number(p.templateId), customer, prospect,
      gifts: Array.isArray(p.gifts) ? p.gifts.map(String).slice(0, 20) : [],
      savedBy: typeof p.savedBy === "string" ? p.savedBy : null,
      savedAt: typeof p.savedAt === "string" ? p.savedAt : "",
    };
  }
  return {
    sheetId: typeof c.sheetId === "string" ? c.sheetId.trim() : "",
    // Not a setting (yet): always the built-in names, whatever an earlier save stored.
    tabs: DEFAULT_REQUEST_TABS,
    defaultTier: REQUEST_TIERS.includes(c.defaultTier as RequestTier) ? (c.defaultTier as RequestTier) : "mid",
    perRun: num(c.perRun, 25, 100),
    perDay: num(c.perDay, 100, 1000),
    origin: typeof c.origin === "string" ? c.origin.replace(/\/+$/, "") : "",
    presets,
    lastRun: c.lastRun && typeof c.lastRun === "object" ? (c.lastRun as GiftRequestsRun) : null,
  };
}

/** "https://docs.google.com/spreadsheets/d/<id>/edit…" or a bare id → the id; "" when it's neither. */
export function sheetIdFrom(input: string): string {
  const s = input.trim();
  const m = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/);
  if (m) return m[1];
  return /^[a-zA-Z0-9_-]{20,}$/.test(s) ? s : "";
}

export async function loadGiftRequests(tenantId: number): Promise<{ config: GiftRequestsConfig; enabled: boolean }> {
  const row = await getIntegration(GIFT_REQUESTS_PROVIDER, tenantId);
  return { config: readGiftRequestsConfig(row?.config), enabled: row?.enabled === true };
}

/** Change some settings, keeping the rest (presets and the last run included). */
export async function saveGiftRequests(tenantId: number, patch: Partial<GiftRequestsConfig>, enabled?: boolean): Promise<{ config: GiftRequestsConfig; enabled: boolean }> {
  const now = await loadGiftRequests(tenantId);
  const config = { ...now.config, ...patch };
  const on = enabled ?? now.enabled;
  await upsertIntegration(GIFT_REQUESTS_PROVIDER, config, on, tenantId);
  return { config, enabled: on };
}

/** The Google account the sheet must be shared with, or null when Google Sheets isn't connected. */
export async function sheetsAccount(tenantId: number): Promise<{ email: string; base: SheetsConfig } | null> {
  const row = await getIntegration("google_sheets", tenantId);
  const base = row?.config as SheetsConfig | undefined;
  if (!row?.enabled || !base?.serviceAccountEmail || !base.privateKey) return null;
  return { email: base.serviceAccountEmail, base };
}

/** A Google error as something a person can act on. */
function sheetError(err: unknown, account: string, tab = ""): string {
  const e = err as { code?: number; status?: number; message?: string };
  const code = Number(e?.code ?? e?.status);
  const msg = String(e?.message ?? err);
  if (code === 403 || /permission|protected/i.test(msg)) return `LP Studio can't edit the sheet${tab ? ` ("${tab}" tab)` : ""}. Share it with ${account} as an Editor, and make sure that tab isn't protected.`;
  if (code === 404) return `LP Studio can't find the sheet. Check the link, and share it with ${account} as an Editor.`;
  return `Google Sheets error${tab ? ` on the "${tab}" tab` : ""}: ${msg.slice(0, 200)}`;
}

const isMissingTab = (err: unknown): boolean => /unable to parse range/i.test(String((err as Error)?.message ?? err));

async function sheetPagesInLastDay(tenantId: number): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(lpPagesTable)
    .where(and(eq(lpPagesTable.tenantId, tenantId), sql`${lpPagesTable.pageVariables}->>'request_source' = 'sheet'`, sql`${lpPagesTable.createdAt} > now() - interval '24 hours'`));
  return r?.n ?? 0;
}

/** Put the sheet's Salesforce contact id on a contact that has none. Never overwrites, never throws. */
async function fillContactSalesforceId(tenantId: number, contactId: number, salesforceId: string): Promise<void> {
  try {
    await db.update(salesContactsTable).set({ salesforceId })
      .where(and(eq(salesContactsTable.tenantId, tenantId), eq(salesContactsTable.id, contactId), sql`${salesContactsTable.salesforceId} is null`));
  } catch (err) {
    // Another contact already carries that id: leave both as they are.
    if (!isUniqueViolation(err)) logger.warn({ err, tenantId, contactId }, "gift requests: couldn't set the contact's Salesforce id");
  }
}

/** Create the pages for one tab's requests. Returns each new page's link by email, and a note for each that failed. */
async function createPages(tenantId: number, cfg: GiftRequestsConfig, requests: CreateRequest[]): Promise<{ links: Map<string, string>; failed: CellNote[] }> {
  const links = new Map<string, string>();
  const failed: CellNote[] = [];
  const groups = new Map<string, CreateRequest[]>();
  for (const r of requests) {
    const k = `${r.tier}|${r.audience}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  for (const [key, group] of groups) {
    const [tier, audience] = key.split("|") as [RequestTier, RequestAudience];
    const preset = cfg.presets[tier];
    const fail = (why: string) => { for (const r of group) failed.push({ fingerprint: r.fingerprint, status: why }); };
    if (!preset) { fail("Waiting: no gift setup is saved for this tier yet"); continue; }
    // Only ever one of this workspace's three gift source pages.
    const [template] = await db.select().from(lpPagesTable)
      .where(and(eq(lpPagesTable.tenantId, tenantId), eq(lpPagesTable.id, preset.templateId), eq(lpPagesTable.slug, GIFT_SOURCE_SLUGS[tier])));
    if (!template) { fail("Waiting: the gift setup for this tier needs saving again in LP Studio"); continue; }
    const result = await generatePagesFromTemplate({
      tenantId, template, status: "published", hotlinks: true, origin: cfg.origin,
      rows: group.map((r) => ({ slug: "", variables: r.variables })),
      gifts: preset[audience],
      createdByName: null, createdByEmail: "gift-requests-sheet",
      requestHost: cfg.origin.replace(/^https?:\/\//, "") || null,
    });
    for (const c of result.created) {
      const r = group[c.index];
      if (!c.url) { failed.push({ fingerprint: r.fingerprint, status: "Not created: LP Studio couldn't make the link. It will try again." }); continue; }
      links.set(r.email, c.url);
      if (r.sfContactId && c.contactId) await fillContactSalesforceId(tenantId, c.contactId, r.sfContactId);
    }
    for (const e of result.errors) failed.push({ fingerprint: group[e.index].fingerprint, status: "Not created: LP Studio couldn't make the page. It will try again." });
  }
  return { links, failed };
}

async function runLocked(tenantId: number): Promise<GiftRequestsRun> {
  const run: GiftRequestsRun = { at: new Date().toISOString(), created: 0, linked: 0, flagged: 0, waiting: 0, problems: [] };
  const { config: cfg } = await loadGiftRequests(tenantId);
  const account = await sheetsAccount(tenantId);
  if (!cfg.sheetId) run.problems.push("No sheet is linked yet.");
  if (!account) run.problems.push("Google Sheets isn't connected for this workspace (Settings → Integrations).");
  if (!cfg.origin) run.problems.push("Open the gifting wizard once so LP Studio knows which site address to build links on.");
  if (run.problems.length || !account) return run;
  const sheet: SheetsConfig = { ...account.base, sheetId: cfg.sheetId };

  const pages = await listGiftPages(tenantId, cfg.origin);
  const existing = new Map<string, string>();
  // Newest first: an email's most recent page wins.
  for (const p of pages) if (p.recipientEmail && !existing.has(p.recipientEmail)) existing.set(p.recipientEmail, p.url ?? "");
  const reps = await loadRepDirectory(tenantId);
  const tiersReady = new Set(REQUEST_TIERS.filter((t) => cfg.presets[t]));
  let budget = Math.max(0, Math.min(cfg.perRun, cfg.perDay - (await sheetPagesInLastDay(tenantId))));
  const today = new Date().toISOString().slice(0, 10);

  let tabsRead = 0;
  for (const tabName of cfg.tabs) {
    let tab: RequestsTab | string;
    try {
      tab = parseRequestsTab(await readTabValues(sheet, tabName));
    } catch (err) {
      if (isMissingTab(err)) continue;
      run.problems.push(sheetError(err, account.email, tabName));
      continue;
    }
    tabsRead++;
    if (typeof tab === "string") { run.problems.push(`"${tabName}" tab: ${tab}.`); continue; }
    const plan = planRequests(tab.rows, { existing, isRep: (e) => reps.has(e), tiersReady, defaultTier: cfg.defaultTier, limit: budget, maxNote: MAX_NOTE });
    run.waiting += plan.waiting;
    if (!plan.create.length && !plan.notes.length) continue;
    try {
      // The column names first: if LP Studio can't write here, find out before making any page.
      await writeCells(sheet, tabName, tab.addHeaders.names.map((value, i) => ({ row: 1, col: tab.addHeaders.startCol + i, value })));
    } catch (err) {
      run.problems.push(sheetError(err, account.email, tabName));
      continue;
    }
    const { links, failed } = await createPages(tenantId, cfg, plan.create);
    budget -= links.size;
    run.created += links.size;
    for (const [email, url] of links) existing.set(email, url);
    const notes = [...plan.notes, ...failed];
    try {
      // Read the tab again: rows may have moved while the pages were being made.
      const now = parseRequestsTab(await readTabValues(sheet, tabName));
      if (typeof now === "string") throw new Error(now);
      const writes = writesFor(now, links, notes, today);
      await writeCells(sheet, tabName, writes);
      run.linked += notes.filter((n) => n.link).length;
      run.flagged += notes.filter((n) => !n.link).length;
    } catch (err) {
      // The pages exist; the next run finds them by email and writes their links.
      run.problems.push(`${sheetError(err, account.email, tabName)}${links.size ? ` ${links.size} page${links.size === 1 ? " was" : "s were"} made; the links will be written on the next check.` : ""}`);
    }
  }
  if (!tabsRead && !run.problems.length) run.problems.push(`The sheet has no ${SHOWN_REQUEST_TABS.map((t) => `"${t}"`).join(" or ")} tab.`);
  return run;
}

/**
 * Check the sheet once. One check per workspace at a time, across app
 * instances (a second caller gets null straight away), so two can never both
 * make a page for the same row.
 */
export async function runGiftRequests(tenantId: number): Promise<GiftRequestsRun | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const lock = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_xact_lock($1, $2) AS locked", [ADVISORY_LOCK_CLASSID, tenantId]);
    if (!lock.rows[0]?.locked) { await client.query("ROLLBACK"); return null; }
    let run: GiftRequestsRun;
    try {
      run = await runLocked(tenantId).catch((err) => {
        logger.error({ err, tenantId }, "gift requests run failed");
        return { at: new Date().toISOString(), created: 0, linked: 0, flagged: 0, waiting: 0, problems: ["LP Studio hit an error checking the sheet. It will try again."] };
      });
      await saveGiftRequests(tenantId, { lastRun: run }).catch((err) => logger.warn({ err, tenantId }, "gift requests: couldn't save the last run"));
    } finally {
      await client.query("COMMIT").catch(() => {});
    }
    return run;
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch { /* ignore */ }
    throw err;
  } finally {
    client.release();
  }
}

/** Workspaces with the sheet check switched on. */
export async function tenantsWithGiftRequests(): Promise<number[]> {
  const rows = await db.select({ tenantId: lpIntegrationsTable.tenantId }).from(lpIntegrationsTable)
    .where(and(eq(lpIntegrationsTable.provider, GIFT_REQUESTS_PROVIDER), eq(lpIntegrationsTable.enabled, true)));
  return rows.map((r) => r.tenantId).filter((id): id is number => typeof id === "number");
}
