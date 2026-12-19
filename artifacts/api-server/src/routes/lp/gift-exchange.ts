// Holiday gifting exchange for the Sales Console gifting page (Nov 2026).
//   GET    /lp/gifts/my-allocation?email=      → a rep's per-tier balance
//   GET    /lp/gifts/exchange                  → open posts + the signed-in rep's balance
//   POST   /lp/gifts/exchange/posts            → { kind: offer|request, tier, qty, note }; a request takes from the pile first
//   POST   /lp/gifts/exchange/posts/:id/act    → Claim (offer) or Give (request): { qty? } gifts, default 1
//   POST   /lp/gifts/exchange/drop-all         → put every free gift up for grabs
//   DELETE /lp/gifts/exchange/posts/:id        → poster cancels their own post
//   POST   /lp/gifts/exchange/send             → { toEmail, tier, qty, note }: give gifts straight to one rep
//   GET    /lp/gifts/claims/export?since=   → CSV of every gift claim (forms_leads permission)
//   GET    /lp/gifts/leaderboard           → most gifts claimed + best claim rate (LP Studio data)
//   POST   /lp/gifts/exchange/thanks           → { giverEmail, message }: thank a rep for gifts they gave you
//   GET    /lp/gifts/pile-setting              → the shared-pile setting (lib/giftPile.ts)
//   PUT    /lp/gifts/pile-setting              → { enabled, startsAt? }: admins switch the shared pile on (now or from a date) or off
//   GET    /lp/gifts/stock                     → admins: every gift with ordered / claimed / left
//   POST   /lp/gifts/stock                     → admins: { gift, add } adds to a gift's Ordered quantity on the sheet's Inventory tab
// While the shared pile is on there are no per-rep allocations: my-allocation
// returns the pile, and posting, claiming, giving and dropping are refused.
// Signed-in tenant users only; the acting rep is always the signed-in user.
// Allocation + recipient claims come from the gifting sheet (gift-status.ts);
// rep-to-rep moves live in lp_gift_transfers and are mirrored, best effort, to
// the sheet's Transfers tab. Claim / Give runs under a per-tenant advisory
// lock so two reps can't take the same gift or overdraw a balance.
import { Router, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { and, asc, desc, eq, gte, isNotNull, isNull, sql } from "drizzle-orm";
import { db, lpGiftPostsTable, lpGiftTransfersTable, lpLeadsTable, lpPagesTable, lpVariantsTable } from "@workspace/db";
import { requirePermission } from "../../middleware/requireAuth";
import { claimAsLeadRow, claimsMissingFromTab, giftClaimsCsv, type GiftClaimRow } from "../../lib/giftClaimsCsv";
import { syncGiftPagesToSheet } from "../../lib/giftPagesSheet";
import { lookupSfdcByEmails } from "../../lib/sales/sfdc-lookup";
import { normEmail, sfSheetColumns } from "../../lib/sales/sfdc-match";
import { appendLeadRows, appendRowToTab, readTabValues, writeCells, writeToSheets, type SheetsConfig } from "../../lib/google-sheets";
import { describeSheetReadError, giftKey, ordersTabUsable, repGiftSummary, type GiftTierKey } from "../../lib/gift-sheet-status";
import { buildGiftingDigest, runningLowGifts } from "../../lib/gifting-digest";
import { availableToOffer, balancesWithTransfers, claimCountLeaderboard, claimLeaderboard, dropAllPlan, leaderNames, parsePostInput, planPileFill, parseSendInput, parseThanks, transferForAction, type TierBalance } from "../../lib/gift-exchange";
import { parseGiftPilePatch, parseRestock, pileActive, sharedPile, stockRows } from "../../lib/giftPile";
import { giftPileActive, loadGiftPileSetting, saveGiftPileSetting } from "../../lib/giftPileStore";
import { giftSheetConfigs, giftSheetHealth, invalidateGiftSheetCache, giftSourceFormId, loadSheet } from "./gift-status";

const router = Router();
const limiter = rateLimit({ windowMs: 60_000, max: 120, standardHeaders: true, legacyHeaders: false });
const TRANSFERS_TAB = "Transfers";
const TRANSFERS_HEADER = ["Timestamp", "From", "To", "Tier", "Qty", "Post", "Note"];
const TIER_LABEL: Record<GiftTierKey, string> = { premium: "Premium", mid: "Mid-value", swag: "Swag" };
const LOCK_NS = 74219; // advisory-lock namespace for the gift exchange

class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }

function signedIn(req: Request, res: Response): { tenantId: number; email: string } | null {
  const u = (req as { authUser?: { tenantId?: number | null; email?: string | null } }).authUser;
  const tenantId = typeof u?.tenantId === "number" ? u.tenantId : null;
  const email = String(u?.email ?? "").trim().toLowerCase();
  if (!tenantId || !email) { res.status(401).json({ error: "Sign in to see gifts." }); return null; }
  return { tenantId, email };
}

const PILE_CLOSED = "Gifts are one shared pile now, first come, first served, so there's nothing to trade.";
/** Trading is closed while the shared pile is on. */
async function refuseIfShared(tenantId: number, res: Response): Promise<boolean> {
  if (!(await giftPileActive(tenantId))) return false;
  res.status(409).json({ error: PILE_CLOSED, shared: true });
  return true;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** A rep's balance: sheet allocation and claims (fresh read when `fresh`) plus DB transfers. */
async function repBalance(tenantId: number, email: string, opts: { fresh?: boolean; tx?: Tx } = {}) {
  const formId = await giftSourceFormId(tenantId);
  const data = formId ? await loadSheet(tenantId, formId, !!opts.fresh) : null;
  const q = opts.tx ?? db;
  const transfers = await q
    .select({ fromEmail: lpGiftTransfersTable.fromEmail, toEmail: lpGiftTransfersTable.toEmail, tier: lpGiftTransfersTable.tier, qty: lpGiftTransfersTable.qty })
    .from(lpGiftTransfersTable)
    .where(and(eq(lpGiftTransfersTable.tenantId, tenantId), sql`(lower(${lpGiftTransfersTable.fromEmail}) = ${email} or lower(${lpGiftTransfersTable.toEmail}) = ${email})`));
  const summary = data ? repGiftSummary(data, email) : { allocated: false, name: "", tiers: [], untiered: 0 };
  return { configured: !!data?.allocations?.size, formId, summary, balances: balancesWithTransfers(summary, transfers, email) };
}

async function openOffers(tenantId: number, q: Tx | typeof db = db) {
  return q
    .select({ repEmail: lpGiftPostsTable.repEmail, tier: lpGiftPostsTable.tier, remaining: lpGiftPostsTable.remaining })
    .from(lpGiftPostsTable)
    .where(and(eq(lpGiftPostsTable.tenantId, tenantId), eq(lpGiftPostsTable.status, "open"), eq(lpGiftPostsTable.kind, "offer")));
}

/** Holiday gift pages (a gift-form block on the wizard's form) per rep_email, or one rep's count. */
function giftPageFilter(tenantId: number, formId: number | null) {
  return and(
    eq(lpPagesTable.tenantId, tenantId),
    eq(lpPagesTable.isTemplate, false),
    formId
      ? sql`exists (select 1 from jsonb_array_elements(case when jsonb_typeof(${lpPagesTable.blocks}) = 'array' then ${lpPagesTable.blocks} else '[]'::jsonb end) b where b->>'type' = 'gift-form' and b->'props'->>'formId' = ${String(formId)})`
      : sql`${lpPagesTable.blocks} @> '[{"type":"gift-form"}]'::jsonb`,
  );
}

/**
 * Leaderboard inputs from LP Studio's own data, so the boards work whether or
 * not the gifting sheet can be read. Per rep (the page's rep_email): gift
 * pages sent, recipients who claimed (gift pages with at least one claim
 * saved), and the rep name on their pages. Claims are returned as one
 * { repEmail } per claimed page, the shape the leaderboard functions take.
 */
/**
 * Pages and claimed pages per rep_email. The page id in the claim subquery is
 * written out with its table name: in a select list drizzle prints a bare
 * "id", which inside the subquery meant the lead's own id, so no page ever
 * counted as claimed and the leaderboards read 0 for everyone.
 */
export function giftActivityQuery(tenantId: number, formId: number | null) {
  const repEmail = sql<string>`lower(trim(${lpPagesTable.pageVariables}->>'rep_email'))`;
  return db
    .select({
      email: repEmail,
      pages: sql<number>`count(*)::int`,
      claimed: sql<number>`count(*) filter (where exists (select 1 from ${lpLeadsTable} l where l.page_id = ${sql.identifier("lp_pages")}.${sql.identifier("id")} and l.tenant_id = ${tenantId}))::int`,
      name: sql<string | null>`max(${lpPagesTable.pageVariables}->>'rep_name')`,
    })
    .from(lpPagesTable)
    .where(and(giftPageFilter(tenantId, formId), sql`coalesce(trim(${lpPagesTable.pageVariables}->>'rep_email'), '') <> ''`))
    .groupBy(repEmail);
}

async function giftActivityByRep(tenantId: number, formId: number | null): Promise<{ pages: Map<string, number>; claims: Array<{ repEmail: string }>; names: Map<string, string> }> {
  const rows = await giftActivityQuery(tenantId, formId);
  const pages = new Map<string, number>();
  const names = new Map<string, string>();
  const claims: Array<{ repEmail: string }> = [];
  for (const r of rows) {
    pages.set(r.email, r.pages);
    if (r.name) names.set(r.email, r.name);
    for (let i = 0; i < r.claimed; i++) claims.push({ repEmail: r.email });
  }
  return { pages, claims, names };
}

function nameFor(allocations: Map<string, { name: string }> | undefined, email: string): string {
  return allocations?.get(email)?.name || email;
}

function leftOf(balances: TierBalance[], tier: string): number {
  return balances.find((b) => b.tier === tier)?.left ?? 0;
}

router.get("/lp/gifts/my-allocation", limiter, async (req, res): Promise<void> => {
  res.set("Cache-Control", "no-store");
  const me = signedIn(req, res);
  if (!me) return;
  const email = String(req.query.email ?? me.email).trim().toLowerCase();
  if (!email.includes("@")) { res.status(400).json({ error: "email is required" }); return; }
  try {
    const { configured, summary, balances, formId } = await repBalance(me.tenantId, email);
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(lpPagesTable)
      .where(and(giftPageFilter(me.tenantId, formId), sql`lower(${lpPagesTable.pageVariables}->>'rep_email') = ${email}`));
    const sheet = formId ? await loadSheet(me.tenantId, formId) : null;
    const thanks = await db
      .select({ toEmail: lpGiftTransfersTable.toEmail, thanks: lpGiftTransfersTable.thanks, thankedAt: lpGiftTransfersTable.thankedAt })
      .from(lpGiftTransfersTable)
      .where(and(eq(lpGiftTransfersTable.tenantId, me.tenantId), sql`lower(${lpGiftTransfersTable.fromEmail}) = ${email}`, isNotNull(lpGiftTransfersTable.thanks)))
      .orderBy(desc(lpGiftTransfersTable.thankedAt))
      .limit(30);
    // One note per thank-you (a thanks covers every gift from that giver, so collapse repeats).
    const seen = new Set<string>();
    const notes = thanks.filter((t) => { const k = `${t.toEmail}|${t.thanks}`; if (seen.has(k)) return false; seen.add(k); return true; })
      .slice(0, 3)
      .map((t) => ({ from: nameFor(sheet?.allocations, t.toEmail.toLowerCase()), message: t.thanks, at: t.thankedAt }));
    const health = await giftSheetHealth(me.tenantId);
    if (await giftPileActive(me.tenantId)) {
      const pile = sheet ? sharedPile(sheet) : [];
      res.json({
        email, shared: true, configured: pile.some((t) => t.ordered > 0), sheetProblems: health.problems, sheetBackup: health.backup, linksSent: n,
        name: summary.name, pile, mine: summary.tiers.map((t) => ({ tier: t.tier, claimed: t.redeemed })),
      });
      return;
    }
    res.json({ email, configured, sheetProblems: health.problems, sheetBackup: health.backup, linksSent: n, allocated: summary.allocated, name: summary.name, tiers: balances, thanks: notes });
  } catch (err) {
    console.error("gift-exchange: allocation failed:", err);
    res.status(500).json({ error: "Couldn't load the gift allocation." });
  }
});

/**
 * Every gift claim stored in LP Studio (oldest first), with its page and the
 * Salesforce columns the sheet row carries: what the export and the sheet
 * fill-in both use. `since` limits it to claims from then on.
 */
async function savedClaimsForSheet(tenantId: number, since: Date | null, opts: { salesforce?: boolean } = {}): Promise<GiftClaimRow[]> {
  const rows = await db
    .select({
      leadId: lpLeadsTable.id, createdAt: lpLeadsTable.createdAt, fields: lpLeadsTable.fields,
      pageTitle: lpPagesTable.title, pageSlug: lpPagesTable.slug, pageVariables: lpPagesTable.pageVariables, variantName: lpVariantsTable.name,
    })
    .from(lpLeadsTable)
    .innerJoin(lpPagesTable, eq(lpPagesTable.id, lpLeadsTable.pageId))
    .leftJoin(lpVariantsTable, eq(lpVariantsTable.id, lpLeadsTable.variantId))
    .where(and(
      eq(lpLeadsTable.tenantId, tenantId),
      eq(lpPagesTable.tenantId, tenantId),
      eq(lpPagesTable.isTemplate, false),
      sql`${lpPagesTable.blocks}::text like '%"gift-form"%'`,
      ...(since ? [gte(lpLeadsTable.createdAt, since)] : []),
    ))
    .orderBy(asc(lpLeadsTable.createdAt))
    .limit(50_000);
  // Salesforce IDs as the sheet writes them: the submitted email, else the page's recipient email.
  const emailOf = (r: typeof rows[number]) =>
    normEmail((r.fields as Record<string, unknown> | null)?.Email) || normEmail((r.pageVariables as Record<string, unknown> | null)?.email);
  const sf = opts.salesforce === false ? new Map() : await lookupSfdcByEmails(tenantId, rows.map(emailOf)).catch((err) => {
    console.error("gift-exchange: claims salesforce lookup failed:", err);
    return new Map();
  });
  return rows.map((r) => {
    const email = emailOf(r);
    return {
      leadId: r.leadId, submittedAt: r.createdAt, pageTitle: r.pageTitle ?? "", pageSlug: r.pageSlug ?? "", variantName: r.variantName ?? "",
      fields: (r.fields ?? {}) as Record<string, unknown>,
      sf: sfSheetColumns(email ? sf.get(email) ?? null : null),
    };
  });
}

/**
 * Every gift claim stored in LP Studio, as a CSV shaped like the gifting
 * sheet's orders tab: the backup when the sheet is wrong or was disconnected.
 * Claims carry recipients' addresses, so it needs the Forms & Leads permission.
 * `since` (a date) limits it to claims from then on, to fill a gap.
 */
router.get("/lp/gifts/claims/export", limiter, requirePermission("forms_leads"), async (req, res): Promise<void> => {
  res.set("Cache-Control", "no-store");
  const me = signedIn(req, res);
  if (!me) return;
  const sinceRaw = typeof req.query.since === "string" ? req.query.since.trim() : "";
  const since = sinceRaw ? new Date(sinceRaw) : null;
  if (since && Number.isNaN(since.getTime())) { res.status(400).json({ error: "since must be a date, like 2026-12-01" }); return; }
  try {
    const csv = giftClaimsCsv(await savedClaimsForSheet(me.tenantId, since));
    const day = new Date().toISOString().slice(0, 10);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="gift-claims-${day}.csv"`);
    res.send(csv);
  } catch (err) {
    console.error("gift-exchange: claims export failed:", err);
    res.status(500).json({ error: "Couldn't export gift claims." });
  }
});

/**
 * Bring the gifting sheet (and its backup sheet) up to date: add every claim
 * LP Studio has that the claims tab is missing, matched by the gift page's
 * slug anywhere on the tab, and rewrite the Gifting Landing Pages tab. Rows
 * already on the sheet are never touched, so typed ship dates stay. Puts the
 * header row back first if it was deleted. Forms & Leads permission.
 */
const sheetSyncRunning = new Set<number>();
router.post("/lp/gifts/claims/sync-sheet", limiter, requirePermission("forms_leads"), async (req, res): Promise<void> => {
  const me = signedIn(req, res);
  if (!me) return;
  // Two runs at once would each see the same claims missing and add them twice.
  if (sheetSyncRunning.has(me.tenantId)) { res.status(409).json({ error: "The gifting sheet is already being updated. Try again in a minute." }); return; }
  sheetSyncRunning.add(me.tenantId);
  try {
    const formId = await giftSourceFormId(me.tenantId);
    const sheets = formId ? await giftSheetConfigs(me.tenantId, formId) : null;
    if (!sheets) { res.status(400).json({ error: "The gift form isn't connected to a Google Sheet. Set its Sheet ID in Forms & Leads first." }); return; }
    const claims = await savedClaimsForSheet(me.tenantId, null);
    const result: Array<{ sheet: "main" | "backup"; added: number; error?: string }> = [];
    for (const [which, cfg] of [["main", sheets.main], ["backup", sheets.backup]] as const) {
      if (!cfg) continue;
      try {
        const tab = cfg.tabName || "Leads";
        // Only a tab that doesn't exist yet reads as empty. Any other read
        // failure stops here: treating it as an empty tab would add every
        // claim again on top of the rows already there.
        const values = await readTabValues(cfg, tab).catch((err) => {
          if (/unable to parse range/i.test(String((err as Error)?.message ?? err))) return [] as string[][];
          throw err;
        });
        const missing = claimsMissingFromTab(claims, values);
        await appendLeadRows(cfg, missing.map(claimAsLeadRow));
        result.push({ sheet: which, added: missing.length });
      } catch (err) {
        console.error(`gift-exchange: sheet fill-in failed (${which}):`, err);
        result.push({ sheet: which, added: 0, error: describeSheetReadError(err, cfg.tabName || "Leads") });
      }
    }
    let pagesError = "";
    const pages = await syncGiftPagesToSheet(me.tenantId, req).catch((err) => {
      console.error("gift-exchange: gift pages tab sync failed:", err);
      pagesError = describeSheetReadError(err, "Gifting Landing Pages");
      return null;
    });
    if (pages == null && !pagesError) pagesError = "No gift page's form is linked to a Google Sheet, so there was nowhere to write it.";
    invalidateGiftSheetCache(me.tenantId);
    res.json({ claims: claims.length, sheets: result, pages, ...(pagesError ? { pagesError } : {}) });
  } catch (err) {
    console.error("gift-exchange: sheet fill-in failed:", err);
    res.status(500).json({ error: "Couldn't update the gifting sheet." });
  } finally {
    sheetSyncRunning.delete(me.tenantId);
  }
});

router.get("/lp/gifts/exchange", limiter, async (req, res): Promise<void> => {
  res.set("Cache-Control", "no-store");
  const me = signedIn(req, res);
  if (!me) return;
  try {
    if (await giftPileActive(me.tenantId)) { res.json({ me: me.email, shared: true, balances: [], reps: [], toThank: [], posts: [] }); return; }
    const posts = await db
      .select()
      .from(lpGiftPostsTable)
      .where(and(eq(lpGiftPostsTable.tenantId, me.tenantId), eq(lpGiftPostsTable.status, "open")))
      .orderBy(desc(lpGiftPostsTable.createdAt))
      .limit(200);
    const { balances } = await repBalance(me.tenantId, me.email);
    const formId = await giftSourceFormId(me.tenantId);
    const sheet = formId ? await loadSheet(me.tenantId, formId) : null;
    const unthanked = await db
      .select({ fromEmail: lpGiftTransfersTable.fromEmail, tier: lpGiftTransfersTable.tier, qty: lpGiftTransfersTable.qty })
      .from(lpGiftTransfersTable)
      .where(and(eq(lpGiftTransfersTable.tenantId, me.tenantId), sql`lower(${lpGiftTransfersTable.toEmail}) = ${me.email}`, isNull(lpGiftTransfersTable.thanks)));
    const byGiver = new Map<string, { giverEmail: string; giverName: string; gifts: Record<string, number> }>();
    for (const t of unthanked) {
      const g = t.fromEmail.toLowerCase();
      const row = byGiver.get(g) ?? { giverEmail: g, giverName: nameFor(sheet?.allocations, g), gifts: {} };
      row.gifts[t.tier] = (row.gifts[t.tier] ?? 0) + t.qty;
      byGiver.set(g, row);
    }
    const reps = [...(sheet?.allocations?.values() ?? [])]
      .filter((r) => r.email !== me.email)
      .map((r) => ({ email: r.email, name: r.name }))
      .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email));
    res.json({
      me: me.email,
      balances,
      reps,
      toThank: [...byGiver.values()],
      posts: posts.map((p) => ({ id: p.id, kind: p.kind, repEmail: p.repEmail, repName: p.repName, tier: p.tier, qty: p.qty, remaining: p.remaining, note: p.note, createdAt: p.createdAt, mine: p.repEmail.toLowerCase() === me.email })),
    });
  } catch (err) {
    console.error("gift-exchange: list failed:", err);
    res.status(500).json({ error: "Couldn't load gift posts." });
  }
});

/**
 * Both gift leaderboards, on their own so nothing else on the Trade gifts
 * tab can stop them loading. Built from LP Studio's own pages and claims;
 * the sheet only lends rep names, and is skipped if it can't be read.
 */
router.get("/lp/gifts/leaderboard", limiter, async (req, res): Promise<void> => {
  res.set("Cache-Control", "no-store");
  const me = signedIn(req, res);
  if (!me) return;
  try {
    const formId = await giftSourceFormId(me.tenantId);
    const sheet = formId ? await loadSheet(me.tenantId, formId).catch(() => null) : null;
    const activity = await giftActivityByRep(me.tenantId, formId);
    const names = leaderNames(activity.names, sheet?.allocations);
    const board = claimLeaderboard(activity.pages, activity.claims, names);
    const myRank = board.findIndex((r) => r.email === me.email);
    const countBoard = claimCountLeaderboard(activity.pages, activity.claims, names);
    const myCountRank = countBoard.findIndex((r) => r.email === me.email);
    res.json({
      leaderboard: { top: board.slice(0, 10).map(({ email, ...r }) => ({ ...r, me: email === me.email })), myRank: myRank >= 0 ? myRank + 1 : null, mine: myRank >= 0 ? board[myRank] : null, ranked: board.length, minPages: 5 },
      mostClaimed: { top: countBoard.slice(0, 10).map(({ email, ...r }) => ({ ...r, me: email === me.email })), myRank: myCountRank >= 0 ? myCountRank + 1 : null, mine: myCountRank >= 0 ? countBoard[myCountRank] : null, ranked: countBoard.length, minPages: 0 },
    });
  } catch (err) {
    console.error("gift-exchange: leaderboard failed:", err);
    res.status(500).json({ error: "Couldn't load the leaderboards." });
  }
});

router.post("/lp/gifts/exchange/posts", limiter, async (req, res): Promise<void> => {
  const me = signedIn(req, res);
  if (!me) return;
  const input = parsePostInput(req.body);
  if ("error" in input) { res.status(400).json({ error: input.error }); return; }
  if (await refuseIfShared(me.tenantId, res)) return;
  try {
    const out = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_NS}, ${me.tenantId})`);
      const { summary, balances } = await repBalance(me.tenantId, me.email, { tx });
      const filled: Array<{ postId: number; from: string; name: string; take: number }> = [];
      let qty = input.qty;
      if (input.kind === "offer") {
        const free = availableToOffer(balances, await openOffers(me.tenantId, tx), me.email, input.tier);
        if (free < input.qty) throw new HttpError(409, free === 0 ? `You don't have any ${TIER_LABEL[input.tier]} gifts free to give.` : `You only have ${free} ${TIER_LABEL[input.tier]} gift${free === 1 ? "" : "s"} free to give.`);
      } else {
        // A request takes what it can from the pile first; only the rest is posted.
        const pile = await tx.select().from(lpGiftPostsTable)
          .where(and(eq(lpGiftPostsTable.tenantId, me.tenantId), eq(lpGiftPostsTable.status, "open"), eq(lpGiftPostsTable.kind, "offer"), eq(lpGiftPostsTable.tier, input.tier)))
          .orderBy(asc(lpGiftPostsTable.createdAt));
        const giverLeft = new Map<string, number>();
        let fresh = true;
        for (const o of pile) {
          const g = o.repEmail.toLowerCase();
          if (g === me.email || giverLeft.has(g)) continue;
          giverLeft.set(g, leftOf((await repBalance(me.tenantId, g, { fresh, tx })).balances, input.tier));
          fresh = false;
        }
        const plan = planPileFill(pile, me.email, input.qty, giverLeft);
        for (const id of plan.exhausted) await tx.update(lpGiftPostsTable).set({ status: "cancelled", updatedAt: new Date() }).where(eq(lpGiftPostsTable.id, id));
        for (const t of plan.takes) {
          const o = pile.find((p) => p.id === t.postId)!;
          await tx.insert(lpGiftTransfersTable).values({ tenantId: me.tenantId, postId: o.id, fromEmail: t.from, toEmail: me.email, tier: o.tier, qty: t.take, note: o.note });
          const remaining = o.remaining - t.take;
          await tx.update(lpGiftPostsTable).set({ remaining, status: remaining === 0 ? "done" : "open", updatedAt: new Date() }).where(eq(lpGiftPostsTable.id, o.id));
          filled.push({ postId: o.id, from: t.from, name: o.repName || t.from, take: t.take });
        }
        qty = plan.stillNeeded;
      }
      let id: number | null = null;
      if (qty > 0) {
        const [row] = await tx.insert(lpGiftPostsTable).values({
          tenantId: me.tenantId, kind: input.kind, repEmail: me.email, repName: summary.name, tier: input.tier, qty, remaining: qty, note: input.note,
        }).returning({ id: lpGiftPostsTable.id });
        id = row.id;
      }
      return { id, filled, posted: qty };
    });
    res.status(201).json({ id: out.id, posted: out.posted, filled: out.filled.map((f) => ({ name: f.name, qty: f.take })) });
    for (const f of out.filled) void mirrorToSheet(me.tenantId, { from: f.from, to: me.email, tier: input.tier, qty: f.take, post: `#${f.postId} offer (filled a request)`, note: input.note });
  } catch (err) {
    if (err instanceof HttpError) { res.status(err.status).json({ error: err.message }); return; }
    console.error("gift-exchange: post failed:", err);
    res.status(500).json({ error: "Couldn't post that." });
  }
});

router.post("/lp/gifts/exchange/drop-all", limiter, async (req, res): Promise<void> => {
  const me = signedIn(req, res);
  if (!me) return;
  const note = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 280) : "";
  if (await refuseIfShared(me.tenantId, res)) return;
  try {
    const dropped = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_NS}, ${me.tenantId})`);
      const { summary, balances } = await repBalance(me.tenantId, me.email, { fresh: true, tx });
      const plan = dropAllPlan(balances, await openOffers(me.tenantId, tx), me.email);
      if (!plan.length) throw new HttpError(409, "You don't have any free gifts to drop.");
      for (const t of plan) {
        await tx.insert(lpGiftPostsTable).values({ tenantId: me.tenantId, kind: "offer", repEmail: me.email, repName: summary.name, tier: t.tier, qty: t.qty, remaining: t.qty, note });
      }
      return plan;
    });
    res.status(201).json({ dropped });
  } catch (err) {
    if (err instanceof HttpError) { res.status(err.status).json({ error: err.message }); return; }
    console.error("gift-exchange: drop-all failed:", err);
    res.status(500).json({ error: "Couldn't drop your gifts." });
  }
});

router.post("/lp/gifts/exchange/posts/:id/act", limiter, async (req, res): Promise<void> => {
  const me = signedIn(req, res);
  if (!me) return;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: "Bad post id" }); return; }
  if (await refuseIfShared(me.tenantId, res)) return;
  try {
    const done = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_NS}, ${me.tenantId})`);
      const [post] = await tx.select().from(lpGiftPostsTable).where(and(eq(lpGiftPostsTable.tenantId, me.tenantId), eq(lpGiftPostsTable.id, id)));
      if (!post || post.status !== "open" || post.remaining < 1) throw new HttpError(409, "That post is already closed.");
      const move = transferForAction(post, me.email);
      if ("error" in move) throw new HttpError(400, move.error);
      // The giver's balance, with recipient claims read fresh from the sheet.
      const want = Math.max(1, Math.min(Number.isInteger(Number(req.body?.qty)) ? Number(req.body.qty) : 1, post.remaining, 50));
      const { balances } = await repBalance(me.tenantId, move.from, { fresh: true, tx });
      const has = leftOf(balances, post.tier);
      if (has < 1) {
        if (post.kind === "offer") {
          await tx.update(lpGiftPostsTable).set({ status: "cancelled", updatedAt: new Date() }).where(eq(lpGiftPostsTable.id, post.id));
          throw new HttpError(409, `${post.repName || post.repEmail} has no ${TIER_LABEL[post.tier as GiftTierKey] ?? post.tier} gifts left, so this post is closed.`);
        }
        throw new HttpError(409, `You don't have any ${TIER_LABEL[post.tier as GiftTierKey] ?? post.tier} gifts left to give.`);
      }
      const n = Math.min(want, has);
      await tx.insert(lpGiftTransfersTable).values({ tenantId: me.tenantId, postId: post.id, fromEmail: move.from, toEmail: move.to, tier: post.tier, qty: n, note: post.note });
      const remaining = post.remaining - n;
      await tx.update(lpGiftPostsTable).set({ remaining, status: remaining === 0 ? "done" : "open", updatedAt: new Date() }).where(eq(lpGiftPostsTable.id, post.id));
      return { post, move, remaining, n };
    });
    res.json({ ok: true, remaining: done.remaining, moved: done.n });
    // Mirror to the sheet after responding; the DB is the record, so a failure only logs.
    void mirrorToSheet(me.tenantId, { from: done.move.from, to: done.move.to, tier: done.post.tier, qty: done.n, post: `#${done.post.id} ${done.post.kind}`, note: done.post.note });
  } catch (err) {
    if (err instanceof HttpError) { res.status(err.status).json({ error: err.message }); return; }
    console.error("gift-exchange: act failed:", err);
    res.status(500).json({ error: "Couldn't move that gift." });
  }
});

/** Best-effort copy of a move to the sheet's Transfers tab; the DB is the record. */
async function mirrorToSheet(tenantId: number, row: { from: string; to: string; tier: string; qty: number; post: string; note: string }): Promise<void> {
  try {
    const formId = await giftSourceFormId(tenantId);
    const sheets = formId ? await giftSheetConfigs(tenantId, formId) : null;
    if (!sheets) return;
    const values = [new Date().toISOString(), row.from, row.to, TIER_LABEL[row.tier as GiftTierKey] ?? row.tier, row.qty, row.post, row.note];
    await writeToSheets(sheets.main, sheets.backup, (c) => appendRowToTab(c, TRANSFERS_TAB, TRANSFERS_HEADER, values), "Transfers row");
  } catch (err) {
    console.error("gift-exchange: Transfers tab append failed:", err);
  }
}

router.post("/lp/gifts/exchange/send", limiter, async (req, res): Promise<void> => {
  const me = signedIn(req, res);
  if (!me) return;
  const input = parseSendInput(req.body, me.email);
  if ("error" in input) { res.status(400).json({ error: input.error }); return; }
  if (await refuseIfShared(me.tenantId, res)) return;
  try {
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_NS}, ${me.tenantId})`);
      const { balances, formId } = await repBalance(me.tenantId, me.email, { fresh: true, tx });
      const sheet = formId ? await loadSheet(me.tenantId, formId) : null;
      if (!sheet?.allocations?.has(input.toEmail)) throw new HttpError(400, "That person isn't on the gifting sheet's Allocations tab.");
      const free = availableToOffer(balances, await openOffers(me.tenantId, tx), me.email, input.tier);
      if (free < input.qty) throw new HttpError(409, free === 0 ? `You don't have any ${TIER_LABEL[input.tier]} gifts free to give.` : `You only have ${free} ${TIER_LABEL[input.tier]} gift${free === 1 ? "" : "s"} free to give.`);
      await tx.insert(lpGiftTransfersTable).values({ tenantId: me.tenantId, postId: null, fromEmail: me.email, toEmail: input.toEmail, tier: input.tier, qty: input.qty, note: input.note });
    });
    res.json({ ok: true });
    void mirrorToSheet(me.tenantId, { from: me.email, to: input.toEmail, tier: input.tier, qty: input.qty, post: "direct", note: input.note });
  } catch (err) {
    if (err instanceof HttpError) { res.status(err.status).json({ error: err.message }); return; }
    console.error("gift-exchange: send failed:", err);
    res.status(500).json({ error: "Couldn't give those gifts." });
  }
});

router.get("/lp/gifts/pile-setting", limiter, async (req, res): Promise<void> => {
  res.set("Cache-Control", "no-store");
  const me = signedIn(req, res);
  if (!me) return;
  try {
    const setting = await loadGiftPileSetting(me.tenantId);
    res.json({ ...setting, active: pileActive(setting), canEdit: !!req.authUser?.isAdmin });
  } catch (err) {
    console.error("gift-exchange: pile setting failed:", err);
    res.status(500).json({ error: "Couldn't load the shared pile setting." });
  }
});

router.put("/lp/gifts/pile-setting", limiter, async (req, res): Promise<void> => {
  const me = signedIn(req, res);
  if (!me) return;
  if (!req.authUser?.isAdmin) { res.status(403).json({ error: "Only workspace admins can change the shared pile." }); return; }
  const patch = parseGiftPilePatch(req.body);
  if ("error" in patch) { res.status(400).json({ error: patch.error }); return; }
  try {
    const setting = await saveGiftPileSetting(me.tenantId, patch, me.email);
    res.json({ ...setting, active: pileActive(setting), canEdit: true });
  } catch (err) {
    console.error("gift-exchange: pile setting save failed:", err);
    res.status(500).json({ error: "Couldn't save the shared pile setting." });
  }
});

const INVENTORY_TAB = "Inventory";

/**
 * Stock per gift for admins, read fresh from the Inventory tab (the one place
 * quantities live), with claims counted the way the gift pages count them.
 */
router.get("/lp/gifts/stock", limiter, async (req, res): Promise<void> => {
  res.set("Cache-Control", "no-store");
  const me = signedIn(req, res);
  if (!me) return;
  if (!req.authUser?.isAdmin) { res.status(403).json({ error: "Only workspace admins can see gift stock." }); return; }
  try {
    const formId = await giftSourceFormId(me.tenantId);
    const sheets = formId ? await giftSheetConfigs(me.tenantId, formId) : null;
    if (!formId || !sheets) { res.json({ gifts: [], problem: "The gift form isn't connected to a Google Sheet, so there's no stock to show." }); return; }
    const { rows, orderedCol } = stockRows(await readTabValues(sheets.main, INVENTORY_TAB));
    const data = await loadSheet(me.tenantId, formId, true);
    const gifts = rows.map((r) => {
      const claimed = data?.claimed.get(giftKey(r.name)) ?? 0;
      return { name: r.name, tier: r.tier, ordered: r.ordered, claimed, left: Math.max(0, r.ordered - claimed) };
    });
    res.json({ gifts, ...(orderedCol < 0 || !rows.length ? { problem: `The sheet's "${INVENTORY_TAB}" tab needs "Gift name", "Ordered" and "Tier" columns to list stock here.` } : {}) });
  } catch (err) {
    console.error("gift-exchange: stock failed:", err);
    res.json({ gifts: [], problem: describeSheetReadError(err, INVENTORY_TAB) });
  }
});

/** Set one gift's Ordered cell on a sheet's Inventory tab; false when the gift isn't on it. */
async function writeOrdered(cfg: SheetsConfig, gift: string, ordered: number): Promise<boolean> {
  const { rows, orderedCol } = stockRows(await readTabValues(cfg, INVENTORY_TAB));
  const row = rows.find((r) => giftKey(r.name) === giftKey(gift));
  if (!row || orderedCol < 0) return false;
  await writeCells(cfg, INVENTORY_TAB, [{ row: row.row, col: orderedCol, value: ordered }]);
  return true;
}

router.post("/lp/gifts/stock", limiter, async (req, res): Promise<void> => {
  const me = signedIn(req, res);
  if (!me) return;
  if (!req.authUser?.isAdmin) { res.status(403).json({ error: "Only workspace admins can change gift stock." }); return; }
  const input = parseRestock(req.body);
  if ("error" in input) { res.status(400).json({ error: input.error }); return; }
  try {
    const formId = await giftSourceFormId(me.tenantId);
    const sheets = formId ? await giftSheetConfigs(me.tenantId, formId) : null;
    if (!sheets) { res.status(400).json({ error: "The gift form isn't connected to a Google Sheet." }); return; }
    // Read the quantity right before writing, so the add lands on what the sheet says now.
    const { rows } = stockRows(await readTabValues(sheets.main, INVENTORY_TAB));
    const row = rows.find((r) => giftKey(r.name) === giftKey(input.gift));
    if (!row) { res.status(404).json({ error: `"${input.gift}" isn't on the sheet's ${INVENTORY_TAB} tab.` }); return; }
    const ordered = row.ordered + input.add;
    if (ordered < 0) { res.status(400).json({ error: `That would take ${row.name} below zero (it has ${row.ordered}).` }); return; }
    await writeToSheets(sheets.main, sheets.backup, async (cfg) => { await writeOrdered(cfg, row.name, ordered); }, "Inventory quantity");
    invalidateGiftSheetCache(me.tenantId);
    console.log(`gift-exchange: ${me.email} changed "${row.name}" ordered ${row.ordered} -> ${ordered} (tenant ${me.tenantId})`);
    res.json({ ok: true, name: row.name, ordered });
  } catch (err) {
    console.error("gift-exchange: restock failed:", err);
    res.status(502).json({ error: describeSheetReadError(err, INVENTORY_TAB) });
  }
});

router.post("/lp/gifts/exchange/thanks", limiter, async (req, res): Promise<void> => {
  const me = signedIn(req, res);
  if (!me) return;
  const input = parseThanks(req.body);
  if ("error" in input) { res.status(400).json({ error: input.error }); return; }
  try {
    const updated = await db
      .update(lpGiftTransfersTable)
      .set({ thanks: input.message, thankedAt: new Date() })
      .where(and(
        eq(lpGiftTransfersTable.tenantId, me.tenantId),
        sql`lower(${lpGiftTransfersTable.toEmail}) = ${me.email}`,
        sql`lower(${lpGiftTransfersTable.fromEmail}) = ${input.giverEmail}`,
        isNull(lpGiftTransfersTable.thanks),
      ))
      .returning({ id: lpGiftTransfersTable.id });
    if (!updated.length) { res.status(404).json({ error: "Nothing from that rep left to thank them for." }); return; }
    res.json({ ok: true });
  } catch (err) {
    console.error("gift-exchange: thanks failed:", err);
    res.status(500).json({ error: "Couldn't send your thanks." });
  }
});

router.delete("/lp/gifts/exchange/posts/:id", limiter, async (req, res): Promise<void> => {
  const me = signedIn(req, res);
  if (!me) return;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: "Bad post id" }); return; }
  try {
    const updated = await db
      .update(lpGiftPostsTable)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(and(eq(lpGiftPostsTable.tenantId, me.tenantId), eq(lpGiftPostsTable.id, id), eq(lpGiftPostsTable.status, "open"), sql`lower(${lpGiftPostsTable.repEmail}) = ${me.email}`))
      .returning({ id: lpGiftPostsTable.id });
    if (!updated.length) { res.status(404).json({ error: "That post isn't yours or is already closed." }); return; }
    res.json({ ok: true });
  } catch (err) {
    console.error("gift-exchange: cancel failed:", err);
    res.status(500).json({ error: "Couldn't remove that post." });
  }
});

export const GIFTING_URL = "https://app.lpstudio.ai/sales/gifting";

/** Claims this recent may still be on their way to the sheet; the missing-claims check leaves them out. */
const CLAIM_SETTLE_MS = 15 * 60_000;

/**
 * What the Slack alert check looks at for a tenant: why the gifting sheet
 * isn't working (the same list the gifting page shows), claims saved in LP
 * Studio that never reached the claims tab, and gifts running low or sold
 * out. Null for a tenant with no holiday gifting set up.
 */
export async function giftAlertInputs(tenantId: number, now = new Date()): Promise<{ problems: string[]; backup: string[]; low: Array<{ name: string; left: number }> } | null> {
  const formId = await giftSourceFormId(tenantId);
  const health = await giftSheetHealth(tenantId);
  if (!formId && !health.problems.length) return null;
  const problems = [...health.problems];
  let low: Array<{ name: string; left: number }> = [];
  if (formId) {
    // Claims LP Studio has that the main sheet's claims tab doesn't: a write
    // that failed, or rows deleted on the sheet. Only when the tab reads properly.
    try {
      const sheets = await giftSheetConfigs(tenantId, formId);
      if (sheets) {
        const tab = sheets.main.tabName || "Leads";
        const values = await readTabValues(sheets.main, tab);
        if (ordersTabUsable(values)) {
          const settled = (await savedClaimsForSheet(tenantId, null, { salesforce: false })).filter((c) => c.submittedAt.getTime() < now.getTime() - CLAIM_SETTLE_MS);
          const n = claimsMissingFromTab(settled, values).length;
          if (n) problems.push(`${n} gift claim${n === 1 ? "" : "s"} saved in LP Studio ${n === 1 ? "isn't" : "aren't"} on the "${tab}" tab. Use My gift pages → All gift claims → Update gifting sheet to add ${n === 1 ? "it" : "them"}.`);
        }
      }
    } catch (err) {
      console.error("gift-exchange: missing-claims check failed:", err);
    }
    const sheet = await loadSheet(tenantId, formId).catch(() => null);
    if (sheet) {
      const display = new Map<string, string>();
      for (const o of sheet.orders) display.set(giftKey(o.gift), o.gift.trim());
      const gifts = [...sheet.stock].filter(([name, ordered]) => ordered > 0 && sheet.tiers?.get(name)).map(([name, ordered]) => ({ name, ordered, claimed: sheet.claimed.get(name) ?? 0 }));
      low = runningLowGifts(gifts).map((g) => ({ ...g, name: display.get(g.name) ?? g.name }));
    }
  }
  return { problems, backup: health.backup, low };
}

/**
 * The daily Slack summary for a tenant (lib/gifting-digest.ts builds the
 * message): claims and gift pages since `since`, campaign totals, open posts,
 * both leaderboards and gifts running low. Null on a day with no activity
 * unless `force` (the settings page's "Send now").
 */
export async function giftingDigestFor(tenantId: number, opts: { now: Date; since: Date; force?: boolean }) {
  const formId = await giftSourceFormId(tenantId);
  const sheet = formId ? await loadSheet(tenantId, formId, true) : null;
  if (!sheet) return null;
  const tierOf = (gift: string): GiftTierKey | undefined => sheet.tiers?.get(giftKey(gift));
  const claimedInWindow: Record<GiftTierKey, number> = { premium: 0, mid: 0, swag: 0 };
  for (const o of sheet.orders) {
    const at = Date.parse(o.timestamp ?? "");
    const t = tierOf(o.gift);
    if (t && Number.isFinite(at) && at >= opts.since.getTime() && at < opts.now.getTime()) claimedInWindow[t] += 1;
  }
  const totals: Record<GiftTierKey, { claimed: number; ordered: number }> = { premium: { claimed: 0, ordered: 0 }, mid: { claimed: 0, ordered: 0 }, swag: { claimed: 0, ordered: 0 } };
  const gifts: Array<{ name: string; ordered: number; claimed: number }> = [];
  for (const [name, ordered] of sheet.stock) {
    const t = sheet.tiers?.get(name);
    if (!t || ordered <= 0) continue;
    const claimed = sheet.claimed.get(name) ?? 0;
    totals[t].ordered += ordered;
    totals[t].claimed += claimed;
    gifts.push({ name, ordered, claimed });
  }
  // Inventory keys are lowercased; show the sheet's own spelling from the order rows when we have one.
  const display = new Map<string, string>();
  for (const o of sheet.orders) display.set(giftKey(o.gift), o.gift.trim());
  const [{ pages }] = await db.select({ pages: sql<number>`count(*)::int` }).from(lpPagesTable)
    .where(and(giftPageFilter(tenantId, formId), gte(lpPagesTable.createdAt, opts.since), sql`${lpPagesTable.createdAt} < ${opts.now}`));
  const [{ moves }] = await db.select({ moves: sql<number>`count(*)::int` }).from(lpGiftTransfersTable)
    .where(and(eq(lpGiftTransfersTable.tenantId, tenantId), gte(lpGiftTransfersTable.createdAt, opts.since)));
  const [{ posts }] = await db.select({ posts: sql<number>`count(*)::int` }).from(lpGiftPostsTable)
    .where(and(eq(lpGiftPostsTable.tenantId, tenantId), gte(lpGiftPostsTable.createdAt, opts.since)));
  const open = await db.select().from(lpGiftPostsTable)
    .where(and(eq(lpGiftPostsTable.tenantId, tenantId), eq(lpGiftPostsTable.status, "open")))
    .orderBy(asc(lpGiftPostsTable.createdAt));
  // With one shared pile there are no posts to trade, so those lines are left out.
  const shared = await giftPileActive(tenantId, opts.now);
  const asRow = (p: typeof open[number]) => ({ name: p.repName || nameFor(sheet.allocations, p.repEmail.toLowerCase()), tier: p.tier as GiftTierKey, remaining: p.remaining });
  const activity = await giftActivityByRep(tenantId, formId);
  const leaderNamesMap = leaderNames(activity.names, sheet.allocations);
  return buildGiftingDigest({
    now: opts.now,
    claimedInWindow,
    pagesInWindow: pages,
    exchangeActivity: moves + posts,
    totals,
    offers: shared ? [] : open.filter((p) => p.kind === "offer").map(asRow),
    requests: shared ? [] : open.filter((p) => p.kind === "request").map(asRow),
    mostClaimed: claimCountLeaderboard(activity.pages, activity.claims, leaderNamesMap).slice(0, 3).map((r) => ({ name: r.name, claimed: r.claimed })),
    bestRate: claimLeaderboard(activity.pages, activity.claims, leaderNamesMap).slice(0, 3).map((r) => ({ name: r.name, rate: r.rate })),
    runningLow: runningLowGifts(gifts).map((g) => ({ ...g, name: display.get(g.name) ?? g.name })),
    appUrl: GIFTING_URL,
  }, { force: opts.force });
}

export default router;
