// Programmatic Pages — DTR variables from real pages + bulk cloning
import { Router } from "express";
import { tenantPagesWhere } from "../../lib/pagePrivacy";
import { db } from "@workspace/db";
import { lpPagesTable, salesAccountsTable } from "@workspace/db";
import { eq, and, inArray, sql } from "drizzle-orm";
import { campaignGiftPages, listGiftPages, syncGiftPagesToSheet, syncGiftPagesToSheetSoon, syncGiftPagesToSheetThrottled, GIFT_SOURCE_SLUGS } from "../../lib/giftPagesSheet";
import { getTenantId } from "../../middleware/requireAuth";
import { requirePlanFeature } from "../../middleware/requirePlanFeature";
import { userCanPublish } from "./pages";
import { generatePagesFromTemplate } from "../../lib/bulkGeneratePages";
import { marketoService } from "../../lib/marketo-service";
import { loadGiftRequests, saveGiftRequests, runGiftRequests, baselineRecipientAlerts, sheetIdFrom, sheetsAccount, SHOWN_REQUEST_TABS, SEND_VIA, MARKETO_KEYS, MARKETO_LIST_KEYS, type GiftRequestsConfig, type SendVia } from "../../lib/giftRequestsSheet";
import { REQUEST_TIERS, type RequestTier } from "../../lib/giftRequestRows";
import { existingGiftRecipients } from "../../lib/giftPagesSheetRows";
import { loadSheet } from "./gift-status";
import { sanitizeGiftProps } from "../../lib/sales/rep-directory";
import { triggerPublishedRender } from "../../lib/triggerPublishedRender";
import { getRequestHost } from "../../lib/requestHost";
import { getTenantOutboundOrigin } from "../../lib/tenantHosts";

const router = Router();

// Plan gate (Scale+) over the whole programmatic surface — list, DTR rules,
// templates, bulk-generate, preview. Published clones themselves are ordinary
// lp_pages and keep serving to visitors regardless of plan.
router.use("/lp/programmatic", requirePlanFeature("programmaticPages"));

// ─── DTR Rules ────────────────────────────────────────────────────
// DTR rules are stored in each page's `pageVariables` jsonb field.
// This endpoint reads from real pages.

// GET /lp/programmatic/pages — list pages with their DTR variables
router.get("/lp/programmatic/pages", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res);
    if (tenantId === null) return;

    const pages = await db
      .select({
        id: lpPagesTable.id,
        title: lpPagesTable.title,
        slug: lpPagesTable.slug,
        pageVariables: lpPagesTable.pageVariables,
        status: lpPagesTable.status,
      })
      .from(lpPagesTable)
      .where(tenantPagesWhere(req, tenantId))
      .orderBy(lpPagesTable.title);

    // Enrich with variable count
    const enriched = pages.map((p) => {
      const vars = (p.pageVariables && typeof p.pageVariables === "object" && !Array.isArray(p.pageVariables))
        ? p.pageVariables as Record<string, string>
        : {};
      return {
        id: p.id,
        title: p.title,
        slug: p.slug,
        status: p.status,
        variableCount: Object.keys(vars).length,
        variables: vars,
      };
    });

    res.json(enriched);
  } catch (err) {
    console.error("GET /lp/programmatic/pages error:", err);
    res.status(500).json({ error: "Failed to load pages" });
  }
});

// GET /lp/programmatic/dtr-rules/:pageId — get DTR variables for a specific page
router.get("/lp/programmatic/dtr-rules/:pageId", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res);
    if (tenantId === null) return;

    const pageId = parseInt(String(req.params.pageId), 10);
    if (isNaN(pageId)) {
      res.status(400).json({ error: "Invalid pageId" });
      return;
    }

    const [page] = await db
      .select({ id: lpPagesTable.id, title: lpPagesTable.title, slug: lpPagesTable.slug, pageVariables: lpPagesTable.pageVariables, blocks: lpPagesTable.blocks })
      .from(lpPagesTable)
      .where(and(tenantPagesWhere(req, tenantId), eq(lpPagesTable.id, pageId)));

    if (!page) {
      res.status(404).json({ error: "Page not found" });
      return;
    }

    const vars = (page.pageVariables && typeof page.pageVariables === "object" && !Array.isArray(page.pageVariables))
      ? page.pageVariables as Record<string, string>
      : {};

    // Also scan blocks for {{token}} usage
    const blocksStr = JSON.stringify(page.blocks || []);
    const tokenRegex = /\{\{([^{}|]+?)(?:\|([^{}]*?))?\}\}/g;
    const tokensInBlocks = new Set<string>();
    let match;
    while ((match = tokenRegex.exec(blocksStr)) !== null) {
      tokensInBlocks.add(match[1].trim().toLowerCase());
    }

    // Build rules list combining declared variables + detected tokens
    const rules: Array<{ variable: string; defaultValue: string; source: string; inBlocks: boolean }> = [];

    // Add declared page variables. Internal keys (e.g. __linkedFormStyle,
    // persisted by the editor into the same jsonb) are NOT user variables —
    // they stay out of the rules list and are preserved separately on PUT.
    for (const [key, val] of Object.entries(vars)) {
      if (key.startsWith("__")) continue;
      rules.push({ variable: key, defaultValue: val, source: "page_variable", inBlocks: tokensInBlocks.has(key.toLowerCase()) });
      tokensInBlocks.delete(key.toLowerCase());
    }

    // Add any tokens found in blocks but not declared as variables
    for (const token of tokensInBlocks) {
      rules.push({ variable: token, defaultValue: "", source: "detected_in_blocks", inBlocks: true });
    }

    res.json({
      pageId: page.id,
      pageTitle: page.title,
      pageSlug: page.slug,
      rules,
      tokenCount: rules.length,
    });
  } catch (err) {
    console.error("GET /lp/programmatic/dtr-rules/:pageId error:", err);
    res.status(500).json({ error: "Failed to load DTR rules" });
  }
});

// PUT /lp/programmatic/dtr-rules/:pageId — update page variables
router.put("/lp/programmatic/dtr-rules/:pageId", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res);
    if (tenantId === null) return;

    const pageId = parseInt(String(req.params.pageId), 10);
    if (isNaN(pageId)) {
      res.status(400).json({ error: "Invalid pageId" });
      return;
    }

    const { variables } = req.body as { variables?: Record<string, string> };
    if (!variables || typeof variables !== "object") {
      res.status(400).json({ error: "variables must be an object" });
      return;
    }

    // The client rebuilds the variables map from the VISIBLE rules list, which
    // excludes internal `__` keys (e.g. __linkedFormStyle written by the
    // editor). Merge those back from the existing row so saving a programmatic
    // variable never silently wipes editor state stored in the same jsonb.
    const [existing] = await db
      .select({ pageVariables: lpPagesTable.pageVariables })
      .from(lpPagesTable)
      .where(and(tenantPagesWhere(req, tenantId), eq(lpPagesTable.id, pageId)));
    if (!existing) {
      res.status(404).json({ error: "Page not found" });
      return;
    }
    const existingVars = (existing.pageVariables && typeof existing.pageVariables === "object" && !Array.isArray(existing.pageVariables))
      ? existing.pageVariables as Record<string, string>
      : {};
    const internalVars = Object.fromEntries(
      Object.entries(existingVars).filter(([k]) => k.startsWith("__")),
    );
    const nextVars = { ...internalVars, ...variables };

    const [updated] = await db
      .update(lpPagesTable)
      .set({ pageVariables: nextVars })
      .where(and(tenantPagesWhere(req, tenantId), eq(lpPagesTable.id, pageId)))
      .returning({ id: lpPagesTable.id, pageVariables: lpPagesTable.pageVariables });

    if (!updated) {
      res.status(404).json({ error: "Page not found" });
      return;
    }

    res.json({ success: true, pageId: updated.id, variables: updated.pageVariables });
  } catch (err) {
    console.error("PUT /lp/programmatic/dtr-rules/:pageId error:", err);
    res.status(500).json({ error: "Failed to update DTR rules" });
  }
});

// ─── Bulk Generation ──────────────────────────────────────────────

// GET /lp/programmatic/templates — list pages marked as templates for bulk gen
router.get("/lp/programmatic/templates", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res);
    if (tenantId === null) return;

    const templates = await db
      .select({ id: lpPagesTable.id, title: lpPagesTable.title, slug: lpPagesTable.slug, templateLabel: lpPagesTable.templateLabel })
      .from(lpPagesTable)
      .where(and(tenantPagesWhere(req, tenantId), eq(lpPagesTable.isTemplate, true)));

    res.json(templates.map(t => ({ id: t.id, title: t.templateLabel || t.title, slug: t.slug })));
  } catch (err) {
    console.error("GET /lp/programmatic/templates error:", err);
    res.status(500).json({ error: "Failed to load templates" });
  }
});

// GET /lp/programmatic/gift-sources — the three designed gift pages the Sales
// Console gifting wizard builds from (by slug), with their gift-block props.
// The wizard restyles these (audience / layout / envelope) client-side, so
// editing a source page in the builder changes what the wizard produces.
router.get("/lp/programmatic/gift-sources", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res);
    if (tenantId === null) return;
    const out: Record<string, { pageId: number; title: string; blocks: Record<string, Record<string, unknown>> }> = {};
    for (const [tier, slug] of Object.entries(GIFT_SOURCE_SLUGS)) {
      const [page] = await db
        .select({ id: lpPagesTable.id, title: lpPagesTable.title, blocks: lpPagesTable.blocks })
        .from(lpPagesTable)
        .where(and(tenantPagesWhere(req, tenantId), eq(lpPagesTable.slug, slug)));
      if (!page) continue;
      const blocks: Record<string, Record<string, unknown>> = {};
      for (const b of Array.isArray(page.blocks) ? (page.blocks as Array<{ type?: string; props?: Record<string, unknown> }>) : []) {
        if (b?.type && b.props && !blocks[b.type]) blocks[b.type] = b.props;
      }
      out[tier] = { pageId: page.id, title: page.title, blocks };
    }
    res.json(out);
  } catch (err) {
    console.error("GET /lp/programmatic/gift-sources error:", err);
    res.status(500).json({ error: "Failed to load gift pages" });
  }
});

// GET /lp/programmatic/gift-accounts?q= — account typeahead for the gifting
// wizard: this workspace's accounts (name / display name / domain match),
// Salesforce-linked ones first, with their Salesforce Account ID.
router.get("/lp/programmatic/gift-accounts", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res);
    if (tenantId === null) return;
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
    const like = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    const rows = await db
      .select({ id: salesAccountsTable.id, name: salesAccountsTable.name, displayName: salesAccountsTable.displayName, domain: salesAccountsTable.domain, salesforceId: salesAccountsTable.salesforceId })
      .from(salesAccountsTable)
      .where(and(
        eq(salesAccountsTable.tenantId, tenantId),
        q ? sql`(${salesAccountsTable.name} ILIKE ${like} OR coalesce(${salesAccountsTable.displayName}, '') ILIKE ${like} OR coalesce(${salesAccountsTable.domain}, '') ILIKE ${like})` : sql`true`,
      ))
      .orderBy(sql`${salesAccountsTable.salesforceId} IS NULL`, sql`length(${salesAccountsTable.name})`, salesAccountsTable.name)
      .limit(15);
    res.json({ accounts: rows.map((r) => ({ id: r.id, name: (r.displayName ?? "").trim() || r.name, domain: r.domain ?? null, salesforceId: r.salesforceId ?? null })) });
  } catch (err) {
    console.error("GET /lp/programmatic/gift-accounts error:", err);
    res.status(500).json({ error: "Failed to search accounts" });
  }
});

// GET /lp/programmatic/gift-pages — every page the gifting wizard (or a gift
// bulk run) made for this tenant, newest first, with its status, who made it,
// how many orders came in and its private link. Source/template pages excluded.
router.get("/lp/programmatic/gift-pages", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res);
    if (tenantId === null) return;
    const origin = await getTenantOutboundOrigin(tenantId, req).catch(() => "");
    const rows = await listGiftPages(tenantId, origin);
    syncGiftPagesToSheetThrottled(tenantId, req); // keeps the tracking-sheet tab fresh without a button
    res.json(rows.map(({ formId: _f, sf, ...r }) => ({ ...r, sfContactId: sf?.sfContactId ?? "", sfAccountId: sf?.sfAccountId ?? "" })));
  } catch (err) {
    console.error("GET /lp/programmatic/gift-pages error:", err);
    res.status(500).json({ error: "Failed to load gift pages" });
  }
});

// POST /lp/programmatic/gift-pages/sync-sheet — rewrite the "Gifting Landing
// Pages" tab of the gifting tracking spreadsheet from the database.
router.post("/lp/programmatic/gift-pages/sync-sheet", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res);
    if (tenantId === null) return;
    const n = await syncGiftPagesToSheet(tenantId, req);
    if (n === null) { res.status(400).json({ error: "No gifting spreadsheet is connected (Google Sheets integration or the gift form's sheet is missing)." }); return; }
    res.json({ synced: n });
  } catch (err) {
    console.error("POST /lp/programmatic/gift-pages/sync-sheet error:", err);
    res.status(500).json({ error: "Couldn't update the spreadsheet." });
  }
});

// ─── Gift requests from a Google Sheet ────────────────────────────
// Reps mark people on a shared sheet; a background check (every 5 minutes, and
// "Check now") makes their gift pages and writes each link back on its row,
// and, when emailing is switched on, emails rows approved to send.
// See lib/giftRequestsSheet.ts.

async function giftRequestsView(tenantId: number, state: { config: GiftRequestsConfig; enabled: boolean }) {
  const { config: c, enabled } = state;
  const account = await sheetsAccount(tenantId).catch(() => null);
  return {
    enabled,
    sheetId: c.sheetId,
    sheetUrl: c.sheetId ? `https://docs.google.com/spreadsheets/d/${c.sheetId}/edit` : "",
    tabs: SHOWN_REQUEST_TABS,
    defaultTier: c.defaultTier,
    perRun: c.perRun,
    dayLimit: c.dayLimit,
    repDayLimit: c.repDayLimit,
    sendVia: c.sendVia,
    sendPerRun: c.sendPerRun,
    repAlerts: c.repAlerts,
    recipientAlerts: c.recipientAlerts,
    marketo: c.marketo,
    marketoConnected: !!(await marketoService.getFormSyncCredentials(tenantId).catch(() => null)),
    shareWith: account?.email ?? null,
    presets: Object.fromEntries(REQUEST_TIERS.map((t) => [t, c.presets[t] ? { gifts: c.presets[t]!.gifts, savedBy: c.presets[t]!.savedBy, savedAt: c.presets[t]!.savedAt } : null])),
    lastRun: c.lastRun,
  };
}

// GET /lp/programmatic/gift-requests — the setup and the last check.
router.get("/lp/programmatic/gift-requests", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res);
    if (tenantId === null) return;
    if (!req.authUser?.isAdmin) { res.status(403).json({ error: "Only workspace admins can set up sheet requests." }); return; }
    let state = await loadGiftRequests(tenantId);
    // Keep the site address links are built on current (the background check has no request to read it from).
    const origin = await getTenantOutboundOrigin(tenantId, req).catch(() => "");
    if (origin && origin !== state.config.origin && (state.config.sheetId || state.enabled)) state = await saveGiftRequests(tenantId, { origin });
    res.json(await giftRequestsView(tenantId, state));
  } catch (err) {
    console.error("GET /lp/programmatic/gift-requests error:", err);
    res.status(500).json({ error: "Couldn't load the sheet setup." });
  }
});

// PUT /lp/programmatic/gift-requests — link the sheet, switch the check on or
// off, set the tier used when a row leaves it blank. Workspace admins only
// (as are all the gift-requests routes): the check publishes the pages it makes.
router.put("/lp/programmatic/gift-requests", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res);
    if (tenantId === null) return;
    if (!req.authUser?.isAdmin) { res.status(403).json({ error: "Only workspace admins can set up sheet requests." }); return; }
    const body = (req.body ?? {}) as { sheetUrl?: unknown; enabled?: unknown; defaultTier?: unknown; sendEnabled?: unknown; sendVia?: unknown; marketo?: unknown; dayLimit?: unknown; repDayLimit?: unknown; repAlerts?: unknown; recipientAlerts?: unknown };
    const patch: Partial<GiftRequestsConfig> = {};
    if (typeof body.sheetUrl === "string") {
      const id = body.sheetUrl.trim() ? sheetIdFrom(body.sheetUrl) : "";
      if (body.sheetUrl.trim() && !id) { res.status(400).json({ error: "That doesn't look like a Google Sheets link." }); return; }
      patch.sheetId = id;
    }
    if (REQUEST_TIERS.includes(body.defaultTier as RequestTier)) patch.defaultTier = body.defaultTier as RequestTier;
    // A page loaded before the choice existed still sends the old on/off.
    if (typeof body.sendEnabled === "boolean") patch.sendVia = body.sendEnabled ? "email" : "off";
    if (SEND_VIA.includes(body.sendVia as SendVia)) patch.sendVia = body.sendVia as SendVia;
    if (typeof body.repAlerts === "boolean") patch.repAlerts = body.repAlerts;
    if (typeof body.recipientAlerts === "boolean") {
      // Turning it on: gifts already shipped or delivered are recorded as told first, so no customer gets old news.
      // If that can't be done (the sheet can't be read, say), it stays off.
      if (body.recipientAlerts && !(await loadGiftRequests(tenantId)).config.recipientAlerts) {
        try { await baselineRecipientAlerts(tenantId); }
        catch (err) {
          console.error("gift-requests: recipient alert baseline failed:", err);
          res.status(409).json({ error: "Couldn't read the gifting sheet to see what has already shipped, so recipient emails were left off. Try again." });
          return;
        }
      }
      patch.recipientAlerts = body.recipientAlerts;
    }
    if (body.marketo && typeof body.marketo === "object") {
      const m = body.marketo as Record<string, unknown>;
      const next = { ...(await loadGiftRequests(tenantId)).config.marketo };
      for (const k of MARKETO_KEYS) {
        if (typeof m[k] !== "string") continue;
        const v = (m[k] as string).trim();
        const isList = MARKETO_LIST_KEYS.includes(k);
        if (v && !(isList ? /^\d{1,12}$/ : /^[A-Za-z_][A-Za-z0-9_]{0,79}$/).test(v)) {
          res.status(400).json({ error: isList ? "The Marketo list ID is the number in the list's address." : `"${v.slice(0, 40)}" doesn't look like a Marketo field's API name (letters, numbers and underscores, no spaces).` });
          return;
        }
        next[k] = v;
      }
      patch.marketo = next;
    }
    for (const k of ["dayLimit", "repDayLimit"] as const) {
      if (body[k] === undefined) continue;
      const n = Number(body[k]);
      if (!Number.isInteger(n) || n < 1 || n > 5000) { res.status(400).json({ error: "Limits must be whole numbers from 1 to 5000." }); return; }
      patch[k] = n;
    }
    const origin = await getTenantOutboundOrigin(tenantId, req).catch(() => "");
    if (origin) patch.origin = origin;
    const now = await loadGiftRequests(tenantId);
    const sheetId = patch.sheetId ?? now.config.sheetId;
    const enabled = typeof body.enabled === "boolean" ? body.enabled && !!sheetId : now.enabled && !!sheetId;
    res.json(await giftRequestsView(tenantId, await saveGiftRequests(tenantId, patch, enabled)));
  } catch (err) {
    console.error("PUT /lp/programmatic/gift-requests error:", err);
    res.status(500).json({ error: "Couldn't save the sheet setup." });
  }
});

// PUT /lp/programmatic/gift-requests/presets/:tier — save the gifts and look
// the wizard is showing as what sheet requests for this tier get.
// Body: { templateId, customer, prospect, gifts: string[] } (customer /
// prospect are the wizard's gift props for each audience).
router.put("/lp/programmatic/gift-requests/presets/:tier", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res);
    if (tenantId === null) return;
    if (!req.authUser?.isAdmin) { res.status(403).json({ error: "Only workspace admins can set up sheet requests." }); return; }
    const tier = req.params.tier as RequestTier;
    if (!REQUEST_TIERS.includes(tier)) { res.status(400).json({ error: "Unknown gift tier." }); return; }
    const body = (req.body ?? {}) as { templateId?: unknown; customer?: unknown; prospect?: unknown; gifts?: unknown };
    const customer = sanitizeGiftProps(body.customer);
    const prospect = sanitizeGiftProps(body.prospect);
    const templateId = Number(body.templateId);
    if (!customer || !prospect || !Number.isInteger(templateId)) { res.status(400).json({ error: "The gift setup is incomplete." }); return; }
    const [source] = await db.select({ id: lpPagesTable.id }).from(lpPagesTable)
      .where(and(eq(lpPagesTable.tenantId, tenantId), eq(lpPagesTable.id, templateId), eq(lpPagesTable.slug, GIFT_SOURCE_SLUGS[tier])));
    if (!source) { res.status(400).json({ error: "That isn't this tier's gift page." }); return; }
    const now = await loadGiftRequests(tenantId);
    const presets = { ...now.config.presets, [tier]: {
      templateId, customer, prospect,
      gifts: Array.isArray(body.gifts) ? body.gifts.map(String).slice(0, 20) : [],
      savedBy: req.authUser?.email ?? null, savedAt: new Date().toISOString(),
    } };
    res.json(await giftRequestsView(tenantId, await saveGiftRequests(tenantId, { presets })));
  } catch (err) {
    console.error("PUT /lp/programmatic/gift-requests/presets error:", err);
    res.status(500).json({ error: "Couldn't save the gift setup." });
  }
});

// POST /lp/programmatic/gift-requests/run — check the sheet now.
router.post("/lp/programmatic/gift-requests/run", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res);
    if (tenantId === null) return;
    if (!req.authUser?.isAdmin) { res.status(403).json({ error: "Only workspace admins can set up sheet requests." }); return; }
    const origin = await getTenantOutboundOrigin(tenantId, req).catch(() => "");
    if (origin) await saveGiftRequests(tenantId, { origin });
    const run = await runGiftRequests(tenantId);
    if (!run) { res.status(409).json({ error: "A check is already running. Try again in a minute." }); return; }
    if (run.created) syncGiftPagesToSheetSoon(tenantId, req);
    res.json({ run, ...(await giftRequestsView(tenantId, await loadGiftRequests(tenantId))) });
  } catch (err) {
    console.error("POST /lp/programmatic/gift-requests/run error:", err);
    res.status(500).json({ error: "Couldn't check the sheet." });
  }
});

// POST /lp/programmatic/gift-recipients/check — which of these people already
// have a gift page in the campaign running now, and whether they've claimed.
// Body: { emails: string[] } (up to 1000). For the wizard's warning before a
// rep makes someone a second page.
router.post("/lp/programmatic/gift-recipients/check", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res);
    if (tenantId === null) return;
    const raw = Array.isArray((req.body as { emails?: unknown })?.emails) ? ((req.body as { emails: unknown[] }).emails) : [];
    const emails = [...new Set(raw.filter((e): e is string => typeof e === "string").map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@")))].slice(0, 1000);
    if (!emails.length) { res.json({ found: [] }); return; }
    const origin = await getTenantOutboundOrigin(tenantId, req).catch(() => "");
    const { pages, formIds } = await campaignGiftPages(tenantId, origin);
    const sheet = formIds.length ? await loadSheet(tenantId, formIds[0]).catch(() => null) : null;
    res.json({ found: existingGiftRecipients(emails, pages, sheet?.orders ?? []) });
  } catch (err) {
    console.error("POST /lp/programmatic/gift-recipients/check error:", err);
    res.status(500).json({ error: "Couldn't check for existing gift pages." });
  }
});

// POST /lp/programmatic/publish-pages — publish drafts a bulk run created.
// Body: { pageIds: number[] }. Tenant-scoped, non-template pages only, and only
// for users allowed to publish; same effect as bulk-generate with publish: true.
router.post("/lp/programmatic/publish-pages", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res);
    if (tenantId === null) return;
    if (!(await userCanPublish(req.authUser, tenantId))) {
      res.status(403).json({ error: "You don't have permission to publish pages." });
      return;
    }
    const ids = Array.isArray(req.body?.pageIds) ? (req.body.pageIds as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 500) : [];
    if (ids.length === 0) {
      res.status(400).json({ error: "pageIds[] is required" });
      return;
    }
    const updated = await db
      .update(lpPagesTable)
      .set({ status: "published" })
      .where(and(tenantPagesWhere(req, tenantId), eq(lpPagesTable.isTemplate, false), inArray(lpPagesTable.id, ids), eq(lpPagesTable.status, "draft")))
      .returning({ id: lpPagesTable.id });
    for (const p of updated) triggerPublishedRender({ pageId: p.id, requestHost: getRequestHost(req) });
    syncGiftPagesToSheetSoon(tenantId, req);
    res.json({ published: updated.map((p) => p.id) });
  } catch (err) {
    console.error("POST /lp/programmatic/publish-pages error:", err);
    res.status(500).json({ error: "Failed to publish pages" });
  }
});

// POST /lp/programmatic/bulk-generate — clone a template page N times with variable overrides
//
// Body: { templateId, rows: [{ slug, variables }], publish?, autoSuffix? }
//   - variables become the page's pageVariables (DTR defaults), so every
//     {{token}} in the template's blocks is filled per page.
//   - a row's `rep_email` fills rep_name / rep_first_name / rep_title /
//     rep_photo / rep_calendar / rep_phone from the Sales Reps library
//     (values already in the row win).
//   - gifts: optional { "gift-hero"|"gift-picker"|"gift-form"|"gift-note": props }
//     replacing those blocks' props (Sales Console gifting wizard).
//   - hotlinks: give every page a random slug (no recipient name in the URL)
//     and a /p/<token> hotlink; `created[].url` is that link. Each row's
//     recipient becomes a Sales contact (+ account, reused by name or created)
//     the hotlink is tied to, so opening it records a named page_view signal.
//   - publish: create the pages as published (only for users allowed to
//     publish; otherwise they stay drafts and `publishSkipped` says why).
//   - autoSuffix: when a slug is taken, try slug-2, slug-3, … instead of
//     failing the row.
// Each created/failed entry carries the row's `index` so the client can join
// results back to the spreadsheet (links CSV).
router.post("/lp/programmatic/bulk-generate", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res);
    if (tenantId === null) return;

    const { templateId, rows, publish, autoSuffix, gifts, hotlinks } = req.body as {
      templateId?: number;
      rows?: Array<{ slug: string; variables: Record<string, string> }>;
      publish?: boolean;
      autoSuffix?: boolean;
      gifts?: unknown;
      hotlinks?: boolean;
    };

    if (!templateId || !Array.isArray(rows) || rows.length === 0) {
      res.status(400).json({ error: "templateId and rows[] are required" });
      return;
    }

    if (rows.length > 500) {
      res.status(400).json({ error: "Maximum 500 pages per batch" });
      return;
    }

    // Get template
    const [template] = await db
      .select()
      .from(lpPagesTable)
      .where(and(tenantPagesWhere(req, tenantId), eq(lpPagesTable.id, templateId)));

    if (!template) {
      res.status(404).json({ error: "Template not found" });
      return;
    }

    const wantsPublish = publish === true;
    const canPublish = wantsPublish ? await userCanPublish(req.authUser, tenantId) : false;
    const status = wantsPublish && canPublish ? "published" : "draft";

    const useHotlinks = hotlinks === true;
    const { created: made, errors, repUnmatched, usedGifts } = await generatePagesFromTemplate({
      tenantId, template, rows, status, autoSuffix, gifts, hotlinks: useHotlinks,
      origin: useHotlinks ? await getTenantOutboundOrigin(tenantId, req) : "",
      createdByName: req.authUser?.name ?? null,
      createdByEmail: req.authUser?.email ?? null,
      requestHost: getRequestHost(req),
    });
    // The contact id is for server-side callers; the response keeps its shape.
    const created = made.map(({ contactId: _contactId, ...c }) => c);

    if (usedGifts && created.length) syncGiftPagesToSheetSoon(tenantId, req);
    res.json({
      success: true,
      pagesGenerated: created.length,
      errors: errors.length,
      created,
      failed: errors,
      published: status === "published",
      publishSkipped: wantsPublish && !canPublish ? "You don't have permission to publish, so the pages were created as drafts." : null,
      repUnmatched,
    });
  } catch (err) {
    console.error("POST /lp/programmatic/bulk-generate error:", err);
    res.status(500).json({ error: "Failed to generate pages" });
  }
});

// POST /lp/programmatic/preview — preview DTR replacement on a page's blocks
router.post("/lp/programmatic/preview", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res);
    if (tenantId === null) return;

    const { pageId, variables } = req.body as { pageId?: number; variables?: Record<string, string> };
    if (!pageId) {
      res.status(400).json({ error: "pageId required" });
      return;
    }

    const [page] = await db
      .select({ blocks: lpPagesTable.blocks, title: lpPagesTable.title })
      .from(lpPagesTable)
      .where(and(tenantPagesWhere(req, tenantId), eq(lpPagesTable.id, pageId)));

    if (!page) {
      res.status(404).json({ error: "Page not found" });
      return;
    }

    // Apply DTR replacements
    const params = variables || {};
    const blocksStr = JSON.stringify(page.blocks || []);
    let rendered = blocksStr;
    for (const [key, value] of Object.entries(params)) {
      const regex = new RegExp(`\\{\\{${key}(?:\\|[^{}]*)?\\}\\}`, "gi");
      rendered = rendered.replace(regex, value);
    }

    res.json({
      success: true,
      title: page.title,
      renderedBlocks: JSON.parse(rendered),
    });
  } catch (err) {
    console.error("POST /lp/programmatic/preview error:", err);
    res.status(500).json({ error: "Failed to preview" });
  }
});

export default router;
