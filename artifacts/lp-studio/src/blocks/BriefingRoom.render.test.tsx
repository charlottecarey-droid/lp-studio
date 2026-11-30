import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { writeFileSync, readFileSync, existsSync } from "node:fs";

/**
 * SSR smoke + contract test for the Briefing Room block (Nov 2026).
 *
 * Pins: the default props render under the neutral DEFAULT_BRAND with no
 * Dandy strings and no broken `<img src="">`; collections render as tabs
 * with counts; the featured item defaults to the first report; with the gate
 * on, free items carry a "Free" flag and the rest a lock; the view-mode,
 * tracking-kind and gate helpers route each format correctly.
 */
import { StaticRenderContext } from "@/lib/reveal-fallback";
import { DEFAULT_BRAND } from "@/lib/brand-config";
import { BLOCK_REGISTRY } from "@/lib/block-types";
import type { BriefingItem, BriefingRoomBlockProps } from "@/lib/block-types";
import {
  BRIEFING_ROOM_DEFAULT_PROPS,
  briefingAsset,
  briefingNeedsGate,
  briefingViewMode,
  featuredItem,
  featuredParamFrom,
  itemForFeaturedParam,
  itemsByCollection,
  uniqueItemKey,
  matchesQuery,
  paragraphs,
} from "@/lib/briefing-room";
import { BlockBriefingRoom } from "./BlockBriefingRoom";

const render = (props: BriefingRoomBlockProps) =>
  renderToStaticMarkup(createElement(StaticRenderContext.Provider, { value: true }, createElement(BlockBriefingRoom, { props, brand: DEFAULT_BRAND, blockId: "b1" })));

const item = (over: Partial<BriefingItem>): BriefingItem => ({ key: "k", format: "article", collection: "c", title: "T", ...over });

describe("briefing-room block", () => {
  it("is registered with neutral defaults", () => {
    const def = BLOCK_REGISTRY.find((b) => b.type === "briefing-room");
    expect(def).toBeTruthy();
    expect(JSON.stringify(def!.defaultProps())).not.toMatch(/dandy/i);
  });

  it("renders the default props: masthead, tabs with counts, cards, closing", () => {
    const html = render(BRIEFING_ROOM_DEFAULT_PROPS);
    expect(html).toContain("The Briefing Room");
    expect(html).toContain("Customer stories");
    expect(html).toMatch(/All <span>3<\/span>/);
    expect(html).toContain("A two-minute customer story");
    expect(html).toContain(BRIEFING_ROOM_DEFAULT_PROPS.closingHeadline!);
    expect(html).not.toContain('src=""');
  });

  it("flags free items and locks the rest when the gate is on", () => {
    const html = render({ ...BRIEFING_ROOM_DEFAULT_PROPS, gate: { enabled: true } });
    expect(html).toContain("brm-free"); // list rows in the default (no-photo) layout
    expect(html).toContain('aria-label="Unlock to open"');
    expect(html).toContain("Unlock all");
  });

  it("routes each format to the right viewer and tracking kind", () => {
    expect(briefingViewMode(item({ format: "video", videoUrl: "https://youtu.be/x" }))).toBe("player");
    expect(briefingViewMode(item({ format: "podcast", audioUrl: "https://x/a.mp3" }))).toBe("audio");
    expect(briefingViewMode(item({ format: "report", fileUrl: "/r.pdf" }))).toBe("document");
    expect(briefingViewMode(item({ format: "guide", dek: "d" }))).toBe("article");
    expect(briefingViewMode(item({ format: "event" }))).toBe("event");
    expect(briefingViewMode(item({ format: "article", externalUrl: "https://x" }))).toBe("external");
    expect(briefingAsset(item({ format: "podcast", audioUrl: "https://x/a.mp3" })).kind).toBe("video");
    expect(briefingAsset(item({ format: "report", fileUrl: "/r.pdf" })).kind).toBe("pdf");
    expect(briefingAsset(item({ format: "article", summary: "s" })).kind).toBe("text");
    expect(briefingAsset(item({ format: "event" })).kind).toBe("link");
  });

  it("gates only non-free items, never in the editor or after an unlock", () => {
    const gate = { enabled: true };
    expect(briefingNeedsGate(item({}), gate, { unlocked: false, isEditor: false })).toBe(true);
    expect(briefingNeedsGate(item({ free: true }), gate, { unlocked: false, isEditor: false })).toBe(false);
    expect(briefingNeedsGate(item({}), gate, { unlocked: true, isEditor: false })).toBe(false);
    expect(briefingNeedsGate(item({}), gate, { unlocked: false, isEditor: true })).toBe(false);
    expect(briefingNeedsGate(item({}), { enabled: false }, { unlocked: false, isEditor: false })).toBe(false);
  });

  it("groups, searches, features and splits paragraphs", () => {
    const cols = [{ id: "a", label: "A" }, { id: "b", label: "B" }];
    const its = [item({ key: "1", collection: "b" }), item({ key: "2", collection: "zzz", format: "report" })];
    const g = itemsByCollection(cols, its);
    expect(g[0].items.map((i) => i.key)).toEqual(["2"]);
    expect(g[1].items.map((i) => i.key)).toEqual(["1"]);
    expect(matchesQuery(item({ org: "Apex Dental" }), "apex")).toBe(true);
    expect(featuredItem({ items: its })?.key).toBe("2");
    expect(featuredItem({ items: its, featuredKey: "1" })?.key).toBe("1");
    expect(paragraphs("a\n\n b \n\n\n")).toEqual(["a", "b"]);
  });

  // Preview helper: BRM_PROPS=<json file> BRM_OUT=<html file> renders a real page's props.
  it("optionally dumps a preview", () => {
    const src = process.env.BRM_PROPS;
    const out = process.env.BRM_OUT;
    if (!src || !out || !existsSync(src)) return;
    const props = JSON.parse(readFileSync(src, "utf8")) as BriefingRoomBlockProps;
    const brand = { ...DEFAULT_BRAND, primaryColor: "#003A30", accentColor: "#C7E738", brandName: "Dandy" };
    const html = renderToStaticMarkup(createElement(StaticRenderContext.Provider, { value: true }, createElement(BlockBriefingRoom, { props, brand, blockId: "b1" })));
    writeFileSync(out, `<!doctype html><html><head><meta charset="utf-8"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet"><style>@font-face{font-family:"Bagoss Standard";src:url(https://app.lpstudio.ai/api/lp/fonts/BagossStandard-Regular.woff2) format("woff2")}body{margin:0}</style></head><body>${html}</body></html>`);
  });

  it("?featured= picks the masthead item by 1-based position or key, and ignores misses", () => {
    const items = [item({ key: "a", format: "report" }), item({ key: "b-story" }), item({ key: "c" })];
    const props = { featuredKey: "c", items };
    expect(featuredParamFrom("?utm=x&featured=2")).toBe("2");
    expect(featuredParamFrom("")).toBe("");
    expect(featuredItem(props)?.key).toBe("c");
    expect(featuredItem(props, "2")?.key).toBe("b-story");
    expect(featuredItem(props, "B-Story")?.key).toBe("b-story");
    expect(featuredItem(props, "9")?.key).toBe("c");
    expect(featuredItem(props, "nope")?.key).toBe("c");
    expect(featuredItem({ items }, "")?.key).toBe("a");
    expect(itemForFeaturedParam(items, "0")).toBeUndefined();
  });

  it("makes unique, url-safe item keys", () => {
    expect(uniqueItemKey("The 2026 Report!", [])).toBe("the-2026-report");
    expect(uniqueItemKey("The 2026 Report!", ["the-2026-report"])).toBe("the-2026-report-2");
    expect(uniqueItemKey("???", [])).toBe("item");
  });

  it("renders editable text with image buttons in the builder, without nested buttons", () => {
    const withPhotos = { ...BRIEFING_ROOM_DEFAULT_PROPS, items: BRIEFING_ROOM_DEFAULT_PROPS.items.map((i) => ({ ...i, thumbnailUrl: "/x.jpg" })) };
    const build = (props: BriefingRoomBlockProps) =>
      renderToStaticMarkup(
        createElement(StaticRenderContext.Provider, { value: true }, createElement(BlockBriefingRoom, { props, brand: DEFAULT_BRAND, blockId: "b1", onFieldChange: () => {} })),
      );
    for (const props of [withPhotos, BRIEFING_ROOM_DEFAULT_PROPS]) {
      const html = build(props);
      expect(html).toContain("data-inline-image");
      expect(html).not.toMatch(/<button[^>]*class="brm-(card|row|feature)/);
      expect(html).toContain("A two-minute customer story");
    }
    // Cards and the featured block are plain wrappers in the builder, real buttons live.
    expect(build(withPhotos)).toContain('<div class="brm-card');
    expect(render(withPhotos)).toContain('<button class="brm-card');
  });
});
