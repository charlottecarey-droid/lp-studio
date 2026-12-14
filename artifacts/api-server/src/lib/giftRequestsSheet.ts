/**
 * Gift requests from a Google Sheet: reps mark people on the "send on my
 * behalf" sheet, and this makes each one a gift page and writes the link back
 * on their row. Runs on a timer (giftRequestsPoller) and from "Check now".
 *
 * - The sheet is read and written with the workspace's Google Sheets service
 *   account, so it must be shared with that account as an editor.
 * - Each tier's gifts and look are saved from the gifting wizard ("presets"),
 *   so a page made here is the page the wizard would make.
 * - One page per email per campaign: an email that already has a gift page
 *   made from the current default gift pages' form gets that page's link
 *   instead of a new page. That also makes a run safe to repeat when writing
 *   back failed.
 * - Emailing is a separate switch (off until someone turns it on): a row with
 *   a gift link whose "Approved to send?" says yes gets its email, built from
 *   the sheet's "Email templates" tab (see giftRequestSend).
 */
import { and, eq, sql } from "drizzle-orm";
import { db, pool, lpPagesTable, lpIntegrationsTable, salesContactsTable } from "@workspace/db";
import { logger } from "./logger";
import { getIntegration, upsertIntegration } from "./lpIntegrationsStore";
import { readTabValues, writeCells, type SheetsConfig } from "./google-sheets";
import { addShipStatus, campaignGiftPages, GIFT_SOURCE_SLUGS } from "./giftPagesSheet";
import { isTestGiftPage } from "./giftPagesSheetRows";
import { loadRepDirectory, sanitizeGiftProps } from "./sales/rep-directory";
import { generatePagesFromTemplate } from "./bulkGeneratePages";
import { isUniqueViolation } from "./dbErrors";
import { parseTemplatesTab, type EmailTemplate } from "./giftRequestEmail";
import { checkGiftLink, sendGiftRequestEmail, sheetEmailsInLastDay } from "./giftRequestSend";
import { marketoService } from "./marketo-service";
import { sendGiftRepAlertEmail, syncLinksToMarketoStaticList } from "./notifications";
import { ALERT_KINDS, loadRepTold, markRepTold, repAlertEmail, repDigests, type RepAlertItem } from "./giftRepAlerts";
import { blockedRecipients, giftBrandName, recipientAlertEmail, recipientAlerts, sendRecipientAlert } from "./giftRecipientAlerts";
import { loadTeamClaims, loadTrackPages, markTeamClaims, markTracked, teamClaimBatch, trackingBatch, trackingExtra, withTeamDates, type TeamClaim, type TrackKind } from "./giftMarketoTracking";
import { parseNoteOptions, makeLimiter, marketoLeads, marketoOutcomes, parseRequestsTab, planRequests, planSends, sendWritesFor, writesFor, REQUEST_TIERS, type CellNote, type CreateRequest, type RequestAudience, type RequestTier, type RequestsTab } from "./giftRequestRows";

export const GIFT_REQUESTS_PROVIDER = "gift_requests";
/**
 * The tabs read, by name; a tab the sheet doesn't have is skipped. The first
 * two are the sheet's current names (and the ones shown to people); the last
 * two are what those tabs were called before, so an older copy still works.
 */
export const DEFAULT_REQUEST_TABS = ["Pick existing contacts", "Add new recipients", "Pick recipients", "Gift requests"];
/** The tab names to show people. */
export const SHOWN_REQUEST_TABS = DEFAULT_REQUEST_TABS.slice(0, 2);
export const EMAIL_TEMPLATES_TAB = "Email templates";
/**
 * How emails are spread out. Mailbox providers read a burst of near-identical
 * messages from one sender as bulk mail, so each rep sends a few per check
 * (checks are 5 minutes apart: about one email every 100 seconds at most) and
 * no two emails leave in the same moment. The gap is kept short because the
 * "Check now" button waits for the check to finish.
 */
export const SEND_PACING = { repPerCheck: 3, gapMs: [1000, 3000] as [number, number] };
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Ready-made personal notes: the note in column A, its short name in column B. Optional. */
export const NOTE_OPTIONS_TAB = "Note options";
const MAX_NOTE = 600;
const ADVISORY_LOCK_CLASSID = 20261212;
/** A second lock, held only while settings are read, merged and written back. */
const SETTINGS_LOCK_CLASSID = 20261213;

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
  /** Emails sent to approved rows. */
  sent?: number;
  /** Approved rows whose email didn't go (the row says why). */
  notSent?: number;
  /** Approved rows added to the Marketo list. */
  pushed?: number;
  /** People added to the Marketo "page made" and "claimed" tracking lists. */
  tracked?: number;
  trackedClaims?: number;
  /** People added to the Marketo "shipped" and "delivered" tracking lists. */
  trackedShipped?: number;
  trackedDelivered?: number;
  /** Emails Marketo had no record for and created during tracking (new leads in Salesforce). */
  newInMarketo?: string[];
  /** Gifts a rep was emailed about (shipped or delivered) in this check. */
  repAlerts?: number;
  /** Recipients emailed that their gift shipped or was delivered in this check. */
  recipientAlerts?: number;
  problems: string[];
}

export interface GiftRequestsConfig {
  sheetId: string;
  tabs: string[];
  defaultTier: RequestTier;
  perRun: number;
  /** Most pages (and, separately, most emails) for the whole workspace in 24 hours. */
  dayLimit: number;
  /** Most pages (and, separately, most emails) for one rep in 24 hours. */
  repDayLimit: number;
  /** What happens to rows whose "Approved to send?" says yes: nothing, an email from LP Studio, or a push to Marketo (which sends). */
  sendVia: SendVia;
  sendPerRun: number;
  /** Email the rep who sent a gift when it ships and when it's delivered. */
  repAlerts: boolean;
  /** Email the person receiving a gift when it ships and when it's delivered (customer-facing). */
  recipientAlerts: boolean;
  /** The Marketo static list and the lead fields (REST API names) the link and rep go on. */
  marketo: MarketoTarget;
  /** Site address links are built on, saved whenever someone opens the setup. */
  origin: string;
  presets: Partial<Record<RequestTier, GiftRequestPreset>>;
  lastRun: GiftRequestsRun | null;
}

export type SendVia = "off" | "email" | "marketo";
export const SEND_VIA: SendVia[] = ["off", "email", "marketo"];
/**
 * listId is where approved rows go to be emailed. The other four lists are
 * tracking lists, and the four fields after them carry the gift, the claimed
 * date and the ship / delivered dates onto the lead (see giftMarketoTracking).
 */
export interface MarketoTarget {
  listId: string; linkField: string; repNameField: string; repEmailField: string; tierField: string;
  pageListId: string; claimedListId: string; shippedListId: string; deliveredListId: string;
  giftField: string; claimedDateField: string; shipDateField: string; deliveredDateField: string;
}
export const MARKETO_KEYS = ["listId", "linkField", "repNameField", "repEmailField", "tierField", "pageListId", "claimedListId", "shippedListId", "deliveredListId", "giftField", "claimedDateField", "shipDateField", "deliveredDateField"] as const;
export const MARKETO_LIST_KEYS: ReadonlyArray<(typeof MARKETO_KEYS)[number]> = ["listId", "pageListId", "claimedListId", "shippedListId", "deliveredListId"];
/** Most rows handed to Marketo in one check (one request's worth). */
const MARKETO_PER_RUN = 300;
/** Most gifts reps are told about (shipped, and again delivered) in one check. */
const REP_ALERTS_PER_RUN = 200;
/** Most recipients emailed about shipping or delivery in one check. */
const RECIPIENT_ALERTS_PER_RUN = 100;

/** Every gift someone could be told about: one per single-person page, one per person on a team page. */
function alertItems(tracked: Awaited<ReturnType<typeof loadTrackPages>>, teamClaims: TeamClaim[]): RepAlertItem[] {
  return [
    ...tracked.map((p) => ({
      pageId: p.id, recipientEmail: p.email, repEmail: p.repEmail ?? "", name: [p.firstName, p.lastName].filter(Boolean).join(" "), firstName: p.firstName, company: p.company, gift: p.gift ?? "", link: p.link,
      shipped: !!p.shipped, delivered: !!p.delivered, shippedOn: p.shippedOn ?? "", deliveredOn: p.deliveredOn ?? "",
    })),
    ...teamClaims.map((c) => ({
      pageId: c.pageId, recipientEmail: c.email, repEmail: c.repEmail ?? "", name: [c.firstName, c.lastName].filter(Boolean).join(" "), firstName: c.firstName, company: c.company, gift: c.gift, link: "",
      shipped: !!c.shipped, delivered: !!c.delivered, shippedOn: c.shippedOn ?? "", deliveredOn: c.deliveredOn ?? "",
    })),
  ];
}

/** This campaign's gift pages (test pages left out) with ship and delivered dates, and the people on its team pages. */
async function loadGiftState(tenantId: number, origin: string): Promise<{ tracked: Awaited<ReturnType<typeof loadTrackPages>>; teamClaims: TeamClaim[] }> {
  const all = (await campaignGiftPages(tenantId, origin)).pages.filter((p) => !isTestGiftPage(p));
  // Ship and delivered dates live on the gifting sheet, not in LP Studio.
  const teamDates = await addShipStatus(tenantId, all);
  const tracked = await loadTrackPages(tenantId, all);
  const repOf = new Map(all.map((p) => [p.id, (p.repEmail ?? "").trim().toLowerCase()]));
  const teamClaims = withTeamDates(await loadTeamClaims(tenantId, all), new Map(all.map((p) => [p.id, p.slug])), teamDates).map((c) => ({ ...c, repEmail: repOf.get(c.pageId) ?? "" }));
  return { tracked, teamClaims };
}

/**
 * Turning recipient emails on: every gift that has already shipped or been
 * delivered is recorded as told, with nothing sent, so customers only ever
 * hear about dates entered from now on. Returns how many gifts that covered.
 */
export async function baselineRecipientAlerts(tenantId: number): Promise<number> {
  const { config } = await loadGiftRequests(tenantId);
  const { tracked, teamClaims } = await loadGiftState(tenantId, config.origin);
  const items = alertItems(tracked, teamClaims);
  let covered = 0;
  for (const kind of ALERT_KINDS) {
    const due = items.filter((it) => (kind === "shipped" ? it.shipped : it.delivered));
    if (!due.length) continue;
    const told = await loadRepTold(tenantId, kind, due.map((it) => it.pageId), "recipient");
    const fresh = due.filter((it) => !told.get(it.pageId)?.has(it.recipientEmail));
    await markRepTold(tenantId, kind, fresh, "recipient");
    covered += fresh.length;
  }
  return covered;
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
    dayLimit: num(c.dayLimit, 300, 5000),
    repDayLimit: num(c.repDayLimit, 100, 5000),
    // Before there was a choice, emailing was a plain on/off.
    sendVia: SEND_VIA.includes(c.sendVia as SendVia) ? (c.sendVia as SendVia) : c.sendEnabled === true ? "email" : "off",
    marketo: Object.fromEntries(MARKETO_KEYS.map((k) => [k, typeof (c.marketo as Record<string, unknown> | undefined)?.[k] === "string" ? String((c.marketo as Record<string, unknown>)[k]).trim().slice(0, 80) : ""])) as unknown as MarketoTarget,
    sendPerRun: num(c.sendPerRun, 25, 100),
    repAlerts: c.repAlerts === true,
    recipientAlerts: c.recipientAlerts === true,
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

/**
 * Change some settings, keeping the rest (presets and the last run included).
 * One save at a time per workspace: a check saving its result while someone
 * changes a setting would otherwise write the older settings back over theirs.
 */
export async function saveGiftRequests(tenantId: number, patch: Partial<GiftRequestsConfig>, enabled?: boolean): Promise<{ config: GiftRequestsConfig; enabled: boolean }> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1, $2)", [SETTINGS_LOCK_CLASSID, tenantId]);
    const now = await loadGiftRequests(tenantId);
    const config = { ...now.config, ...patch };
    const on = enabled ?? now.enabled;
    await upsertIntegration(GIFT_REQUESTS_PROVIDER, config, on, tenantId);
    return { config, enabled: on };
  } finally {
    await client.query("COMMIT").catch(() => {});
    client.release();
  }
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

/** Pages made from the sheet in the last 24 hours, by rep. */
async function sheetPagesInLastDay(tenantId: number): Promise<Map<string, number>> {
  const rows = await db.select({ rep: sql<string>`lower(coalesce(${lpPagesTable.pageVariables}->>'rep_email', ''))`, n: sql<number>`count(*)::int` }).from(lpPagesTable)
    .where(and(eq(lpPagesTable.tenantId, tenantId), sql`${lpPagesTable.pageVariables}->>'request_source' = 'sheet'`, sql`${lpPagesTable.createdAt} > now() - interval '24 hours'`))
    .groupBy(sql`1`);
  return new Map(rows.map((r) => [r.rep, r.n]));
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

  // Only this campaign's pages: someone gifted in an earlier campaign gets a new page, not their old link.
  const { pages } = await campaignGiftPages(tenantId, cfg.origin);
  const existing = new Map<string, string>();
  // Newest first: an email's most recent page wins.
  for (const p of pages) if (p.recipientEmail && !existing.has(p.recipientEmail)) existing.set(p.recipientEmail, p.url ?? "");
  const reps = await loadRepDirectory(tenantId);
  let loadedState: ReturnType<typeof giftState> | null = null;
  const tiersReady = new Set(REQUEST_TIERS.filter((t) => cfg.presets[t]));
  const pageLimits = makeLimiter(cfg.perRun, cfg.dayLimit, cfg.repDayLimit, await sheetPagesInLastDay(tenantId));
  const today = new Date().toISOString().slice(0, 10);

  // Emailing approved rows: the templates come from the sheet, so marketing can edit the wording there.
  let templates: EmailTemplate[] = [];
  let sendLimits = makeLimiter(0, 0, 0, new Map());
  const marketo = cfg.sendVia === "marketo" ? await marketoService.getFormSyncCredentials(tenantId) : null;
  let marketoReady = false;
  if (cfg.sendVia === "marketo") {
    if (!marketo) run.problems.push("Sending is set to Marketo, but Marketo isn't connected for this workspace.");
    else if (!cfg.marketo.listId || !cfg.marketo.linkField) run.problems.push("Sending is set to Marketo, but the static list ID or the gift link field isn't filled in yet. Pages are still being made.");
    else marketoReady = true;
    run.pushed = 0; run.notSent = 0;
  }
  if (cfg.sendVia === "email") {
    sendLimits = makeLimiter(cfg.sendPerRun, cfg.dayLimit, cfg.repDayLimit, await sheetEmailsInLastDay(tenantId));
    try { templates = parseTemplatesTab(await readTabValues(sheet, EMAIL_TEMPLATES_TAB)); }
    catch (err) { if (!isMissingTab(err)) run.problems.push(sheetError(err, account.email, EMAIL_TEMPLATES_TAB)); }
    run.sent = 0; run.notSent = 0;
  }

  // A Personal note cell may hold a ready-made note's short name; without the tab, notes are used as written.
  let notes = new Map<string, string>();
  try { notes = parseNoteOptions(await readTabValues(sheet, NOTE_OPTIONS_TAB)); }
  catch (err) { if (!isMissingTab(err)) run.problems.push(sheetError(err, account.email, NOTE_OPTIONS_TAB)); }

  const sentThisCheck = new Map<string, number>();
  let emailsTried = 0;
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
    const plan = planRequests(tab.rows, { existing, isRep: (e) => reps.has(e), tiersReady, defaultTier: cfg.defaultTier, limit: pageLimits.limit, dayLeft: pageLimits.dayLeft, repLeft: pageLimits.repLeft, maxNote: MAX_NOTE, notes });
    for (const c of plan.create) pageLimits.use(c.variables.rep_email);
    run.waiting += plan.waiting;
    if (plan.create.length || plan.notes.length) await makePages(tab, tabName, plan);
    if (marketoReady && marketo) { await pushToMarketo(tabName, marketo); continue; }
    if (cfg.sendVia !== "email") continue;
    try {
      // Read again: pages made a moment ago have their links on the tab now.
      const fresh = parseRequestsTab(await readTabValues(sheet, tabName));
      if (typeof fresh === "string") continue;
      const sends = planSends(fresh.rows, { limit: sendLimits.limit, dayLeft: sendLimits.dayLeft, repLeft: sendLimits.repLeft, repCheckLeft: (rep) => Math.max(0, SEND_PACING.repPerCheck - (sentThisCheck.get(rep) ?? 0)) });
      run.waiting += sends.waiting;
      if (!sends.send.length && !sends.queued.size) continue;
      // The column name first, for the same reason as with pages.
      await writeCells(sheet, tabName, fresh.addHeaders.names.map((value, i) => ({ row: 1, col: fresh.addHeaders.startCol + i, value })));
      const outcomes = new Map<string, string>(sends.queued);
      for (const s of sends.send) {
        // Never two in the same second: a short, uneven gap between one email and the next.
        if (emailsTried++) await sleep(SEND_PACING.gapMs[0] + Math.random() * (SEND_PACING.gapMs[1] - SEND_PACING.gapMs[0]));
        // Counted whether or not it goes, so a rep's failures can't turn into a burst either.
        sentThisCheck.set(s.rep_email, (sentThisCheck.get(s.rep_email) ?? 0) + 1);
        const r = await sendGiftRequestEmail(tenantId, s, { templates, reps, today }).catch((err) => {
          logger.error({ err, tenantId }, "gift requests: send failed");
          return { sent: false, text: "Not sent: LP Studio hit an error. It will try again on the next check." };
        });
        outcomes.set(s.link, r.text);
        // Only an email that went counts against the limits.
        if (r.sent) { sendLimits.use(s.rep_email); run.sent = (run.sent ?? 0) + 1; } else run.notSent = (run.notSent ?? 0) + 1;
      }
      const after = parseRequestsTab(await readTabValues(sheet, tabName));
      if (typeof after === "string") throw new Error(after);
      await writeCells(sheet, tabName, sendWritesFor(after, outcomes));
    } catch (err) {
      // Sent emails are recorded in LP Studio, so a later check won't send them again.
      run.problems.push(sheetError(err, account.email, tabName));
    }
  }
  if (!tabsRead && !run.problems.length) run.problems.push(`The sheet has no ${SHOWN_REQUEST_TABS.map((t) => `"${t}"`).join(" or ")} tab.`);
  await trackInMarketo();
  await alertReps();
  await alertRecipients();
  return run;

  /**
   * This campaign's gift pages with their ship and delivered dates, and the
   * people who claimed on team pages. Read once per check, after page
   * creation, for the Marketo lists and the rep emails alike.
   */
  function giftState(): Promise<{ tracked: Awaited<ReturnType<typeof loadTrackPages>>; teamClaims: TeamClaim[] }> {
    return (loadedState ??= (async () => {
      // Read now, not at the start: this check's new pages count too.
      const state = await loadGiftState(tenantId, cfg.origin);
      const repName = (email: string | undefined): string => (email ? reps.get(email)?.name ?? "" : "");
      return { tracked: state.tracked.map((p) => ({ ...p, repName: repName(p.repEmail) })), teamClaims: state.teamClaims.map((c) => ({ ...c, repName: repName(c.repEmail) })) };
    })());
  }

  /**
   * Everyone with a gift page, everyone who claimed, and everyone whose gift
   * has shipped or been delivered, onto their Marketo tracking lists, with the
   * gift, the dates and the sending rep on the lead. Whatever the send choice.
   */
  async function trackInMarketo(): Promise<void> {
    const m = cfg.marketo;
    const lists: Array<[TrackKind, string, string]> = [["page", m.pageListId, "page made"], ["claimed", m.claimedListId, "claimed"], ["shipped", m.shippedListId, "shipped"], ["delivered", m.deliveredListId, "delivered"]];
    if (!lists.some(([, id]) => id)) return;
    const withDetails = !!(m.giftField || m.claimedDateField);
    const withRep = !!(m.repNameField || m.repEmailField);
    let tracked: Awaited<ReturnType<typeof loadTrackPages>>;
    let teamClaims: TeamClaim[] = [];
    let creds: NonNullable<typeof marketo>;
    try {
      const got = marketo ?? (await marketoService.getFormSyncCredentials(tenantId));
      if (!got) { run.problems.push("Marketo tracking lists are set, but Marketo isn't connected for this workspace."); return; }
      creds = got;
      ({ tracked, teamClaims } = await giftState());
    } catch (err) {
      run.problems.push(`Marketo tracking: ${err instanceof Error ? err.message : "the push failed"}`);
      return;
    }
    /** People Marketo had no record for, so it made one (they reach Salesforce as new leads). */
    const newPeople: string[] = [];
    // One list failing (a mistyped field name, say) doesn't hold up the others.
    for (const [kind, listId, label] of lists) {
      if (!listId) continue;
      try {
        const batch = trackingBatch(tracked, kind, MARKETO_PER_RUN, withDetails, withRep);
        if (!batch.leads.length) continue;
        const result = await syncLinksToMarketoStaticList(creds, {
          listId, linkFieldName: m.linkField, allowNoLink: true, preferExisting: true,
          rows: batch.leads.map((l) => ({ email: l.email, firstName: l.firstName, lastName: l.lastName, company: l.company, link: l.link, extra: trackingExtra(l, kind, m), sfdcId: l.sfdcId })),
        });
        newPeople.push(...result.newPeople);
        await markTracked(tenantId, kind, batch.pagesFor(result.listed), withDetails, withRep);
        const n = result.listed.length;
        if (kind === "page") run.tracked = n; else if (kind === "claimed") run.trackedClaims = n; else if (kind === "shipped") run.trackedShipped = n; else run.trackedDelivered = n;
        if (result.failed) run.problems.push(`Marketo turned down ${result.failed} ${result.failed === 1 ? "person" : "people"} for the ${label} list${result.reasons[0] ? `: ${result.reasons[0]}` : "."}`);
      } catch (err) {
        run.problems.push(`Marketo tracking (${label} list): ${err instanceof Error ? err.message : "the push failed"}`);
      }
    }
    // Team pages: each person who claimed, under the email they typed, then
    // again when their own gift ships and is delivered. Their gift-link field
    // is left alone (the link is the team's, not theirs).
    for (const [kind, listId, label] of lists) {
      if (kind === "page" || !listId || !teamClaims.length) continue;
      try {
        const batch = teamClaimBatch(teamClaims, kind, MARKETO_PER_RUN);
        if (!batch.leads.length) continue;
        const result = await syncLinksToMarketoStaticList(creds, {
          listId, linkFieldName: "", allowNoLink: true, preferExisting: true,
          rows: batch.leads.map((c) => ({ email: c.email, firstName: c.firstName, lastName: c.lastName, company: c.company, link: "", extra: trackingExtra(c, kind, m) })),
        });
        newPeople.push(...result.newPeople);
        await markTeamClaims(tenantId, kind, batch.marksFor(result.listed));
        const n = result.listed.length;
        if (kind === "claimed") run.trackedClaims = (run.trackedClaims ?? 0) + n; else if (kind === "shipped") run.trackedShipped = (run.trackedShipped ?? 0) + n; else run.trackedDelivered = (run.trackedDelivered ?? 0) + n;
        if (result.failed) run.problems.push(`Marketo turned down ${result.failed} ${result.failed === 1 ? "person" : "people"} from a team page for the ${label} list${result.reasons[0] ? `: ${result.reasons[0]}` : "."}`);
      } catch (err) {
        run.problems.push(`Marketo tracking (team pages, ${label} list): ${err instanceof Error ? err.message : "the push failed"}`);
      }
    }
    if (newPeople.length) run.newInMarketo = [...new Set(newPeople)].slice(0, 50);
  }

  /**
   * The rep who sent each gift hears when it ships and when it's delivered:
   * one email per rep and kind for everything new since the last check. Only
   * when the admin has turned it on, and only to reps in the library.
   */
  async function alertReps(): Promise<void> {
    if (!cfg.repAlerts) return;
    try {
      const { tracked, teamClaims } = await giftState();
      const items = alertItems(tracked, teamClaims);
      for (const kind of ALERT_KINDS) {
        const due = items.filter((it) => (kind === "shipped" ? it.shipped : it.delivered));
        if (!due.length) continue;
        const told = await loadRepTold(tenantId, kind, due.map((it) => it.pageId));
        const { digests } = repDigests(due, kind, told, (email) => reps.has(email), REP_ALERTS_PER_RUN);
        for (const d of digests) {
          const mail = repAlertEmail(d, reps.get(d.repEmail)?.firstName || (reps.get(d.repEmail)?.name ?? "").split(/\s+/)[0] || "");
          if (!(await sendGiftRepAlertEmail({ recipientEmail: d.repEmail, subject: mail.subject, html: mail.html, tenantId }))) {
            run.problems.push(`Couldn't email ${d.repEmail} about ${d.items.length === 1 ? "a gift" : `${d.items.length} gifts`} that ${kind === "shipped" ? "shipped" : "was delivered"}; it will be tried again.`);
            continue;
          }
          await markRepTold(tenantId, kind, d.items);
          run.repAlerts = (run.repAlerts ?? 0) + d.items.length;
        }
      }
    } catch (err) {
      run.problems.push(`Rep shipping emails: ${err instanceof Error ? err.message : "couldn't be sent"}`);
    }
  }

  /**
   * The person receiving a gift hears when it ships and when it's delivered.
   * Only when the admin has turned it on; never for gifts that had already
   * shipped or arrived then (the switch records those as told).
   */
  async function alertRecipients(): Promise<void> {
    if (!cfg.recipientAlerts) return;
    try {
      const { tracked, teamClaims } = await giftState();
      // A customer is only told on a real date: a cell saying "pending" or "yes" emails nobody.
      const items = alertItems(tracked, teamClaims)
        .map((it) => ({ ...it, shipped: it.shipped && !!it.shippedOn, delivered: it.delivered && !!it.deliveredOn }))
        .filter((it) => it.shipped || it.delivered);
      if (!items.length) return;
      const ids = items.map((it) => it.pageId);
      const told = { shipped: await loadRepTold(tenantId, "shipped", ids, "recipient"), delivered: await loadRepTold(tenantId, "delivered", ids, "recipient") };
      const { send } = recipientAlerts(items, told, await blockedRecipients(tenantId, items.map((it) => it.recipientEmail)), RECIPIENT_ALERTS_PER_RUN);
      let failed = 0, why = "";
      const brand = send.length ? await giftBrandName(tenantId) : "";
      for (const a of send) {
        const result = await sendRecipientAlert(tenantId, a.item.recipientEmail, recipientAlertEmail(a, brand), brand, reps.get(a.item.repEmail)?.email ?? "");
        if (!result.ok) { failed++; why ||= result.error; continue; }
        await markRepTold(tenantId, a.kind, [a.item], "recipient");
        if (a.skipsShipped) await markRepTold(tenantId, "shipped", [a.item], "recipient");
        run.recipientAlerts = (run.recipientAlerts ?? 0) + 1;
      }
      if (failed) run.problems.push(`Couldn't email ${failed} ${failed === 1 ? "recipient" : "recipients"} about shipping or delivery (${why}); it will be tried again.`);
    } catch (err) {
      run.problems.push(`Recipient shipping emails: ${err instanceof Error ? err.message : "couldn't be sent"}`);
    }
  }

  /** Approved rows with a link go onto the Marketo list, link and rep on the lead; Marketo sends. */
  async function pushToMarketo(tabName: string, creds: NonNullable<typeof marketo>): Promise<void> {
    if (!account) return;
    try {
      const fresh = parseRequestsTab(await readTabValues(sheet, tabName));
      if (typeof fresh === "string") return;
      const left = MARKETO_PER_RUN - (run.pushed ?? 0);
      const sends = planSends(fresh.rows, left);
      run.waiting += sends.waiting;
      if (!sends.send.length) return;
      await writeCells(sheet, tabName, fresh.addHeaders.names.map((value, i) => ({ row: 1, col: fresh.addHeaders.startCol + i, value })));
      // The same checks an email gets: not someone else's link, not unsubscribed, not already claimed or emailed.
      const outcomes = new Map<string, string>();
      const ready: typeof sends.send = [];
      for (const s of sends.send) {
        const check = await checkGiftLink(tenantId, s);
        if (check.ok) ready.push(s);
        else { outcomes.set(s.link, `Not sent: ${check.why}`); run.notSent = (run.notSent ?? 0) + 1; }
      }
      if (ready.length) {
        try {
          const result = await syncLinksToMarketoStaticList(creds, {
            listId: cfg.marketo.listId, linkFieldName: cfg.marketo.linkField,
            rows: marketoLeads(ready, cfg.marketo, (e) => reps.get(e)?.name ?? "", cfg.defaultTier),
          });
          const done = marketoOutcomes(ready, result, today);
          for (const [link, text] of done.outcomes) outcomes.set(link, text);
          run.pushed = (run.pushed ?? 0) + done.pushed;
          run.notSent = (run.notSent ?? 0) + done.notSent;
        } catch (err) {
          // Nothing reached Marketo (a wrong field name, or Marketo is down): say so once, not on every row.
          run.problems.push(`Marketo: ${err instanceof Error ? err.message : "the push failed"}`);
        }
      }
      if (!outcomes.size) return;
      const after = parseRequestsTab(await readTabValues(sheet, tabName));
      if (typeof after === "string") throw new Error(after);
      await writeCells(sheet, tabName, sendWritesFor(after, outcomes));
    } catch (err) {
      // Adding someone to the list twice does nothing in Marketo, so a later check is safe.
      run.problems.push(sheetError(err, account.email, tabName));
    }
  }

  async function makePages(tab: RequestsTab, tabName: string, plan: ReturnType<typeof planRequests>): Promise<void> {
    if (!account) return;
    try {
      // The column names first: if LP Studio can't write here, find out before making any page.
      await writeCells(sheet, tabName, tab.addHeaders.names.map((value, i) => ({ row: 1, col: tab.addHeaders.startCol + i, value })));
    } catch (err) {
      run.problems.push(sheetError(err, account.email, tabName));
      return;
    }
    const { links, failed } = await createPages(tenantId, cfg, plan.create);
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
    // A long check sits in this transaction without using it; don't let the database close it for being idle.
    await client.query("SET LOCAL idle_in_transaction_session_timeout = 0").catch(() => {});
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
