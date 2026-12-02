// Programmatic Pages — DTR variables from real pages + bulk cloning
import { Router } from "express";
import { tenantPagesWhere } from "../../lib/pagePrivacy";
import { db } from "@workspace/db";
import { lpPagesTable, salesAccountsTable } from "@workspace/db";
import { eq, and, inArray, sql } from "drizzle-orm";
import { listGiftPages, syncGiftPagesToSheet, syncGiftPagesToSheetSoon, syncGiftPagesToSheetThrottled, GIFT_SOURCE_SLUGS } from "../../lib/giftPagesSheet";
import { getTenantId } from "../../middleware/requireAuth";
import { requirePlanFeature } from "../../middleware/requirePlanFeature";
import { userCanPublish } from "./pages";
import { loadRepDirectory, fillRepVariables, applyRepToBlocks, applyGiftProps, sanitizeGiftProps } from "../../lib/sales/rep-directory";
import { triggerPublishedRender } from "../../lib/triggerPublishedRender";
import { getRequestHost } from "../../lib/requestHost";
import { createPageHotlink, opaqueSlug } from "../../lib/ensureHotlink";
import { getTenantOutboundOrigin } from "../../lib/tenantHosts";
import { findOrCreateRecipientContact, type RecipientContact } from "../../lib/sales/recipient-contacts";
import { isUniqueViolation } from "../../lib/dbErrors";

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

    const needsReps = rows.some((r) => typeof r?.variables?.rep_email === "string" && r.variables.rep_email.trim());
    const repDir = needsReps ? await loadRepDirectory(tenantId) : null;
    const repUnmatched = new Set<string>();

    // Gifting wizard: restyle the template's gift blocks once for the whole batch.
    const giftOverride = sanitizeGiftProps(gifts);
    const baseBlocks = Array.isArray(template.blocks) ? template.blocks : [];

    const useHotlinks = hotlinks === true;
    const origin = useHotlinks ? await getTenantOutboundOrigin(tenantId, req) : "";
    const created: Array<{ index: number; id: number; slug: string; status: string; url?: string }> = [];
    const errors: Array<{ index: number; slug: string; error: string }> = [];

    const baseVars = (template.pageVariables && typeof template.pageVariables === "object" && !Array.isArray(template.pageVariables))
      ? template.pageVariables as Record<string, string>
      : {};

    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      const rawSlug = useHotlinks ? "(hotlink)" : String(row?.slug ?? "").trim().toLowerCase();
      if (!rawSlug) {
        errors.push({ index, slug: "", error: "Missing slug" });
        continue;
      }
      let rowVars: Record<string, string> = {};
      for (const [k, v] of Object.entries(row.variables ?? {})) rowVars[String(k).toLowerCase()] = String(v ?? "");
      let repMatched = false;
      if (repDir) {
        const filled = fillRepVariables(rowVars, repDir);
        rowVars = filled.vars;
        if (filled.matched === false) repUnmatched.add(rowVars.rep_email.trim());
        repMatched = filled.matched === true;
      }
      const templateBlocks = giftOverride ? applyGiftProps(baseBlocks, giftOverride) : baseBlocks;
      const pageBlocks = repMatched ? applyRepToBlocks(templateBlocks, rowVars) : templateBlocks;
      // Merge template pageVariables with row-specific overrides
      const mergedVars = { ...baseVars, ...rowVars };
      const who = [rowVars.first_name, rowVars.last_name].filter(Boolean).join(" ") || rowVars.company || (useHotlinks ? "Recipient" : rawSlug);

      // Hotlink pages are tied to a real contact + account (created if new), so
      // views name the recipient and the page files under their account.
      let recipient: RecipientContact | null = null;
      if (useHotlinks) {
        try {
          recipient = await findOrCreateRecipientContact(tenantId, rowVars, req.authUser?.name ?? null);
        } catch (contactErr) {
          console.error("bulk-generate: recipient contact failed:", contactErr);
        }
      }

      let done = false;
      for (let attempt = 0; attempt < (autoSuffix || useHotlinks ? 20 : 1) && !done; attempt++) {
        const slug = useHotlinks ? opaqueSlug() : attempt === 0 ? rawSlug : `${rawSlug}-${attempt + 1}`;
        try {
          const [page] = await db
            .insert(lpPagesTable)
            .values({
              tenantId,
              title: `${template.title} — ${who}`,
              slug,
              blocks: pageBlocks,
              status,
              customCss: template.customCss ?? "",
              metaTitle: template.metaTitle ?? "",
              metaDescription: template.metaDescription ?? "",
              ogImage: template.ogImage ?? "",
              // The template's share-card wording and look carry to every page made from it
              // (the captured card image does not: each page captures its own).
              ogCardHeadline: template.ogCardHeadline ?? null,
              ogCardSubheadline: template.ogCardSubheadline ?? null,
              ogCardBackground: template.ogCardBackground ?? null,
              ogCardPartnerLogo: template.ogCardPartnerLogo ?? null,
              ogCardLinkLabel: template.ogCardLinkLabel ?? null,
              animationsEnabled: template.animationsEnabled ?? true,
              smoothScroll: template.smoothScroll ?? true,
              styleOverrides: template.styleOverrides ?? null,
              pageVariables: mergedVars,
              ...(recipient ? { accountId: recipient.accountId } : {}),
              createdBy: req.authUser?.email ?? null,
            })
            .returning({ id: lpPagesTable.id, slug: lpPagesTable.slug, status: lpPagesTable.status });
          let url: string | undefined;
          if (useHotlinks) {
            try {
              const link = await createPageHotlink(tenantId, page.id, recipient);
              url = `${origin}/p/${link.token}`;
            } catch (linkErr) {
              // No link, no point keeping an unreachable-by-design page.
              await db.delete(lpPagesTable).where(eq(lpPagesTable.id, page.id)).catch(() => {});
              throw linkErr;
            }
          }
          created.push({ index, id: page.id, slug: page.slug, status: page.status, ...(url ? { url } : {}) });
          if (page.status === "published") {
            triggerPublishedRender({ pageId: page.id, requestHost: getRequestHost(req) });
          }
          done = true;
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          const isDupe = isUniqueViolation(err) || message.includes("23505") || message.includes("duplicate");
          if (isDupe && (autoSuffix || useHotlinks)) continue;
          errors.push({ index, slug, error: isDupe ? "Slug already exists" : "Failed to create" });
          done = true;
        }
      }
      if (!done) errors.push({ index, slug: useHotlinks ? "" : rawSlug, error: "Slug already exists" });
    }

    if (giftOverride && created.length) syncGiftPagesToSheetSoon(tenantId, req);
    res.json({
      success: true,
      pagesGenerated: created.length,
      errors: errors.length,
      created,
      failed: errors,
      published: status === "published",
      publishSkipped: wantsPublish && !canPublish ? "You don't have permission to publish, so the pages were created as drafts." : null,
      repUnmatched: [...repUnmatched],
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
