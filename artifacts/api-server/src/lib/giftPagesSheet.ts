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
import { GIFT_PAGES_TAB, GIFT_PAGES_HEADER, giftPagesSheetValues, isTestGiftPage, type GiftPageRow } from "./giftPagesSheetRows";
import { replaceTabValues, type SheetsConfig } from "./google-sheets";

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
  const tokens = new Map<number, string>();
  if (ids.length) {
    const counts = await db
      .select({ pageId: lpLeadsTable.pageId, n: sql<number>`count(*)::int` })
      .from(lpLeadsTable)
      .where(and(eq(lpLeadsTable.tenantId, tenantId), inArray(lpLeadsTable.pageId, ids)))
      .groupBy(lpLeadsTable.pageId);
    for (const c of counts) orders.set(c.pageId, c.n);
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
    const gf = Array.isArray(blocks) ? (blocks as Array<{ type?: string; props?: { formId?: unknown } }>).find((b) => b?.type === "gift-form") : undefined;
    const formId = Number(gf?.props?.formId);
    return {
      ...r,
      orders: orders.get(r.id) ?? 0,
      url: tokens.has(r.id) && origin ? `${origin}/p/${tokens.get(r.id)}` : origin ? `${origin}/${r.slug}` : undefined,
      recipientEmail: email,
      recipientFirstName: String((pageVariables as Record<string, unknown> | null)?.first_name ?? "").trim(),
      sf: email ? matches.get(email) ?? null : null,
      ...(Number.isInteger(formId) && formId > 0 ? { formId } : {}),
    };
  });
}

/** Resolve the spreadsheet: the sheet a gift page's form posts orders to, with the tenant's service account. */
async function resolveSheet(tenantId: number, pages: GiftPageRow[]): Promise<SheetsConfig | null> {
  const row = await getIntegration("google_sheets", tenantId);
  const base = row?.config as SheetsConfig | undefined;
  if (!row?.enabled || !base?.serviceAccountEmail || !base.privateKey) return null;
  const formIds = [...new Set(pages.map((p) => p.formId).filter((x): x is number => !!x))];
  let sheetId = "";
  if (formIds.length) {
    const forms = await db.select({ id: lpFormsTable.id, sheetsConfig: lpFormsTable.sheetsConfig })
      .from(lpFormsTable).where(and(eq(lpFormsTable.tenantId, tenantId), inArray(lpFormsTable.id, formIds)));
    for (const f of forms) {
      const c = f.sheetsConfig as { enabled?: boolean; sheetId?: string } | null;
      if (c?.enabled !== false && c?.sheetId?.trim()) { sheetId = c.sheetId.trim(); break; }
    }
  }
  if (!sheetId) return null;
  return { ...base, sheetId };
}

/** Rewrite the "Gifting Landing Pages" tab. Returns the number of pages written, or null when no sheet is set up. */
export async function syncGiftPagesToSheet(tenantId: number, req: Request): Promise<number | null> {
  const origin = await getTenantOutboundOrigin(tenantId, req).catch(() => "");
  const all = await listGiftPages(tenantId, origin);
  const pages = all.filter((p) => !isTestGiftPage(p));
  const cfg = await resolveSheet(tenantId, pages);
  if (!cfg) return null;
  await replaceTabValues(cfg, GIFT_PAGES_TAB, GIFT_PAGES_HEADER, giftPagesSheetValues(pages));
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
