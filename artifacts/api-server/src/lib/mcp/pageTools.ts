/**
 * Claude connector — page editing tools (scope lpstudio:pages).
 *
 * Like every connector tool these call LP Studio's own routes as the rep
 * (dispatch.ts), so permissions, the review/publish gate, the stale-save guard
 * and the prerender cache all behave exactly as in the builder.
 *
 * Every content save is versioned by the server (lib/pageVersions.ts), so any
 * change made here can be undone with restore_page_version.
 */
import { z } from "zod";
import { SCOPE_PAGES } from "./oauthStore";
import { call, links, pick, qs, ToolError, type ToolContext, type ToolDef } from "./toolKit";
import { pageExtrasTools, pageLocation } from "./pageExtras";

type Row = Record<string, unknown>;
interface Block {
  id?: string;
  type?: string;
  props?: Row;
  blockSettings?: Row;
  children?: Block[];
  [k: string]: unknown;
}

/* ── block helpers ──────────────────────────────────────────────────────── */

/** Depth-first walk over a block tree (containers keep nested blocks in `children`). */
export function* walkBlocks(blocks: unknown, depth = 0, parentId: string | null = null): Generator<{ block: Block; depth: number; parentId: string | null; index: number }> {
  if (!Array.isArray(blocks)) return;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i] as Block;
    if (!b || typeof b !== "object") continue;
    yield { block: b, depth, parentId, index: i };
    if (Array.isArray(b.children)) yield* walkBlocks(b.children, depth + 1, typeof b.id === "string" ? b.id : null);
  }
}

export function findBlock(blocks: unknown, id: string): Block | null {
  for (const { block } of walkBlocks(blocks)) if (block.id === id) return block;
  return null;
}

/** First few human-readable strings in a block's props, for an outline. */
function textPreview(props: unknown, max = 160): string {
  const out: string[] = [];
  const visit = (v: unknown, key: string, depth: number) => {
    if (out.join(" · ").length >= max || depth > 4) return;
    if (typeof v === "string") {
      const t = v.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      if (t && t.length > 2 && !/^(https?:|\/|#|data:|rgba?\(|var\()/i.test(t) && !/(url|src|image|icon|color|href|id|style|class|variant|layout)$/i.test(key)) out.push(t);
    } else if (Array.isArray(v)) v.slice(0, 3).forEach((x) => visit(x, key, depth + 1));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v as Row)) visit(x, k, depth + 1);
  };
  visit(props, "", 0);
  const s = out.join(" · ");
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

export function outlineOf(blocks: unknown) {
  return [...walkBlocks(blocks)].map(({ block, depth, parentId }) => ({
    id: block.id,
    type: block.type,
    depth,
    ...(parentId ? { parentId } : {}),
    ...(Array.isArray(block.children) && block.children.length ? { children: block.children.length } : {}),
    sizeKb: Math.round(JSON.stringify(block).length / 102.4) / 10,
    text: textPreview(block.props),
  }));
}

/** Plain-object deep merge: objects merge key by key, everything else (arrays included) is replaced. */
export function deepMerge(base: unknown, patch: unknown): unknown {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return patch;
  if (!base || typeof base !== "object" || Array.isArray(base)) return patch;
  const out: Row = { ...(base as Row) };
  for (const [k, v] of Object.entries(patch as Row)) {
    out[k] = v === null ? null : deepMerge((base as Row)[k], v);
  }
  return out;
}

function slugify(s: string): string {
  return s.toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "page";
}

/* ── page I/O ───────────────────────────────────────────────────────────── */

async function loadPage(ctx: ToolContext, pageId: number): Promise<Row> {
  return (await call(ctx, "GET", `/lp/pages/${pageId}`)) as Row;
}

/** Explain the save errors a model can act on. */
function saveError(err: unknown): never {
  if (err instanceof ToolError) {
    const body = (err.body ?? {}) as Row;
    if (err.status === 409 && body.code === "page_changed") {
      throw new ToolError(`The page changed since you read it (last saved by ${body.updatedBy ?? "someone"} at ${body.updatedAt ?? "?"}). Call get_page again and redo the edit on the current version.`);
    }
    if (err.status === 409 && body.code === "fact_flags_pending") {
      throw new ToolError(`Publishing is waiting on fact review: ${String(body.error ?? "this page has unreviewed facts")}. Review them in the builder (Review Facts), then publish.`);
    }
  }
  throw err;
}

async function savePage(ctx: ToolContext, pageId: number, body: Row): Promise<Row> {
  try {
    return (await call(ctx, "PUT", `/lp/pages/${pageId}`, body, 60_000)) as Row;
  } catch (err) {
    saveError(err);
  }
}

const pageHeader = async (ctx: ToolContext, p: Row) => ({
  ...pick(p, ["id", "title", "slug", "status", "mode", "accountId", "isTemplate", "updatedAt", "updatedBy", "createdBy", "metaTitle", "metaDescription", "ogImage"]),
  blocksVersion: p.blocksVersion,
  ...(await pageLocation(ctx, p)),
  editLink: links(ctx).page(p.id),
});

const id = () => z.number().int().positive();
const note = () => z.string().max(500).optional().describe("One-line changelog note for this change, e.g. 'v3b: shorter hero headline'. Shows in the page's version history.");

/* ── HTML pages ─────────────────────────────────────────────────────────── */

/**
 * What a page built as one custom-html block must follow. Mirrors the rules
 * shown to people in the app (lp-studio/src/lib/claude-html-pages.ts) and the
 * block's runtime contract (BlockCustomHtml.tsx, lib/custom-html-cta.ts):
 * keep the three in step.
 */
export const HTML_PAGE_RULES =
  "The HTML runs in a sandboxed frame on the page: send ONE complete document (<!DOCTYPE html>, CSS in a <style> tag, scripts allowed). " +
  "The frame grows to fit the content, so don't size the body with 100vh. Links open in the full browser tab. Use full https URLs for images and fonts. " +
  "LEAD FORMS: a form in your HTML sends nothing on its own, and Marketo, HubSpot or other embedded form scripts do NOT work in the frame, so never paste one in. " +
  "Every form goes through an LP Studio form, which decides where leads go (Marketo, Salesforce, email alerts, Sheets). Before you write a form, ask the rep: " +
  "1) which LP Studio form its leads should go through (show them list_forms; if none fits, ask them to make one under Forms in LP Studio with the fields and Marketo routing they need, then give you its ID). " +
  "If they don't know, recommend one and say why in a line: prefer a form that sends to Marketo, whose fields fit what the page asks for, and that is used on the most live pages (livePages); then ask them to confirm. " +
  "If nothing fits or it's a close call, say so and suggest they check with whoever manages their LP Studio forms or Marketo, rather than guessing. " +
  "2) anything to change about the fields shown, 3) what to show after someone submits (a thank-you message, or open the booking calendar). " +
  "A form's Chili Piper handoff or redirect never runs from HTML (it only runs in LP Studio's own form blocks), so a form set up for Chili Piper is fine to use as-is: don't copy or change forms for that. " +
  "Build the inputs from that form's fields (same labels, required ones required, the same options for selects). On submit send " +
  "window.parent.postMessage({__lpSubmitLead:{formId, email, firstName, lastName, company, phone, values:{'<field label>': value}, requestId}}, '*') " +
  "with formId the form's number and values keyed by the form's exact field labels, then listen for {__lpLeadResult:{ok, requestId, reason}} to show the thank-you or an error. " +
  "Leads only save on the live page, not in previews (reason 'preview'). " +
  "To open the page's booking calendar or LP Studio lead form instead: window.parent.postMessage({__lpOpenCta:{mode:'chilipiper'|'form'|'cta', email}}, '*').";

const HTML_MAX = 1_500_000;

/** What Claude needs to build an HTML form on top of an LP Studio form. */
export function formSummary(f: Row, livePages = 0): Row {
  const on = (c: unknown) => !!c && typeof c === "object" && (c as Row).enabled !== false && Object.keys(c as Row).length > 0;
  // Marketo and Salesforce get every lead when the workspace is connected,
  // unless the form turns them off (see syncLeadToMarketo / the SFDC path).
  const notOff = (c: unknown) => !(c && typeof c === "object" && (c as Row).enabled === false);
  const steps = Array.isArray(f.steps) ? (f.steps as Row[]) : [];
  const fields = steps.flatMap((st) => (Array.isArray(st.fields) ? (st.fields as Row[]) : []))
    .filter((fl) => fl.type !== "hidden")
    .map((fl) => ({ label: fl.label, type: fl.type, required: !!fl.required, ...(Array.isArray(fl.options) && fl.options.length ? { options: fl.options } : {}) }));
  const routesTo = [
    notOff(f.marketoConfig) && "Marketo (if the workspace has it connected)",
    notOff(f.salesforceConfig) && "Salesforce (if the workspace has it connected)",
    Array.isArray(f.emailRecipients) && f.emailRecipients.length > 0 && "Email alerts",
    on(f.sheetsConfig) && "Google Sheets",
    typeof f.webhookUrl === "string" && f.webhookUrl && "Webhook",
  ].filter(Boolean);
  return { id: f.id, name: f.name, ...(f.description ? { description: f.description } : {}), fields, routesTo, livePages };
}


/** A page's custom-html blocks, top level and nested. */
export function htmlBlocksOf(blocks: unknown): Block[] {
  return [...walkBlocks(blocks)].map(({ block }) => block).filter((b) => b.type === "custom-html");
}

function newBlockId(): string {
  return `custom-html-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * How Claude builds a lead form for someone (check_form_draft → create_form).
 * Mirrored for the browser in lp-studio/src/lib/claude-forms.ts: keep in step.
 */
export const FORM_BUILD_RULES =
  "To build a lead form: 1) Ask what it's for and which fields they need. 2) Pick a base form to start from: the form the team normally uses (list_forms; most live pages, sends to Marketo); ask if unsure. " +
  "Its Marketo mappings and hidden tracking fields (UTMs, click ids, event slug) carry over by label, so reuse its exact labels for the same things (e.g. 'Email Address', 'First Name'). " +
  "3) Ask whether people who submit should be added to a Marketo list. If yes, ask for the list's number (the ID in Marketo) and pass it as marketoListId; never guess one. " +
  "4) Ask whether leads should also go to a Google Sheet. If yes, ask for the sheet's link (and a tab name if they care) and pass it as googleSheet. " +
  "check_form_draft tests access: if it says LP Studio can't open the sheet, tell them to share it with the email it gives (as Editor) and check again; if Sheets isn't connected in the workspace, say an admin can connect it under Settings → Integrations. " +
  "Without a sheet, rows go to the workspace's default lead sheet if one is set. " +
  "5) Run check_form_draft and show the person its report in plain words: which fields go to which Marketo field, which stay in LP Studio only (CRM sync off, because Marketo has no such field), the list, the sheet, and any warnings. " +
  "You may suggest a marketoField for a new field, but only a real Marketo field; LP Studio checks every mapping against Marketo's actual field list and turns CRM sync off for anything that doesn't exist, so a bad field can never make Marketo drop the lead. " +
  "6) Create it with create_form only after they say yes. New forms have no Chili Piper handoff or redirect. Tell them the form's ID; they can change alerts and other routing under Forms & Leads.";

/** Input shape shared by check_form_draft and create_form (validated again by the API). */
function formDraftInput() {
  return {
    name: z.string().min(1).max(200),
    description: z.string().max(1000).optional(),
    baseFormId: z.number().int().positive().optional().describe("Form to start from (its Marketo mappings and hidden tracking fields carry over)."),
    fields: z.array(z.object({
      label: z.string().min(1).max(120),
      type: z.enum(["text", "email", "phone", "textarea", "select", "checkbox"]),
      required: z.boolean().optional(),
      options: z.array(z.string().max(200)).max(100).optional(),
      placeholder: z.string().max(200).optional(),
      marketoField: z.string().max(120).optional().describe("A real Marketo REST field name to map to, if you know one. Checked against Marketo."),
    })).min(1).max(60).describe("Visible fields in order. Hidden tracking fields come from the base form."),
    submitButtonText: z.string().max(80).optional(),
    successMessage: z.string().max(1000).optional(),
    marketoListId: z.string().regex(/^\d{1,12}$/).optional().describe("Marketo static list number to add every submitter to. Ask the person for it."),
    emailRecipients: z.array(z.string().email()).max(20).optional().describe("Who gets an email alert per lead."),
    googleSheet: z.object({
      sheet: z.string().min(1).max(500).describe("The Google Sheet's link (or id)."),
      tabName: z.string().max(100).optional().describe("Tab for the rows; default 'Leads'. Made on the first lead if missing."),
    }).optional().describe("Google Sheet to add every lead to as a row. Ask the person for the link."),
  };
}

/* ── tools ──────────────────────────────────────────────────────────────── */

const CORE_TOOLS: ToolDef[] = [
  {
    name: "get_page",
    title: "Get a page",
    description:
      "Read one page: title, slug, status, SEO fields, where it is live (URL, custom domain), preview link, and its blocks in LP Studio's block format ({id, type, props, blockSettings?, children?}). " +
      "view='outline' (good first call on big pages) lists every block's id, type, nesting and a text preview without the full props; view='blocks' returns full blocks for the given blockIds only; view='full' (default) returns everything. " +
      "Keep blocksVersion: update_page needs it when you send blocks.",
    scope: SCOPE_PAGES,
    readOnly: true,
    input: {
      pageId: id(),
      view: z.enum(["full", "outline", "blocks"]).optional(),
      blockIds: z.array(z.string().max(120)).max(50).optional().describe("With view='blocks': which blocks to return."),
    },
    run: async (ctx, args) => {
      const p = await loadPage(ctx, Number(args.pageId));
      const view = String(args.view ?? "full");
      const blocks = Array.isArray(p.blocks) ? (p.blocks as Block[]) : [];
      const head = await pageHeader(ctx, p);
      const extras = pick(p, ["customCss", "pageVariables", "ctaDefault", "styleOverrides", "animationsEnabled", "smoothScroll", "showCookieBanner"]);
      if (view === "outline") return { ...head, blockCount: blocks.length, sizeKb: Math.round(JSON.stringify(blocks).length / 1024), outline: outlineOf(blocks) };
      if (view === "blocks") {
        const ids = (args.blockIds as string[] | undefined) ?? [];
        if (!ids.length) throw new ToolError("Give blockIds with view='blocks' (get them from view='outline').");
        const found = ids.map((bid) => findBlock(blocks, bid));
        return { ...head, blocks: found.filter(Boolean), missing: ids.filter((_, i) => !found[i]) };
      }
      return { ...head, ...extras, blocks };
    },
  },
  {
    name: "update_page",
    title: "Update a page",
    description:
      "Save changes to a page. Send only the fields you're changing. blocks REPLACES the whole block list (same format get_page returns) and needs blocksVersion from your last get_page/update; for a change to one block use update_block instead. " +
      "Does not change publish status (use publish_page / unpublish_page). If the page is published, the live page updates immediately. Each save is versioned; restore_page_version undoes it.",
    scope: SCOPE_PAGES,
    readOnly: false,
    input: {
      pageId: id(),
      blocks: z.array(z.record(z.string(), z.unknown())).max(1000).optional(),
      blocksVersion: z.string().max(64).optional().describe("From get_page; required when sending blocks. Protects against overwriting someone else's newer edit."),
      title: z.string().min(1).max(300).optional(),
      slug: z.string().min(1).max(255).regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/).optional().describe("Changing the slug of a live page changes its URL."),
      metaTitle: z.string().max(300).optional(),
      metaDescription: z.string().max(1000).optional(),
      ogImage: z.string().max(2000).optional(),
      customCss: z.string().max(200_000).optional(),
      pageVariables: z.record(z.string(), z.string()).optional(),
      ctaDefault: z.record(z.string(), z.unknown()).nullable().optional().describe("Page-level default CTA (CtaConfig, see list_block_types), or null to clear."),
      note: note(),
    },
    run: async (ctx, args) => {
      const pageId = Number(args.pageId);
      if (args.blocks !== undefined && !args.blocksVersion) throw new ToolError("Sending blocks needs blocksVersion from get_page, so a newer edit isn't overwritten. Call get_page first.");
      const body: Row = pick(args as Row, ["title", "slug", "metaTitle", "metaDescription", "ogImage", "customCss", "pageVariables"]);
      if (args.ctaDefault !== undefined) body.ctaDefault = args.ctaDefault;
      if (args.blocks !== undefined) {
        body.blocks = args.blocks;
        body.baseBlocksVersion = args.blocksVersion;
      }
      if (!Object.keys(body).length) throw new ToolError("Nothing to change: send at least one field.");
      if (args.note) body.versionNote = args.note;
      const saved = await savePage(ctx, pageId, body);
      return { saved: true, ...(await pageHeader(ctx, saved)), blockCount: Array.isArray(saved.blocks) ? saved.blocks.length : undefined };
    },
  },
  {
    name: "update_block",
    title: "Update one block",
    description:
      "Change one block on a page without resending the page. props are deep-merged into the block's props by default (objects merge key by key; arrays and strings are replaced; null clears a key). " +
      "Set replaceProps to replace props entirely. blockSettings (spacing, background, visibility) merge the same way. Find block ids with get_page view='outline'. Live pages update immediately; versioned like every save.",
    scope: SCOPE_PAGES,
    readOnly: false,
    input: {
      pageId: id(),
      blockId: z.string().min(1).max(120),
      props: z.record(z.string(), z.unknown()).optional(),
      blockSettings: z.record(z.string(), z.unknown()).optional(),
      replaceProps: z.boolean().optional(),
      note: note(),
    },
    run: async (ctx, args) => {
      const pageId = Number(args.pageId);
      if (!args.props && !args.blockSettings) throw new ToolError("Send props and/or blockSettings to change.");
      // Read-modify-write guarded by the fingerprint we just read: if someone
      // saves in between, the server refuses and we retry once on fresh data.
      for (let attempt = 0; attempt < 2; attempt++) {
        const p = await loadPage(ctx, pageId);
        const blocks = structuredClone(Array.isArray(p.blocks) ? p.blocks : []) as Block[];
        const block = findBlock(blocks, String(args.blockId));
        if (!block) throw new ToolError(`No block with id '${args.blockId}' on page ${pageId}. Call get_page with view='outline' for ids.`);
        if (args.props) block.props = (args.replaceProps ? args.props : deepMerge(block.props ?? {}, args.props)) as Row;
        if (args.blockSettings) block.blockSettings = deepMerge(block.blockSettings ?? {}, args.blockSettings) as Row;
        try {
          const saved = (await call(ctx, "PUT", `/lp/pages/${pageId}`, { blocks, baseBlocksVersion: p.blocksVersion, ...(args.note ? { versionNote: args.note } : {}) }, 60_000)) as Row;
          return { saved: true, block: findBlock(saved.blocks, String(args.blockId)), ...(await pageHeader(ctx, saved)) };
        } catch (err) {
          if (attempt === 0 && err instanceof ToolError && err.status === 409 && (err.body as Row | undefined)?.code === "page_changed") continue;
          saveError(err);
        }
      }
      throw new ToolError("The page kept changing while saving. Try again.");
    },
  },
  {
    name: "create_page",
    title: "Create a page",
    description:
      "Create a new DRAFT page, not tied to an account. Start empty, from blocks you provide, or from a template (fromTemplateId). Slug defaults to one made from the title. To copy an existing page use duplicate_page.",
    scope: SCOPE_PAGES,
    readOnly: false,
    input: {
      title: z.string().min(1).max(300),
      slug: z.string().min(1).max(255).regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/).optional(),
      blocks: z.array(z.record(z.string(), z.unknown())).max(1000).optional(),
      fromTemplateId: id().optional(),
      metaTitle: z.string().max(300).optional(),
      metaDescription: z.string().max(1000).optional(),
      customCss: z.string().max(200_000).optional(),
    },
    run: async (ctx, args) => {
      const base = String(args.slug ?? slugify(String(args.title)));
      let lastErr: unknown;
      for (let n = 1; n <= 5; n++) {
        const slug = n === 1 ? base : `${base}-${n}`;
        try {
          const page = (await call(ctx, "POST", "/lp/pages", { ...pick(args as Row, ["title", "blocks", "fromTemplateId", "metaTitle", "metaDescription", "customCss"]), slug, status: "draft" })) as Row;
          return { created: true, ...(await pageHeader(ctx, page)) };
        } catch (err) {
          lastErr = err;
          // Slug taken: only auto-suffix when the caller didn't ask for a specific slug.
          if (!(err instanceof ToolError && err.status === 409) || args.slug) break;
        }
      }
      throw lastErr;
    },
  },
  {
    name: "list_forms",
    title: "List lead forms",
    description:
      "List the workspace's LP Studio lead forms, most used first: id, name, fields (label, type, required, options), where their leads go (Marketo, Salesforce, email alerts, Sheets) and livePages (how many published pages use it). " +
      "Use it before putting a form in an HTML page: the rep picks the form, or you recommend one when they aren't sure, and your HTML submits through it by formId.",
    scope: SCOPE_PAGES,
    readOnly: true,
    input: {},
    run: async (ctx) => {
      const rows = (await call(ctx, "GET", "/lp/forms")) as Row[];
      const usage = (await call(ctx, "GET", "/lp/forms/usage").catch(() => null)) as { livePages?: Record<string, number> } | null;
      const live = usage?.livePages ?? {};
      const forms = (Array.isArray(rows) ? rows : []).map((f) => formSummary(f, live[String(f.id)] ?? 0));
      return { forms: forms.sort((a, b) => Number(b.livePages) - Number(a.livePages)) };
    },
  },
  {
    name: "check_form_draft",
    title: "Check a lead form draft",
    description:
      "Check a lead form before creating it, without saving anything. Returns the full form LP Studio would create and a report: each field's Marketo field (or CRM sync off and why), the hidden tracking fields copied from the base form, the Marketo list, the Google Sheet (with an access check) and warnings. " +
      FORM_BUILD_RULES,
    scope: SCOPE_PAGES,
    readOnly: true,
    input: formDraftInput(),
    run: async (ctx, args) => {
      const out = (await call(ctx, "POST", "/lp/forms/draft-check", args as Row, 60_000)) as Row;
      return { report: out.report, marketoList: out.marketoList, sheet: out.sheet, baseForm: out.baseForm };
    },
  },
  {
    name: "create_form",
    title: "Create a lead form",
    description:
      "Create the lead form from the same draft you checked with check_form_draft, once the person has said yes to its report. Needs Forms & Leads access. " +
      "Returns the new form's ID; use it as formId in HTML pages. " + FORM_BUILD_RULES,
    scope: SCOPE_PAGES,
    readOnly: false,
    input: formDraftInput(),
    run: async (ctx, args) => {
      const out = (await call(ctx, "POST", "/lp/forms/from-draft", args as Row, 60_000)) as Row;
      return { created: true, ...out, note: "Routing (email alerts, Sheets, Salesforce) can be changed under Forms & Leads." };
    },
  },
  {
    name: "create_html_page",
    title: "Create a page from HTML",
    description:
      "Create a new DRAFT page whose whole content is HTML you write, in one Custom HTML block. Use this when the rep asks you to design or build a page yourself. " +
      HTML_PAGE_RULES +
      " Returns the builder link and a preview link; check the preview with screenshot_page, change it with update_html_page, and publish only when the rep says so.",
    scope: SCOPE_PAGES,
    readOnly: false,
    input: {
      title: z.string().min(1).max(300),
      html: z.string().min(1).max(HTML_MAX).describe("The complete HTML document."),
      slug: z.string().min(1).max(255).regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/).optional(),
      metaTitle: z.string().max(300).optional(),
      metaDescription: z.string().max(1000).optional(),
    },
    run: async (ctx, args) => {
      const blocks = [{ id: newBlockId(), type: "custom-html", props: { html: String(args.html) } }];
      const base = String(args.slug ?? slugify(String(args.title)));
      let lastErr: unknown;
      for (let n = 1; n <= 5; n++) {
        const slug = n === 1 ? base : `${base}-${n}`;
        try {
          const page = (await call(ctx, "POST", "/lp/pages", { ...pick(args as Row, ["title", "metaTitle", "metaDescription"]), blocks, slug, status: "draft" }, 60_000)) as Row;
          return { created: true, ...(await pageHeader(ctx, page)), note: "Created as a draft. The rep reviews and publishes it in LP Studio." };
        } catch (err) {
          lastErr = err;
          if (!(err instanceof ToolError && err.status === 409) || args.slug) break;
        }
      }
      throw lastErr;
    },
  },
  {
    name: "update_html_page",
    title: "Replace a page's HTML",
    description:
      "Replace the HTML of a page's Custom HTML block with a new complete document (for example a page made with create_html_page). " +
      "If the page has several Custom HTML blocks, pass blockId (from get_page view='outline'). Saving a PUBLISHED page changes the live page immediately. Versioned like every save. " +
      HTML_PAGE_RULES,
    scope: SCOPE_PAGES,
    readOnly: false,
    input: {
      pageId: id(),
      html: z.string().min(1).max(HTML_MAX).describe("The complete new HTML document."),
      blockId: z.string().min(1).max(120).optional(),
      note: note(),
    },
    run: async (ctx, args) => {
      const pageId = Number(args.pageId);
      for (let attempt = 0; attempt < 2; attempt++) {
        const p = await loadPage(ctx, pageId);
        const blocks = structuredClone(Array.isArray(p.blocks) ? p.blocks : []) as Block[];
        const html = htmlBlocksOf(blocks);
        const target = args.blockId ? html.find((b) => b.id === args.blockId) : html.length === 1 ? html[0] : undefined;
        if (!target) {
          if (!html.length) throw new ToolError(`Page ${pageId} has no Custom HTML block. Use create_html_page for a new HTML page, or update_page to add one.`);
          throw new ToolError(args.blockId
            ? `No Custom HTML block with id '${args.blockId}' on page ${pageId}. Its Custom HTML blocks: ${html.map((b) => b.id).join(", ")}.`
            : `Page ${pageId} has ${html.length} Custom HTML blocks (${html.map((b) => b.id).join(", ")}). Pass blockId.`);
        }
        target.props = { ...(target.props ?? {}), html: String(args.html) };
        try {
          const saved = (await call(ctx, "PUT", `/lp/pages/${pageId}`, { blocks, baseBlocksVersion: p.blocksVersion, versionNote: args.note ?? "Replaced the page HTML" }, 60_000)) as Row;
          return { saved: true, blockId: target.id, ...(await pageHeader(ctx, saved)) };
        } catch (err) {
          if (attempt === 0 && err instanceof ToolError && err.status === 409 && (err.body as Row | undefined)?.code === "page_changed") continue;
          saveError(err);
        }
      }
      throw new ToolError("The page kept changing while saving. Try again.");
    },
  },
  {
    name: "duplicate_page",
    title: "Duplicate a page",
    description:
      "Copy a page (blocks, CSS, SEO, variables) into a new DRAFT, e.g. to make versions 3b and 3c. Give a title and slug for the copy, or they default to 'Copy of …' and '<slug>-copy'. Pass accountId to tie the copy to an account (the account name is swapped into the copy).",
    scope: SCOPE_PAGES,
    readOnly: false,
    input: {
      pageId: id(),
      title: z.string().min(1).max(300).optional(),
      slug: z.string().min(1).max(255).regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/).optional(),
      accountId: id().optional(),
    },
    run: async (ctx, args) => {
      const page = (await call(ctx, "POST", `/lp/pages/${Number(args.pageId)}/clone`, pick(args as Row, ["title", "slug", "accountId"]))) as Row;
      return {
        created: true,
        copiedFrom: Number(args.pageId),
        ...(await pageHeader(ctx, page)),
        ...(args.slug && page.slug !== args.slug ? { note: `Slug '${args.slug}' was taken, so the copy is at '${page.slug}'.` } : {}),
      };
    },
  },

  /* ── versions ── */

  {
    name: "list_page_versions",
    title: "List page versions",
    description:
      "A page's version history, newest first: when, who, why (save, checkpoint, publish, unpublish, restore, delete) and the changelog note. Each version is the page as it was BEFORE that change. Restore one with restore_page_version.",
    scope: SCOPE_PAGES,
    readOnly: true,
    input: { pageId: id(), limit: z.number().int().min(1).max(200).optional() },
    run: async (ctx, args) => call(ctx, "GET", `/lp/pages/${Number(args.pageId)}/versions${qs({ limit: Number(args.limit ?? 30) })}`),
  },
  {
    name: "get_page_version",
    title: "Get a page version",
    description: "One saved version: its metadata and, with includeBlocks, the full content (blocks, CSS, SEO) as it was. Use it to compare with the current page before restoring.",
    scope: SCOPE_PAGES,
    readOnly: true,
    input: { versionId: id(), includeBlocks: z.boolean().optional() },
    run: async (ctx, args) => {
      const v = (await call(ctx, "GET", `/lp/page-versions/${Number(args.versionId)}`)) as Row;
      const snap = (v.snapshot ?? {}) as Row;
      if (args.includeBlocks) return v;
      const { blocks, ...rest } = snap;
      return { ...v, snapshot: { ...rest, outline: outlineOf(blocks) } };
    },
  },
  {
    name: "checkpoint_page",
    title: "Save a checkpoint",
    description: "Save the page's current state as a named version, e.g. before a risky edit ('Before Chili Piper changes'). Restore it later with restore_page_version.",
    scope: SCOPE_PAGES,
    readOnly: false,
    input: { pageId: id(), note: z.string().min(1).max(500) },
    run: async (ctx, args) => call(ctx, "POST", `/lp/pages/${Number(args.pageId)}/checkpoint`, { note: args.note }),
  },
  {
    name: "restore_page_version",
    title: "Restore a page version",
    description:
      "Put a saved version's content back on its page (blocks, title, CSS, SEO, variables). The current content is saved as a version first, so this can be undone. Slug and publish status are kept, so a live page stays live with the restored content. " +
      "For a deleted page (see list_deleted_pages) this brings it back as a draft with a new page id.",
    scope: SCOPE_PAGES,
    readOnly: false,
    destructive: true,
    input: { versionId: id(), note: note() },
    run: async (ctx, args) => {
      const res = (await call(ctx, "POST", `/lp/page-versions/${Number(args.versionId)}/restore`, args.note ? { note: args.note } : {})) as Row;
      const page = (res.page ?? {}) as Row;
      return { ...res, ...(page.id ? { editLink: links(ctx).page(page.id) } : {}) };
    },
  },
  {
    name: "list_deleted_pages",
    title: "List deleted pages",
    description: "Pages deleted in the last N days (default 90) that can be brought back with restore_page_version (pass the versionId shown).",
    scope: SCOPE_PAGES,
    readOnly: true,
    input: { days: z.number().int().min(1).max(365).optional() },
    run: async (ctx, args) => call(ctx, "GET", `/lp/pages/deleted${qs({ days: Number(args.days ?? 90) })}`),
  },

  /* ── publishing ── */

  {
    name: "publish_page",
    title: "Publish a page",
    description:
      "Publish a page so it's live on the web. ONLY call this after the rep has clearly said to publish this specific page in this conversation, and pass confirm: true. Fails if the rep can't publish (review required) or facts are waiting on review. Returns the live URL.",
    scope: SCOPE_PAGES,
    readOnly: false,
    destructive: true,
    input: { pageId: id(), confirm: z.literal(true).describe("Must be true: the rep explicitly asked to publish."), note: note() },
    run: async (ctx, args) => {
      if (args.confirm !== true) throw new ToolError("Ask the rep to confirm publishing first, then call again with confirm: true.");
      const saved = await savePage(ctx, Number(args.pageId), { status: "published", ...(args.note ? { versionNote: args.note } : {}) });
      return { published: saved.status === "published", ...(await pageHeader(ctx, saved)) };
    },
  },
  {
    name: "unpublish_page",
    title: "Unpublish a page",
    description:
      "Take a live page offline (back to draft); its URL stops working. ONLY call this after the rep has clearly said to unpublish this specific page, and pass confirm: true.",
    scope: SCOPE_PAGES,
    readOnly: false,
    destructive: true,
    input: { pageId: id(), confirm: z.literal(true).describe("Must be true: the rep explicitly asked to unpublish."), note: note() },
    run: async (ctx, args) => {
      if (args.confirm !== true) throw new ToolError("Ask the rep to confirm unpublishing first, then call again with confirm: true.");
      const saved = await savePage(ctx, Number(args.pageId), { status: "draft", ...(args.note ? { versionNote: args.note } : {}) });
      return { unpublished: saved.status !== "published", ...(await pageHeader(ctx, saved)) };
    },
  },
];

export const PAGE_TOOLS: ToolDef[] = [...CORE_TOOLS, ...pageExtrasTools];
