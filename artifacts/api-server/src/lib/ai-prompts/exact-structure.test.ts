import { describe, it, expect } from "vitest";
import {
  buildExactStructureDirective,
  detectExactStructureRequest,
  dropCtaAboveLeadForm,
  dropUnrequestedChrome,
  pruneEmptyFooterColumns,
  requestedChromeKinds,
  type ChromeKind,
} from "./exact-structure";

describe("detectExactStructureRequest", () => {
  it.each([
    "make an about us page using the about us block only and a 3 pillar card block and a footer and thats it",
    "Build a page with only these blocks: a hero, a stats bar and a footer.",
    "Use just a hero block and a testimonial section.",
    "A pricing section and an FAQ section, nothing else.",
    "Hero, benefits grid, footer. No other blocks.",
    "Three sections only: hero, features, footer",
    "A hero and a form — that’s it",
  ])("treats %j as an exact list", (prompt) => {
    expect(detectExactStructureRequest(prompt)).toBe(true);
  });

  it.each([
    "",
    "Build a landing page for our crown and bridge offer aimed at DSOs.",
    "We are the only lab that offers a five-day turnaround. Make a page about it.",
    "Add a hero, a stats section and a strong CTA.",
    "Only mention pricing briefly.",
    "That's it for the background, now write a page about dentures.",
  ])("leaves %j as an ordinary request", (prompt) => {
    expect(detectExactStructureRequest(prompt)).toBe(false);
  });
});

describe("requestedChromeKinds / directive", () => {
  it("picks up only the chrome the request names", () => {
    const kinds = requestedChromeKinds("about block, 3 pillar card block and a footer and that's it");
    expect([...kinds]).toEqual(["footer"]);
  });

  it("names the chrome that must not be added", () => {
    const text = buildExactStructureDirective(new Set<ChromeKind>(["footer"]));
    expect(text).toContain("Emit ONLY those blocks");
    expect(text).toContain("hero");
    expect(text).toContain("navigation header");
    expect(text).not.toContain("footer block");
  });
});

describe("dropUnrequestedChrome", () => {
  const kinds: Record<string, ChromeKind[] | null> = {
    "nav-header": ["nav"],
    hero: ["hero"],
    "about-team": null,
    "benefits-grid": null,
    "bottom-cta": ["cta"],
    form: ["form"],
    footer: ["footer"],
  };
  const kindsOf = (b: { type?: unknown }) => kinds[String(b.type)] ?? null;

  it("keeps the named blocks and drops chrome nobody asked for", () => {
    const blocks = ["nav-header", "hero", "about-team", "benefits-grid", "bottom-cta", "form", "footer"].map((type) => ({ type }));
    const out = dropUnrequestedChrome(blocks, new Set<ChromeKind>(["footer"]), kindsOf);
    expect(out.blocks.map((b) => b.type)).toEqual(["about-team", "benefits-grid", "footer"]);
    expect(out.dropped).toEqual(["nav-header", "hero", "bottom-cta", "form"]);
  });

  it("keeps chrome the request named", () => {
    const blocks = [{ type: "hero" }, { type: "bottom-cta" }];
    const out = dropUnrequestedChrome(blocks, new Set<ChromeKind>(["hero"]), kindsOf);
    expect(out.blocks.map((b) => b.type)).toEqual(["hero"]);
  });

  it("never empties the page", () => {
    const blocks = [{ type: "hero" }, { type: "bottom-cta" }];
    const out = dropUnrequestedChrome(blocks, new Set<ChromeKind>(), kindsOf);
    expect(out.blocks).toHaveLength(2);
    expect(out.dropped).toEqual([]);
  });
});

describe("pruneEmptyFooterColumns", () => {
  it("removes headings with no working link and keeps the rest", () => {
    const blocks = [
      {
        type: "footer",
        props: {
          columns: [
            { title: "Sections", links: [] },
            { title: "Company", links: [{ label: "Contact", url: "#get-started" }, { label: "Careers", url: "#" }] },
            { title: "Resources", links: [{ label: "", url: "https://example.com" }] },
            { title: "Legal" },
          ],
        },
      },
    ];
    expect(pruneEmptyFooterColumns(blocks)).toBe(3);
    expect(blocks[0].props.columns).toEqual([
      { title: "Company", links: [{ label: "Contact", url: "#get-started" }] },
    ]);
  });

  it("ignores other blocks and footers without columns", () => {
    const blocks = [{ type: "hero", props: { columns: [{ title: "x", links: [] }] } }, { type: "footer", props: {} }];
    expect(pruneEmptyFooterColumns(blocks)).toBe(0);
    expect((blocks[0].props as { columns: unknown[] }).columns).toHaveLength(1);
  });
});

describe("dropCtaAboveLeadForm", () => {
  const isPlainCta = (b: { type?: unknown }) => b?.type === "bottom-cta";

  it("drops a plain CTA sitting directly above the injected form", () => {
    const blocks = [{ type: "hero" }, { type: "benefits-grid" }, { type: "bottom-cta" }, { id: "lead", type: "form" }, { type: "footer" }];
    expect(dropCtaAboveLeadForm(blocks, "lead", isPlainCta)).toBe("bottom-cta");
    expect(blocks.map((b) => b.type)).toEqual(["hero", "benefits-grid", "form", "footer"]);
  });

  it("leaves a CTA separated from the form by content", () => {
    const blocks = [{ type: "bottom-cta" }, { type: "benefits-grid" }, { id: "lead", type: "form" }];
    expect(dropCtaAboveLeadForm(blocks, "lead", isPlainCta)).toBeNull();
    expect(blocks).toHaveLength(3);
  });

  it("does nothing when no form was injected", () => {
    const blocks = [{ type: "hero" }, { type: "bottom-cta" }, { type: "footer" }];
    expect(dropCtaAboveLeadForm(blocks, "lead", isPlainCta)).toBeNull();
  });
});
