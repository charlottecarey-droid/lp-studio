import { describe, it, expect } from "vitest";
import { buildBrowserInstructions, editableHtmlBlock, formListing, rankForms, htmlBlocksOf, HTML_PAGE_PATH, HTML_PAGE_RULES, newHtmlPageBlocks, slugFromTitle, withHtml } from "./claude-html-pages";

const page = [
  { id: "nav", type: "navbar", props: {} },
  { id: "sec", type: "section", props: {}, children: [{ id: "h1", type: "custom-html", props: { html: "<p>old</p>", extra: 1 } }] },
];

describe("claude html pages", () => {
  it("finds nested HTML blocks and edits only the chosen one", () => {
    expect(htmlBlocksOf(page).map((b) => b.id)).toEqual(["h1"]);
    expect(editableHtmlBlock(page)?.id).toBe("h1");
    const next = withHtml(page, "h1", "<p>new</p>") as typeof page;
    expect(htmlBlocksOf(next)[0].props).toEqual({ html: "<p>new</p>", extra: 1 });
    expect(htmlBlocksOf(page)[0].props?.html).toBe("<p>old</p>");
  });

  it("won't pick a block when there are none or several", () => {
    expect(editableHtmlBlock([])).toBeNull();
    const two = [{ id: "a", type: "custom-html", props: {} }, { id: "b", type: "custom-html", props: {} }];
    expect(editableHtmlBlock(two)).toBeNull();
  });

  it("makes a one-block page", () => {
    const [b] = newHtmlPageBlocks("<p>x</p>") as { id: string; type: string; props: { html: string } }[];
    expect(b.type).toBe("custom-html");
    expect(b.props.html).toBe("<p>x</p>");
    expect(b.id).toMatch(/^custom-html-/);
  });

  it("slugs titles like the server", () => {
    expect(slugFromTitle("Spring Lab Tour — 2027!")).toBe("spring-lab-tour-2027");
    expect(slugFromTitle("!!!")).toBe("page");
  });

  it("gives Claude the screen, the edit link, every rule and the draft-only line", () => {
    const text = buildBrowserInstructions("https://lp.example.com/");
    expect(text).toContain(`https://lp.example.com${HTML_PAGE_PATH}`);
    expect(text).toContain(`${HTML_PAGE_PATH}?page=<page id>`);
    for (const r of HTML_PAGE_RULES) expect(text).toContain(r);
    expect(text).toMatch(/Don't publish/);
    for (const k of ["__lpSubmitLead", "__lpLeadResult", "__lpOpenCta"]) expect(text).toContain(k);
  });
});

describe("formListing", () => {
  it("shows a form's visible fields and routing, and the rules say how to use it", () => {
    const f = formListing({
      id: 6, name: "Demo",
      steps: [{ fields: [{ label: "Email", type: "email", required: true }, { label: "gclid", type: "hidden" }] }],
      marketoConfig: { enabled: false }, sheetsConfig: { enabled: true, sheetId: "s" },
    });
    expect(f).toEqual({ id: 6, name: "Demo", fields: [{ label: "Email", type: "email", required: true }], routesTo: ["Salesforce (if connected)", "Google Sheets"], livePages: 0 });
    const rules = HTML_PAGE_RULES.join(" ");
    for (const k of ["formId", "values", "Marketo", "Lead forms", "recommend"]) expect(rules).toContain(k);
  });
});

describe("rankForms", () => {
  it("puts the most-used forms first and keeps the API order for ties", () => {
    const rows = [{ id: 1, name: "A" }, { id: 2, name: "B" }, { id: 3, name: "C" }];
    expect(rankForms(rows, { "3": 4, "1": 0 }).map((f) => [f.id, f.livePages])).toEqual([[3, 4], [1, 0], [2, 0]]);
    expect(rankForms(null, {})).toEqual([]);
  });
});
