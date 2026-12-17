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
  "Forms don't send anywhere on their own. To save a lead on this page (it routes like any LP Studio form), call window.parent.postMessage({ __lpSubmitLead: { email, firstName, lastName, company, phone, requestId } }, \"*\"). Only those fields are kept. The page replies with a message { __lpLeadResult: { ok, requestId, reason } }; show a thank-you when ok is true.",
  "To open the page's booking calendar or lead form from a button, call window.parent.postMessage({ __lpOpenCta: { mode: \"chilipiper\" | \"form\" | \"cta\", email } }, \"*\").",
];

/** Instructions a person gives their Claude so it can build LP Studio pages in a signed-in browser. */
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
