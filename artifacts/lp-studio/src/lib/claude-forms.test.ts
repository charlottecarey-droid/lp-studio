import { describe, it, expect } from "vitest";
import { FORM_BUILDER_PATH, formInstructionLines, parseDraftText } from "./claude-forms";
import { buildBrowserInstructions } from "./claude-html-pages";

describe("claude forms", () => {
  it("parses a pasted draft or says what's wrong", () => {
    expect(parseDraftText("")).toEqual({ error: "Paste the form draft (JSON)." });
    expect(parseDraftText("[1]")).toEqual({ error: "The draft must be a JSON object." });
    expect("error" in parseDraftText("{oops")).toBe(true);
    expect(parseDraftText('{"name":"x"}')).toEqual({ draft: { name: "x" } });
  });

  it("puts the form steps, with the list question, into the browser instructions", () => {
    const text = buildBrowserInstructions("https://lp.example.com/");
    expect(text).toContain(`https://lp.example.com${FORM_BUILDER_PATH}`);
    expect(text).toContain("Marketo list");
    expect(text).toContain("Never guess one");
    expect(text).toContain("Google Sheet");
    expect(text).toContain("as Editor");
    expect(formInstructionLines("x").length).toBeGreaterThan(3);
  });
});
