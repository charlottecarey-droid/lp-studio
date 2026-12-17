import { getTenantId } from "../../middleware/requireAuth";
import { Router, type Request, type Response } from "express";
import { eq, desc, and, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { lpFormsTable, salesEmailCampaignsTable, marketoListsTable } from "@workspace/db";
import { requirePermission } from "../../middleware/requireAuth";
import { marketoService } from "../../lib/marketo-service";
import { buildFormDraft, parseFormDraft, type FormDraft, type MarketoFieldInfo } from "../../lib/formDraft";
import { getIntegration } from "../../lib/lpIntegrationsStore";
import { testSheetsConnection, type SheetsConfig } from "../../lib/google-sheets";
import { findTenantByHost } from "../../lib/tenantHosts";
import { getRequestHost } from "../../lib/requestHost";
import { getTenantPlan } from "../../lib/planFeatures";
import { getPlanConfig } from "../../lib/planConfig";
import { capUpgradeBody } from "../../lib/planGate";

const router = Router();

/**
 * Task #407 — plan-tier form-count gate. Superadmin bypass. Sends the 402 / 503
 * itself and returns false when the form may not be created.
 */
async function passesFormCap(req: Request, res: Response, tenantId: number): Promise<boolean> {
  if (req.authUser?.appUserRole !== "superadmin") {
    try {
      const plan = await getTenantPlan(tenantId);
      const config = await getPlanConfig();
      const cap = config[plan].features.limits.forms;
      if (cap !== null) {
        const countRow = await db.execute(
          sql`SELECT COUNT(*)::int AS n FROM lp_forms WHERE tenant_id = ${tenantId}`,
        );
        const current = Number((countRow.rows[0] as { n: number } | undefined)?.n ?? 0);
        if (current >= cap) {
          res.status(402).json(capUpgradeBody("forms", current, cap, plan, config));
          return false;
        }
      }
    } catch (err) {
      console.error("[lp/forms] plan-limit check failed:", err);
      res.status(503).json({ error: "plan_check_unavailable" });
      return false;
    }
  }
  return true;
}

/** Marketo's lead fields for a workspace, cached briefly; null when unavailable. */
const marketoFieldCache = new Map<number, { at: number; fields: MarketoFieldInfo[] }>();
async function marketoLeadFields(tenantId: number): Promise<MarketoFieldInfo[] | null> {
  const hit = marketoFieldCache.get(tenantId);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.fields;
  try {
    const conn = await marketoService.getActiveConnection(tenantId);
    if (!conn) return null;
    const fields = await marketoService.describeLeadFields(conn.id);
    if (!fields.length) return null;
    marketoFieldCache.set(tenantId, { at: Date.now(), fields });
    return fields;
  } catch (err) {
    console.error("[lp/forms] Marketo field describe failed:", err);
    return null;
  }
}

/** The named Marketo static list, from the cached lists; null if not cached. */
async function cachedMarketoList(tenantId: number, listId: string): Promise<{ name: string; listType: string } | null> {
  const [row] = await db.select({ name: marketoListsTable.name, listType: marketoListsTable.listType })
    .from(marketoListsTable)
    .where(and(eq(marketoListsTable.tenantId, tenantId), eq(marketoListsTable.marketoId, listId)));
  return row ?? null;
}

/** Load the base form and Marketo fields, and build the draft (shared by check and create). */
async function draftFor(tenantId: number, draft: FormDraft) {
  const [base] = draft.baseFormId
    ? await db.select().from(lpFormsTable).where(and(eq(lpFormsTable.tenantId, tenantId), eq(lpFormsTable.id, draft.baseFormId)))
    : [];
  const result = buildFormDraft(draft, (base as Record<string, unknown> | undefined) ?? null, await marketoLeadFields(tenantId));
  let list: Record<string, unknown> | null = null;
  if (draft.marketoListId) {
    const found = await cachedMarketoList(tenantId, draft.marketoListId).catch(() => null);
    list = found
      ? { id: draft.marketoListId, name: found.name, type: found.listType }
      : { id: draft.marketoListId, name: null, note: "Not in LP Studio's copy of your Marketo lists, so it couldn't be checked. Confirm the number with the person; if it's wrong, submissions still reach Marketo but aren't added to a list." };
  }
  return { ...result, marketoList: list, sheet: await sheetReport(tenantId, draft), baseForm: base ? { id: base.id, name: base.name } : null };
}

/**
 * Where the form's lead rows will go, checked with the workspace's Sheets
 * service account (the same one that writes the rows). A missing tab is fine:
 * it's made on the first lead.
 */
async function sheetReport(tenantId: number, draft: FormDraft): Promise<Record<string, unknown>> {
  const row = await getIntegration("google_sheets", tenantId).catch(() => null);
  const cfg = (row?.config ?? {}) as SheetsConfig;
  const connected = !!(row?.enabled && cfg.serviceAccountEmail && cfg.privateKey);
  const shareWith = cfg.serviceAccountEmail || null;
  if (!draft.googleSheet) {
    return connected && cfg.sheetId
      ? { destination: "workspace default sheet", note: "No sheet was asked for, so rows go to the workspace's default lead sheet, like other forms." }
      : { destination: "none", note: "No Google Sheet. Leads are still in LP Studio and Marketo." };
  }
  const tabName = draft.googleSheet.tabName || "Leads";
  if (!connected) {
    return { destination: "this form's sheet", sheetId: draft.googleSheet.sheetId, tabName, ok: false,
      note: "Google Sheets isn't connected in this workspace, so no rows will be written. An admin can connect it under Settings → Integrations." };
  }
  const test = await testSheetsConnection({ ...cfg, sheetId: draft.googleSheet.sheetId, tabName });
  return test.ok
    ? { destination: "this form's sheet", sheetId: draft.googleSheet.sheetId, tabName, ok: true, title: test.title, note: `Rows go to the "${tabName}" tab (made on the first lead if it isn't there).` }
    : { destination: "this form's sheet", sheetId: draft.googleSheet.sheetId, tabName, ok: false, shareWith,
        note: `LP Studio can't open that sheet yet. Share it with ${shareWith} as an Editor, then check again.` };
}

// Claude-built forms: check a draft (no writes), then create it. Both need
// the Forms & Leads permission, like the Forms screen.
router.post("/lp/forms/draft-check", requirePermission("forms_leads"), async (req, res): Promise<void> => {
  const tenantId = getTenantId(req, res); if (tenantId === null) return;
  const draft = parseFormDraft(req.body);
  if (typeof draft === "string") { res.status(400).json({ error: draft }); return; }
  const out = await draftFor(tenantId, draft);
  res.json({ report: out.report, marketoList: out.marketoList, sheet: out.sheet, baseForm: out.baseForm, form: out.form });
});

router.post("/lp/forms/from-draft", requirePermission("forms_leads"), async (req, res): Promise<void> => {
  const tenantId = getTenantId(req, res); if (tenantId === null) return;
  const draft = parseFormDraft(req.body);
  if (typeof draft === "string") { res.status(400).json({ error: draft }); return; }
  if (!(await passesFormCap(req, res, tenantId))) return;
  const out = await draftFor(tenantId, draft);
  const [form] = await db.insert(lpFormsTable).values({ tenantId, ...(out.form as object) } as typeof lpFormsTable.$inferInsert).returning();
  res.status(201).json({ form: { id: form.id, name: form.name }, report: out.report, marketoList: out.marketoList, sheet: out.sheet, baseForm: out.baseForm });
});

router.get("/lp/forms", async (req, res): Promise<void> => {
  const tenantId = getTenantId(req, res); if (tenantId === null) return;
  const forms = await db
    .select()
    .from(lpFormsTable)
    .where(eq(lpFormsTable.tenantId, tenantId))
    .orderBy(desc(lpFormsTable.createdAt));
  res.json(forms);
});

// How many published pages use each form (any block prop named formId, at
// any depth). Lets Claude and the New HTML page screen point people at the
// form their workspace actually uses. Registered before /lp/forms/:id.
router.get("/lp/forms/usage", async (req, res): Promise<void> => {
  const tenantId = getTenantId(req, res); if (tenantId === null) return;
  const result = await db.execute(sql`
    SELECT f #>> '{}' AS form_id, COUNT(DISTINCT p.id)::int AS pages
    FROM lp_pages p, jsonb_path_query(p.blocks, 'lax $.**.formId') f
    WHERE p.tenant_id = ${tenantId} AND p.status = 'published'
    GROUP BY 1`);
  const rows = (result as unknown as { rows?: { form_id: string | null; pages: number }[] }).rows ?? [];
  const livePages: Record<string, number> = {};
  for (const r of rows) {
    const id = Number(r.form_id);
    if (Number.isInteger(id) && id > 0) livePages[String(id)] = (livePages[String(id)] ?? 0) + Number(r.pages);
  }
  res.json({ livePages });
});

router.post("/lp/forms", async (req, res): Promise<void> => {
  const tenantId = getTenantId(req, res); if (tenantId === null) return;
  const { name, description } = req.body as { name?: string; description?: string };
  if (!name?.trim()) {
    res.status(400).json({ error: "name is required" });
    return;
  }
  if (!(await passesFormCap(req, res, tenantId))) return;
  const [form] = await db
    .insert(lpFormsTable)
    .values({
      tenantId,
      name: name.trim(),
      description: description?.trim() ?? null,
      steps: [{ title: "Step 1", fields: [{ id: `field-${Date.now()}`, type: "email", label: "Email Address", required: true }] }],
      multiStep: false,
      submitButtonText: "Submit",
      successMessage: "Thanks! We'll be in touch.",
      redirectUrl: null,
      backgroundStyle: "white",
      emailRecipients: [],
      webhookUrl: null,
      marketoConfig: null,
      salesforceConfig: null,
      chiliPiperConfig: null,
      // Leave as NULL so the public viewer falls through to the built-in
      // default payload ({ enabled: true, event: "Marketo Form Submission",
      // formName: "Demo Form" }) — matches the SMB trios5 form 6 behavior
      // for every new form out of the box.
      gtmDataLayerConfig: null,
      enrollCampaignId: null,
    })
    .returning();
  res.status(201).json(form);
});

router.get("/lp/forms/:id", async (req, res): Promise<void> => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid form ID" }); return; }

  const tenantId = req.authUser?.tenantId ?? null;

  if (tenantId !== null) {
    // Authenticated: return full form scoped to tenant
    const [form] = await db.select().from(lpFormsTable).where(
      and(eq(lpFormsTable.tenantId, tenantId), eq(lpFormsTable.id, id))
    );
    if (!form) { res.status(404).json({ error: "Form not found" }); return; }
    res.json(form);
  } else {
    // Public (unauthenticated): return only display-safe fields needed to
    // render the form. The result is scoped to the request host's tenant so
    // a viewer on tenantA's domain can never read tenantB's form (which would
    // leak tenantB's chili_piper_config URL). This also defends against the
    // page-block attack vector where a tenant author embeds another tenant's
    // formId in their page JSON: the host-scoped lookup returns 404 unless
    // the form's tenant_id matches the host-resolved tenant.
    //
    // chili_piper_config is included because the Marketo / handoff branch in
    // the public viewer needs it to build the scheduler URL on submit.
    // Marketo creds and Salesforce/email-recipient/webhook config are
    // deliberately omitted — those are operator-side integrations, never the
    // public viewer's business.
    //
    // marketo_config is sanitised to a public-safe subset before sending: we
    // expose `fieldMappings` (label → Marketo REST name) and the optional
    // `forms2` ghost-submit triple (baseUrl/munchkinId/formId), both of
    // which are needed by the front-end Forms2 ghost submission. Operator-
    // facing fields (OAuth client id/secret, etc.) live elsewhere and never
    // appear on this record.
    const host = getRequestHost(req);
    const tenantMatch = host ? await findTenantByHost(host) : null;
    if (!tenantMatch) {
      res.status(404).json({ error: "Form not found" });
      return;
    }
    const [form] = await db.select({
      id: lpFormsTable.id,
      // Expose `name` so the public viewer's Marketo embed can use it as
      // the GTM dataLayer `formName` for the "Marketo Form Submission"
      // event. The name is operator-authored display text (no creds), and
      // already appears in the page block JSON when an author links the
      // form, so this surfaces no new sensitive data.
      name: lpFormsTable.name,
      steps: lpFormsTable.steps,
      multiStep: lpFormsTable.multiStep,
      submitButtonText: lpFormsTable.submitButtonText,
      successMessage: lpFormsTable.successMessage,
      redirectUrl: lpFormsTable.redirectUrl,
      backgroundStyle: lpFormsTable.backgroundStyle,
      chiliPiperConfig: lpFormsTable.chiliPiperConfig,
      marketoConfig: lpFormsTable.marketoConfig,
      // GTM dataLayer push config (or NULL → use defaults). Exposed on
      // the public payload so BlockForm / MarketoForm on the rendered
      // page can honor the per-form override. Contains only operator-
      // authored strings (event name + formName) and an enabled flag —
      // no secrets.
      gtmDataLayerConfig: lpFormsTable.gtmDataLayerConfig,
      // Visual styling (FormStyling shape). Operator-authored color /
      // font tokens — no secrets, safe to expose on the public viewer
      // so BlockForm can apply the Inside Dandy / AVP look on render.
      styling: lpFormsTable.styling,
    }).from(lpFormsTable).where(
      and(eq(lpFormsTable.tenantId, tenantMatch.tenantId), eq(lpFormsTable.id, id)),
    );
    if (!form) { res.status(404).json({ error: "Form not found" }); return; }
    // Sanitise marketo_config to the public-safe subset before serialising.
    const rawMkto = form.marketoConfig as
      | { fieldMappings?: Record<string, string>; forms2?: { baseUrl: string; munchkinId: string; formId: number } }
      | null
      | undefined;
    const publicMarketoConfig = rawMkto
      ? {
          ...(rawMkto.fieldMappings ? { fieldMappings: rawMkto.fieldMappings } : {}),
          ...(rawMkto.forms2 ? { forms2: rawMkto.forms2 } : {}),
        }
      : null;
    // Vary on Host so the 60s edge cache doesn't serve tenantA's form
    // payload to a request that arrived on tenantB's hostname.
    res.set("Vary", "Host, X-Forwarded-Host, X-Original-Host");
    res.set("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
    res.json({ ...form, marketoConfig: publicMarketoConfig });
  }
});

router.put("/lp/forms/:id", async (req, res): Promise<void> => {
  const tenantId = getTenantId(req, res); if (tenantId === null) return;
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid form ID" }); return; }

  const allowed = [
    "name", "description", "steps", "multiStep", "submitButtonText",
    "successMessage", "redirectUrl", "backgroundStyle",
    "emailRecipients", "webhookUrl", "marketoConfig", "salesforceConfig",
    "sheetsConfig",
    "chiliPiperConfig", "gtmDataLayerConfig",
    "sendFollowUpToSubmitter", "followUpTemplateId",
    "enrollCampaignId",
    "styling",
  ];
  const updates: Record<string, unknown> = { updatedAt: new Date() };
  for (const key of allowed) {
    if (key in req.body) updates[key] = (req.body as Record<string, unknown>)[key];
  }

  // Validate sheetsConfig if present: must be null or an object with
  // optional { enabled:boolean, sheetId:string<=200, tabName:string<=100,
  // backupSheetId:string<=200 (a second spreadsheet that gets the same rows) }.
  // Trims strings and rejects extra keys to keep the persisted shape clean
  // before it's consumed by syncLeadToSheets.
  if ("sheetsConfig" in updates) {
    const sc = updates.sheetsConfig;
    if (sc === null || sc === undefined) {
      updates.sheetsConfig = null;
    } else if (typeof sc !== "object" || Array.isArray(sc)) {
      res.status(400).json({ error: "sheetsConfig must be an object or null" }); return;
    } else {
      const raw = sc as Record<string, unknown>;
      const clean: { enabled?: boolean; sheetId?: string; tabName?: string; backupSheetId?: string } = {};
      if ("enabled" in raw) {
        if (typeof raw.enabled !== "boolean") { res.status(400).json({ error: "sheetsConfig.enabled must be boolean" }); return; }
        clean.enabled = raw.enabled;
      }
      if ("sheetId" in raw && raw.sheetId != null && raw.sheetId !== "") {
        if (typeof raw.sheetId !== "string" || raw.sheetId.length > 200) { res.status(400).json({ error: "sheetsConfig.sheetId must be a string ≤200 chars" }); return; }
        clean.sheetId = raw.sheetId.trim();
      }
      if ("tabName" in raw && raw.tabName != null && raw.tabName !== "") {
        if (typeof raw.tabName !== "string" || raw.tabName.length > 100) { res.status(400).json({ error: "sheetsConfig.tabName must be a string ≤100 chars" }); return; }
        clean.tabName = raw.tabName.trim();
      }
      if ("backupSheetId" in raw && raw.backupSheetId != null && raw.backupSheetId !== "") {
        if (typeof raw.backupSheetId !== "string" || raw.backupSheetId.length > 200) { res.status(400).json({ error: "sheetsConfig.backupSheetId must be a string ≤200 chars" }); return; }
        clean.backupSheetId = raw.backupSheetId.trim();
      }
      updates.sheetsConfig = clean;
    }
  }

  // Validate enrollCampaignId belongs to this tenant; null clears it. An
  // unknown / cross-tenant id is rejected (the FK would otherwise 500, and we
  // never want one tenant's form pointing at another tenant's campaign).
  if ("enrollCampaignId" in updates) {
    const raw = updates.enrollCampaignId;
    if (raw === null || raw === undefined || raw === "") {
      updates.enrollCampaignId = null;
    } else {
      const campaignId = Number(raw);
      if (!Number.isInteger(campaignId)) { res.status(400).json({ error: "enrollCampaignId must be an integer or null" }); return; }
      const [campaign] = await db
        .select({ id: salesEmailCampaignsTable.id })
        .from(salesEmailCampaignsTable)
        .where(and(eq(salesEmailCampaignsTable.tenantId, tenantId), eq(salesEmailCampaignsTable.id, campaignId)))
        .limit(1);
      if (!campaign) { res.status(400).json({ error: "Campaign not found" }); return; }
      updates.enrollCampaignId = campaignId;
    }
  }

  const [form] = await db
    .update(lpFormsTable)
    .set(updates)
    .where(and(eq(lpFormsTable.tenantId, tenantId), eq(lpFormsTable.id, id)))
    .returning();
  if (!form) { res.status(404).json({ error: "Form not found" }); return; }
  res.json(form);
});

router.post("/lp/forms/:id/duplicate", async (req, res): Promise<void> => {
  const tenantId = getTenantId(req, res); if (tenantId === null) return;
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid form ID" }); return; }
  const [src] = await db.select().from(lpFormsTable).where(
    and(eq(lpFormsTable.tenantId, tenantId), eq(lpFormsTable.id, id))
  );
  if (!src) { res.status(404).json({ error: "Form not found" }); return; }
  const [copy] = await db
    .insert(lpFormsTable)
    .values({
      tenantId,
      name: `${src.name} (copy)`,
      description: src.description,
      steps: src.steps,
      multiStep: src.multiStep,
      submitButtonText: src.submitButtonText,
      successMessage: src.successMessage,
      redirectUrl: src.redirectUrl,
      backgroundStyle: src.backgroundStyle,
      emailRecipients: src.emailRecipients,
      webhookUrl: src.webhookUrl,
      marketoConfig: src.marketoConfig,
      salesforceConfig: src.salesforceConfig,
      sheetsConfig: src.sheetsConfig,
      chiliPiperConfig: src.chiliPiperConfig,
      gtmDataLayerConfig: src.gtmDataLayerConfig,
      styling: src.styling,
    })
    .returning();
  res.status(201).json(copy);
});

router.delete("/lp/forms/:id", async (req, res): Promise<void> => {
  const tenantId = getTenantId(req, res); if (tenantId === null) return;
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid form ID" }); return; }
  await db.delete(lpFormsTable).where(
    and(eq(lpFormsTable.tenantId, tenantId), eq(lpFormsTable.id, id))
  );
  res.json({ success: true });
});

export default router;
