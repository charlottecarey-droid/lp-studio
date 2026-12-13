/**
 * "Gifting Landing Pages" tab of the gifting tracking spreadsheet: one row per
 * page the gifting wizard (or a gift bulk run) made, with its status, who made
 * it and how many orders came in. The tab is wholly ours, so every sync
 * rewrites it from the database (idempotent; no duplicate rows).
 *
 * The spreadsheet is the one the tenant's gift form posts orders to
 * (lp_forms.sheets_config), with the tenant's Google Sheets service account.
 */
import type { Request } from "express";
import { db, lpPagesTable, lpLeadsTable, lpFormsTable, salesHotlinksTable, salesContactsTable } from "@workspace/db";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { lookupSfdcByEmails } from "./sales/sfdc-lookup";
import { normEmail } from "./sales/sfdc-match";
import { getIntegration } from "./lpIntegrationsStore";
import { getTenantOutboundOrigin } from "./tenantHosts";
import { GIFT_PAGES_TAB, GIFT_PAGES_HEADER, giftPagesSheetValues, giftPagesTabRows, teamOrdersBySlug, datesForOrder, recipientKey, pagesInCampaign, isTestGiftPage, keptPagesTabRows, pagesTabWithHeader, readPagesTabEdits, SheetLayoutError, type GiftPageRow, type PagesTabEdits } from "./giftPagesSheetRows";
import { backupSheetConfig, replaceTabValues, readTabValues, writeToSheets, type SheetsConfig } from "./google-sheets";
import { giftPageAllowsManyClaims, orderStatusForSlug, parseOrdersTab } from "./gift-sheet-status";

export { GIFT_PAGES_TAB, GIFT_PAGES_HEADER, giftPagesSheetValues, type GiftPageRow };
export const GIFT_SOURCE_SLUGS = { mid: "holiday-gifts-mid", premium: "holiday-gifts-premium", swag: "holiday-gifts-swag" } as const;

/** Every gift page of a tenant (newest first): has a gift form, isn't a template or one of the three source pages. */
export async function listGiftPages(tenantId: number, origin: string): Promise<GiftPageRow[]> {
  const rows = await db
    .select({
      id: lpPagesTable.id, slug: lpPagesTable.slug, title: lpPagesTable.title, status: lpPagesTable.status,
      createdBy: lpPagesTable.createdBy, createdAt: lpPagesTable.createdAt, updatedAt: lpPagesTable.updatedAt,
      blocks: lpPagesTable.blocks, pageVariables: lpPagesTable.pageVariables, accountId: lpPagesTable.accountId,
    })
    .from(lpPagesTable)
    .where(and(
      eq(lpPagesTable.tenantId, tenantId),
      eq(lpPagesTable.isTemplate, false),
      sql`${lpPagesTable.blocks}::text like '%"gift-form"%'`,
      sql`${lpPagesTable.slug} not in (${sql.join(Object.values(GIFT_SOURCE_SLUGS).map((v) => sql`${v}`), sql`, `)})`,
    ))
    .orderBy(desc(lpPagesTable.createdAt))
    .limit(5000);
  const ids = rows.map((r) => r.id);
  const orders = new Map<number, number>();
  const firstLead = new Map<number, { at: Date; gift: string }>();
  const tokens = new Map<number, string>();
  if (ids.length) {
    const counts = await db
      .select({ pageId: lpLeadsTable.pageId, n: sql<number>`count(*)::int`, first: sql<Date>`min(${lpLeadsTable.createdAt})`, gift: sql<string>`(array_agg(${lpLeadsTable.fields}->>'Gift' order by ${lpLeadsTable.createdAt}))[1]` })
      .from(lpLeadsTable)
      .where(and(eq(lpLeadsTable.tenantId, tenantId), inArray(lpLeadsTable.pageId, ids)))
      .groupBy(lpLeadsTable.pageId);
    for (const c of counts) { orders.set(c.pageId, c.n); firstLead.set(c.pageId, { at: new Date(c.first), gift: c.gift ?? "" }); }
    const links = await db
      .select({ pageId: salesHotlinksTable.pageId, token: salesHotlinksTable.token })
      .from(salesHotlinksTable)
      .where(and(eq(salesHotlinksTable.tenantId, tenantId), inArray(salesHotlinksTable.pageId, ids)));
    for (const l of links) if (!tokens.has(l.pageId)) tokens.set(l.pageId, l.token);
  }
  // Recipient email per page: the one the rep entered (page variable), else the hotlink's contact.
  const hotlinkEmail = new Map<number, string>();
  if (ids.length) {
    const hl = await db
      .select({ pageId: salesHotlinksTable.pageId, email: salesContactsTable.email })
      .from(salesHotlinksTable)
      .innerJoin(salesContactsTable, eq(salesContactsTable.id, salesHotlinksTable.contactId))
      .where(and(eq(salesHotlinksTable.tenantId, tenantId), inArray(salesHotlinksTable.pageId, ids)));
    for (const h of hl) { const e = normEmail(h.email); if (e && !hotlinkEmail.has(h.pageId)) hotlinkEmail.set(h.pageId, e); }
  }
  const emailOf = (r: { id: number; pageVariables: unknown }): string =>
    normEmail((r.pageVariables as Record<string, unknown> | null)?.email) || hotlinkEmail.get(r.id) || "";
  const matches = await lookupSfdcByEmails(tenantId, rows.map(emailOf));
  return rows.map(({ blocks, pageVariables, accountId: _a, ...r }) => {
    const email = emailOf({ id: r.id, pageVariables });
    const gf = Array.isArray(blocks) ? (blocks as Array<{ type?: string; props?: { formId?: unknown; repEmail?: unknown } }>).find((b) => b?.type === "gift-form") : undefined;
    const formId = Number(gf?.props?.formId);
    return {
      ...r,
      orders: orders.get(r.id) ?? 0,
      redeemedAt: firstLead.get(r.id)?.at ?? null,
      giftChosen: firstLead.get(r.id)?.gift ?? "",
      url: tokens.has(r.id) && origin ? `${origin}/p/${tokens.get(r.id)}` : origin ? `${origin}/${r.slug}` : undefined,
      recipientEmail: email,
      sentVia: String((pageVariables as Record<string, unknown> | null)?.sent_via ?? "").trim().toLowerCase() || "rep",
      recipientFirstName: String((pageVariables as Record<string, unknown> | null)?.first_name ?? "").trim(),
      sf: email ? matches.get(email) ?? null : null,
      team: giftPageAllowsManyClaims(blocks, pageVariables),
      // A copied page's form says "{{rep_email}}", which isn't an address: the variable wins.
      repEmail: normEmail((pageVariables as Record<string, unknown> | null)?.rep_email) || normEmail(gf?.props?.repEmail) || "",
      ...(Number.isInteger(formId) && formId > 0 ? { formId } : {}),
    };
  });
}

/** Gift-form form ids on the three source pages the wizard copies (normally one form). */
export async function sourceFormIds(tenantId: number): Promise<number[]> {
  const rows = await db.select({ slug: lpPagesTable.slug, blocks: lpPagesTable.blocks }).from(lpPagesTable)
    .where(and(eq(lpPagesTable.tenantId, tenantId), inArray(lpPagesTable.slug, [GIFT_SOURCE_SLUGS.premium, GIFT_SOURCE_SLUGS.mid, GIFT_SOURCE_SLUGS.swag])));
  const order = [GIFT_SOURCE_SLUGS.premium, GIFT_SOURCE_SLUGS.mid, GIFT_SOURCE_SLUGS.swag] as string[];
  rows.sort((a, b) => order.indexOf(a.slug) - order.indexOf(b.slug));
  const ids: number[] = [];
  for (const r of rows) {
    const gf = Array.isArray(r.blocks) ? (r.blocks as Array<{ type?: string; props?: { formId?: unknown } }>).find((b) => b?.type === "gift-form") : undefined;
    const id = Number(gf?.props?.formId);
    if (Number.isInteger(id) && id > 0 && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** This campaign's gift pages, newest first (see pagesInCampaign), and the gift form(s) that define it. */
export async function campaignGiftPages(tenantId: number, origin: string): Promise<{ pages: GiftPageRow[]; formIds: number[] }> {
  const [pages, formIds] = await Promise.all([listGiftPages(tenantId, origin), sourceFormIds(tenantId)]);
  return { pages: pagesInCampaign(pages, formIds), formIds };
}

/** Resolve the spreadsheet: the sheet a gift page's form posts orders to, with the tenant's service account. */
async function resolveSheet(tenantId: number, pages: GiftPageRow[]): Promise<{ main: SheetsConfig; backup: SheetsConfig | null } | null> {
  const row = await getIntegration("google_sheets", tenantId);
  const base = row?.config as SheetsConfig | undefined;
  if (!row?.enabled || !base?.serviceAccountEmail || !base.privateKey) return null;
  // Which form's sheet: the one the gift source pages' form posts claims to
  // (the gifting sheet), then the form most gift pages use. Never whichever
  // row the database happens to return first: with two forms linked to two
  // spreadsheets, the tab used to land in either.
  const sourceForms = await sourceFormIds(tenantId);
  const uses = new Map<number, number>();
  for (const p of pages) if (p.formId) uses.set(p.formId, (uses.get(p.formId) ?? 0) + 1);
  const formIds = [...new Set([...sourceForms, ...[...uses.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id)])];
  let sheetId = "";
  let ordersTab = "";
  let backupId = "";
  if (formIds.length) {
    const rows = await db.select({ id: lpFormsTable.id, sheetsConfig: lpFormsTable.sheetsConfig })
      .from(lpFormsTable).where(and(eq(lpFormsTable.tenantId, tenantId), inArray(lpFormsTable.id, formIds)));
    const forms = formIds.map((id) => rows.find((r) => r.id === id)).filter((r): r is (typeof rows)[number] => !!r);
    for (const f of forms) {
      const c = f.sheetsConfig as { enabled?: boolean; sheetId?: string; tabName?: string; backupSheetId?: string } | null;
      if (c?.enabled !== false && c?.sheetId?.trim()) { sheetId = c.sheetId.trim(); ordersTab = c.tabName?.trim() || ""; backupId = c.backupSheetId?.trim() || ""; break; }
    }
  }
  if (!sheetId) return null;
  const main: SheetsConfig = { ...base, sheetId, ...(ordersTab ? { tabName: ordersTab } : {}) };
  return { main, backup: backupSheetConfig(main, { backupSheetId: backupId }) };
}

const running = new Map<number, Promise<unknown>>();

/**
 * Rewrite the "Gifting Landing Pages" tab. Returns the number of pages
 * written, or null when no sheet is set up. One rewrite per tenant at a time:
 * creating pages, publishing and the page-list refresh each start one, and an
 * older run finishing last used to write back a list without the newest pages.
 */
export function syncGiftPagesToSheet(tenantId: number, req: Request): Promise<number | null> {
  const prev = running.get(tenantId) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(() => rewriteGiftPagesTab(tenantId, req));
  running.set(tenantId, next);
  void next.catch(() => {}).finally(() => { if (running.get(tenantId) === next) running.delete(tenantId); });
  return next;
}

/**
 * Fill each page's ship date, delivered date and chosen gift from the gifting
 * sheet: the orders tab, then dates typed on the Gifting Landing Pages tab.
 * Leaves pages as they are when the sheet can't be read.
 *
 * A team page has one order per person, so its dates are per person: they come
 * back keyed by recipientKey(slug, email) and aren't put on the page.
 */
export async function addShipStatus(tenantId: number, pages: GiftPageRow[]): Promise<Map<string, { shipDate: string; deliveredDate: string }>> {
  const perPerson = new Map<string, { shipDate: string; deliveredDate: string }>();
  if (!pages.length) return perPerson;
  const sheets = await resolveSheet(tenantId, pages);
  if (!sheets) return perPerson;
  const cfg = sheets.main;
  let orders: ReturnType<typeof parseOrdersTab>["orders"] = [];
  try {
    ({ orders } = parseOrdersTab(await readTabValues(cfg, cfg.tabName || "Leads")));
    for (const p of pages) {
      if (p.team) continue;
      const st = orderStatusForSlug(orders, p.slug);
      if (st.shipped) p.shipDate = st.shipDate;
      if (st.delivered) p.deliveredDate = st.deliveredDate;
      if (st.ordered && !p.giftChosen) p.giftChosen = st.gift;
    }
  } catch (err) { console.error("[gift-pages-sheet] orders tab read failed (ship status left blank):", err); }
  let typed = readPagesTabEdits([]);
  try { typed = readPagesTabEdits(await readTabValues(cfg, GIFT_PAGES_TAB)); } catch { /* the tab doesn't exist yet */ }
  for (const p of pages) {
    if (p.team) continue;
    const t = typed.bySlug.get(p.slug);
    if (t?.shipDate) p.shipDate = t.shipDate;
    if (t?.deliveredDate) p.deliveredDate = t.deliveredDate;
  }
  for (const [slug, people] of teamOrdersBySlug(pages, orders.map((o) => ({ ...o, email: o.email ?? "" })))) {
    for (const o of people) perPerson.set(recipientKey(slug, o.email), datesForOrder(typed, o));
  }
  return perPerson;
}

async function rewriteGiftPagesTab(tenantId: number, req: Request): Promise<number | null> {
  const origin = await getTenantOutboundOrigin(tenantId, req).catch(() => "");
  const all = await listGiftPages(tenantId, origin);
  const pages = all.filter((p) => !isTestGiftPage(p));
  const sheets = await resolveSheet(tenantId, pages);
  if (!sheets) return null;
  const cfg = sheets.main;
  // Ship / delivered dates are typed (or imported) on the orders tab; carry them onto each page's row.
  // A team page's orders each get a row of their own further down, so they aren't folded into the page's row.
  let orders: ReturnType<typeof parseOrdersTab>["orders"] = [];
  try {
    ({ orders } = parseOrdersTab(await readTabValues(cfg, cfg.tabName || "Leads")));
    for (const p of pages) {
      if (p.team) continue;
      const st = orderStatusForSlug(orders, p.slug);
      if (st.shipped) p.shipDate = st.shipDate;
      if (st.delivered) p.deliveredDate = st.deliveredDate;
      if (st.ordered && !p.giftChosen) p.giftChosen = st.gift;
    }
  } catch (err) { console.error("[gift-pages-sheet] orders tab read failed (ship status left blank):", err); }
  // Ship / delivered dates typed on this tab itself, and columns the team
  // added, survive the rewrite. If the tab can't be read, don't rewrite it:
  // wiping hand-entered dates is worse than a stale tab.
  let edits: PagesTabEdits;
  try {
    const onTab = pagesTabWithHeader(await readTabValues(cfg, GIFT_PAGES_TAB), new Set(all.map((p) => p.slug)));
    if (!onTab) throw new SheetLayoutError(`The "${GIFT_PAGES_TAB}" tab has lost its header row (row 1 has no "Slug" column), so LP Studio didn't rewrite it: that would wipe the ship and delivered dates typed there. Put row 1 back from File → Version history, then try again.`);
    edits = readPagesTabEdits(onTab);
  } catch (err) {
    if (!/unable to parse range/i.test(String((err as Error)?.message ?? err))) throw err;
    edits = readPagesTabEdits([]); // the tab doesn't exist yet
  }
  for (const p of pages) {
    const typed = edits.bySlug.get(p.slug);
    if (!typed) continue;
    if (typed.shipDate) p.shipDate = typed.shipDate;
    if (typed.deliveredDate) p.deliveredDate = typed.deliveredDate;
  }
  const header = [...GIFT_PAGES_HEADER, ...edits.extraHeader];
  // Team pages: a row per person who claimed, each with their own dates and the team's own columns.
  const teamOrders = teamOrdersBySlug(pages, orders.map((o) => ({ ...o, email: o.email ?? "" })));
  const people = [...teamOrders.values()].flat().map((o) => o.email);
  const sfByEmail = people.length ? await lookupSfdcByEmails(tenantId, people).catch(() => new Map()) : new Map();
  const noExtras = edits.extraHeader.map(() => "");
  const values = [
    ...giftPagesTabRows(pages, teamOrders, edits, sfByEmail).map((r) => [
      ...r.cells,
      ...((r.recipient ? edits.byRecipient.get(recipientKey(r.slug, r.recipient)) : edits.bySlug.get(r.slug))?.extras ?? noExtras),
    ]),
    // Rows that aren't one of these pages (typed in by hand) stay, at the bottom.
    ...keptPagesTabRows(edits, new Set(pages.map((p) => p.slug)), header),
  ];
  // The backup sheet (if any) gets the same tab.
  await writeToSheets(cfg, sheets.backup, (c) => replaceTabValues(c, GIFT_PAGES_TAB, header, values), "Gifting Landing Pages tab");
  return pages.length;
}

/** Fire-and-forget, never throws: for hooks after a publish or a bulk run. */
export function syncGiftPagesToSheetSoon(tenantId: number, req: Request): void {
  void syncGiftPagesToSheet(tenantId, req).catch((err) => console.error("[gift-pages-sheet] sync failed:", err));
}

const lastThrottledSync = new Map<number, number>();
/** Like syncGiftPagesToSheetSoon, but at most once every 5 minutes per tenant: for a page load that should keep the tab fresh. */
export function syncGiftPagesToSheetThrottled(tenantId: number, req: Request): void {
  const now = Date.now();
  if (now - (lastThrottledSync.get(tenantId) ?? 0) < 5 * 60_000) return;
  lastThrottledSync.set(tenantId, now);
  syncGiftPagesToSheetSoon(tenantId, req);
}
