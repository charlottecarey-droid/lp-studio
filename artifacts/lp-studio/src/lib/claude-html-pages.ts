import { formInstructionLines } from "./claude-forms";

/**
 * Pages written as HTML by someone's own Claude.
 *
 * Two ways in: Claude drives LP Studio in a browser the person is signed in to
 * (the /pages/new-html screen), or Claude uses the LP Studio connector
 * (create_html_page / update_html_page). Either way the page is ONE custom-html
 * block, created as a draft.
 *
 * HTML_PAGE_RULES is the block's runtime contract in plain words
 * (BlockCustomHtml.tsx, lib/custom-html-cta.ts). The connector carries the same
 * rules (api-server/src/lib/mcp/pageTools.ts, HTML_PAGE_RULES): keep them in step.
 */
export const HTML_PAGE_PATH = "/pages/new-html";

export const HTML_PAGE_RULES: string[] = [
  "Write ONE complete HTML document: <!DOCTYPE html>, CSS in a <style> tag. Scripts are allowed.",
  "It runs in a sandboxed frame that grows to fit the content, so don't size the body with 100vh.",
  "Links open in the full browser tab. Use full https URLs for images and fonts.",
  "Lead forms: a form in the HTML sends nothing on its own, and Marketo, HubSpot or other embedded form scripts do NOT work in the frame, so never paste one in. Every form goes through an LP Studio form, which decides where leads go (Marketo, Salesforce, email alerts, Sheets).",
  "Before writing a form, ask me: (1) which LP Studio form its leads should go through. The \"Lead forms\" list on the New HTML page screen shows each form's name, ID, fields and where its leads go; if none fits, ask me to make one under Forms in LP Studio and give you its ID. If I don't know which, recommend one and say why in a line: prefer a form whose leads go to Marketo, whose fields fit what the page asks for, and that is used on the most live pages; then ask me to confirm. If nothing fits or it's a close call, say so and suggest I check with whoever manages our LP Studio forms or Marketo, rather than guessing. (2) Anything to change about its fields. (3) What to show after someone submits: a thank-you message, or the booking calendar.",
  "A form's Chili Piper handoff or redirect never runs from the HTML (only LP Studio's own form blocks do that), so a form set up for Chili Piper is fine to use as it is. Don't copy or change forms for that.",
  "Build the inputs from that form's fields (same labels, required ones required, same options). On submit call window.parent.postMessage({ __lpSubmitLead: { formId, email, firstName, lastName, company, phone, values: { \"<field label>\": value }, requestId } }, \"*\") with formId the form's number and values keyed by its exact field labels. The page replies { __lpLeadResult: { ok, requestId, reason } }: show the thank-you when ok is true, an error otherwise. Leads only save on the live page, not in previews (reason \"preview\").",
  "To open the page's booking calendar or LP Studio lead form from a button instead, call window.parent.postMessage({ __lpOpenCta: { mode: \"chilipiper\" | \"form\" | \"cta\", email } }, \"*\").",
];

/** Instructions a person gives their Claude so it can build LP Studio pages in a signed-in browser. */
/** One LP Studio form as the New HTML page screen lists it for Claude. */
export type FormListing = { id: number; name: string; fields: { label: string; type: string; required: boolean; options?: string[] }[]; routesTo: string[]; livePages: number };

/** The New HTML page screen's view of a workspace form (GET /api/lp/forms row). Mirrors formSummary in pageTools.ts. */
export function formListing(f: Record<string, unknown>, livePages = 0): FormListing {
  const steps = Array.isArray(f.steps) ? (f.steps as { fields?: Record<string, unknown>[] }[]) : [];
  const fields = steps.flatMap((st) => (Array.isArray(st?.fields) ? st.fields : []))
    .filter((fl) => fl && fl.type !== "hidden")
    .map((fl) => ({
      label: String(fl.label ?? ""),
      type: String(fl.type ?? "text"),
      required: !!fl.required,
      ...(Array.isArray(fl.options) && fl.options.length ? { options: fl.options.map(String) } : {}),
    }));
  const off = (c: unknown) => !!c && typeof c === "object" && (c as { enabled?: unknown }).enabled === false;
  const on = (c: unknown) => !!c && typeof c === "object" && !off(c) && Object.keys(c as object).length > 0;
  const routesTo = [
    !off(f.marketoConfig) && "Marketo (if connected)",
    !off(f.salesforceConfig) && "Salesforce (if connected)",
    Array.isArray(f.emailRecipients) && f.emailRecipients.length > 0 && "Email alerts",
    on(f.sheetsConfig) && "Google Sheets",
    typeof f.webhookUrl === "string" && f.webhookUrl && "Webhook",
  ].filter((x): x is string => typeof x === "string");
  return { id: Number(f.id), name: String(f.name ?? `Form ${f.id}`), fields, routesTo, livePages };
}

/** Forms with their live-page counts, most used first (ties keep the API's order). */
export function rankForms(rows: unknown, livePages: Record<string, number>): FormListing[] {
  const list = Array.isArray(rows) ? rows.map((f) => formListing(f as Record<string, unknown>, livePages[String((f as { id?: unknown }).id)] ?? 0)) : [];
  return list.map((f, i) => ({ f, i })).sort((a, b) => b.f.livePages - a.f.livePages || a.i - b.i).map(({ f }) => f);
}

export function buildBrowserInstructions(origin: string): string {
  const base = origin.replace(/\/+$/, "");
  return [
    "When I ask you to build or change an LP Studio page, write it as HTML and put it into LP Studio in my browser, where I'm signed in.",
    "",
    "To create a page:",
    `1. Open ${base}${HTML_PAGE_PATH}`,
    "2. Fill in Page title, and URL slug if I gave one.",
    "3. Paste the complete HTML into the Page HTML box and click Create draft page.",
    "4. Open the Preview link it shows and check the page on desktop and mobile widths. Fix anything that looks wrong.",
    "",
    "To change a page you made:",
    `1. Open ${base}${HTML_PAGE_PATH}?page=<page id> (the id is in the builder link, /builder/<id>).`,
    "2. Replace the HTML and click Save HTML.",
    "",
    "Rules for the HTML:",
    ...HTML_PAGE_RULES.map((r) => `- ${r}`),
    "",
    ...formInstructionLines(base),
    "",
    "Pages are created as drafts. Don't publish, unpublish or delete anything unless I ask in this chat. Tell me the builder link when you're done so I can review and publish it.",
  ].join("\n");
}

type Block = { id?: string; type?: string; props?: Record<string, unknown>; children?: Block[] };

/** Every custom-html block in a page, nested ones included, in page order. */
export function htmlBlocksOf(blocks: unknown): Block[] {
  const out: Block[] = [];
  const walk = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const b of list as Block[]) {
      if (!b || typeof b !== "object") continue;
      if (b.type === "custom-html") out.push(b);
      walk(b.children);
    }
  };
  walk(blocks);
  return out;
}

/** The one block this screen edits: the page's only custom-html block, or null when there are none or several. */
export function editableHtmlBlock(blocks: unknown): Block | null {
  const list = htmlBlocksOf(blocks);
  return list.length === 1 ? list[0] : null;
}

/** A copy of the page's blocks with the given block's HTML replaced. */
export function withHtml(blocks: unknown, blockId: string, html: string): unknown[] {
  const copy = structuredClone(Array.isArray(blocks) ? blocks : []) as Block[];
  const target = htmlBlocksOf(copy).find((b) => b.id === blockId);
  if (target) target.props = { ...(target.props ?? {}), html };
  return copy;
}

/** The block list for a brand-new HTML page. */
export function newHtmlPageBlocks(html: string): unknown[] {
  const id = `custom-html-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return [{ id, type: "custom-html", props: { html } }];
}

/** A URL slug from a title, like the server's. */
export function slugFromTitle(title: string): string {
  return (
    title
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^\w\s-]/g, "")
      .trim()
      .replace(/[\s_]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 80) || "page"
  );
}
