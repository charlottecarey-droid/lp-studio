import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

/**
 * Contract test for the Briefing Room's publication layout (Dec 2026).
 *
 * Pins: only published items reach visitors (drafts and scheduled tools stay
 * out of the page AND out of search); one item record serves several topics
 * and role briefings without duplication; the view lives in the URL and
 * unknown values fall back safely; search matches topic names, organisations,
 * guests and keywords; the home page renders the curated editor's briefing
 * with no fabricated dates; the library layout is untouched by default.
 */
import { StaticRenderContext } from "@/lib/reveal-fallback";
import { DEFAULT_BRAND } from "@/lib/brand-config";
import type { BriefingItem, BriefingPublication, BriefingRoomBlockProps } from "@/lib/block-types";
import { BRIEFING_ROOM_DEFAULT_PROPS, briefingViewMode } from "@/lib/briefing-room";
import {
  dateLabel,
  editorsBriefing,
  filterItems,
  groupOf,
  kindLabel,
  latestFeed,
  lengthLabel,
  newestFirst,
  parseView,
  roleById,
  roleItems,
  searchScore,
  topicPage,
  viewSearch,
  visibleItems,
} from "@/lib/briefing-publication";
import { BlockBriefingPublication } from "./BlockBriefingPublication";
import { BlockRenderer } from "./BlockRenderer";

const it_ = (over: Partial<BriefingItem>): BriefingItem => ({ key: "k", format: "article", collection: "c", title: "T", ...over });

const pub: BriefingPublication = {
  topics: [
    { id: "growth", label: "Growth", name: "Growth & Economics", question: "Where is our next opportunity?", leadKey: "story-b", toolKey: "calc", related: ["ops"] },
    { id: "ops", label: "Operations", name: "Operations & Visibility" },
  ],
  roles: [
    { id: "cfo", label: "CFO", title: "CFO briefing", headline: "The economics of growth.", itemKeys: ["story-b", "calc", "planner", "missing"] },
    { id: "coo", label: "COO", itemKeys: ["report-a"] },
  ],
  leadKey: "report-a",
  supportKeys: ["story-b"],
  podcastName: "The Margin Line",
};

const items: BriefingItem[] = [
  it_({ key: "report-a", format: "report", title: "The annual report", org: "Research team", meta: "40 pages", topics: ["ops", "growth"], roles: ["coo"], priority: 9, stat: { value: "96%", label: "want fewer vendors" } }),
  it_({ key: "story-b", format: "article", title: "Serving more patients", displayTitle: "What changes when one workflow changes?", org: "Enable Dental", guest: "Dr. Nathan Suter", topics: ["growth"], roles: ["cfo"], keywords: "chair time", meta: "Customer story" }),
  it_({ key: "pod-c", format: "podcast", title: "A conversation", org: "Acme Group", topics: ["growth"], audioUrl: "https://x.test/a.mp3" }),
  it_({ key: "calc", format: "tool", title: "Opportunity calculator", externalUrl: "https://x.test/calc", topics: ["growth"], free: true }),
  it_({ key: "planner", format: "tool", title: "Rollout planner", externalUrl: "https://x.test/planner", topics: ["ops"], status: "scheduled" }),
  it_({ key: "draft-d", format: "article", title: "Unreleased story", topics: ["growth"], status: "draft" }),
  it_({ key: "old-e", format: "guide", title: "Archived guide", topics: ["ops"], status: "archived" }),
];

const props: BriefingRoomBlockProps = {
  ...BRIEFING_ROOM_DEFAULT_PROPS,
  layout: "publication",
  brandLine: "The Briefing Room",
  collections: [{ id: "c", label: "All" }],
  items,
  publication: pub,
  gate: { enabled: true, subscribe: true },
  chilipiperUrl: "",
};

const render = (p: BriefingRoomBlockProps, editor = false) =>
  renderToStaticMarkup(
    createElement(StaticRenderContext.Provider, { value: true }, createElement(BlockBriefingPublication, { props: p, brand: DEFAULT_BRAND, blockId: "b1", onFieldChange: editor ? () => {} : undefined })),
  );

describe("briefing publication: visibility", () => {
  it("shows visitors only published items; the builder also sees drafts and scheduled, never archived", () => {
    expect(visibleItems(items, false).map((i) => i.key)).toEqual(["report-a", "story-b", "pod-c", "calc"]);
    expect(visibleItems(items, true).map((i) => i.key)).toEqual(["report-a", "story-b", "pod-c", "calc", "planner", "draft-d"]);
  });

  it("keeps unpublished items out of the rendered page", () => {
    const html = render(props);
    expect(html).not.toContain("Unreleased story");
    expect(html).not.toContain("Rollout planner");
    expect(html).not.toContain("Archived guide");
    expect(html).not.toContain("x.test/planner");
    const editor = render(props, true);
    expect(editor).toContain("Rollout planner");
    expect(editor).toContain("Not published");
    expect(editor).not.toContain("Archived guide");
  });
});

describe("briefing publication: one record, many places", () => {
  const live = visibleItems(items, false);

  it("puts an item on every topic it is tagged with", () => {
    expect(topicPage(pub.topics![0], live).all.map((i) => i.key)).toEqual(["report-a", "story-b", "pod-c", "calc"]);
    expect(topicPage(pub.topics![1], live).all.map((i) => i.key)).toEqual(["report-a"]);
  });

  it("curates a topic page: chosen lead, featured tool, tools kept out of the reading list", () => {
    const page = topicPage(pub.topics![0], live);
    expect(page.lead?.key).toBe("story-b");
    expect(page.tool?.key).toBe("calc");
    expect([...page.essentials, ...page.rest].some((i) => i.format === "tool")).toBe(false);
    expect([page.lead, ...page.essentials, ...page.rest].map((i) => i?.key).sort()).toEqual(["pod-c", "report-a", "story-b"]);
  });

  it("role briefings follow their key order and drop unknown or unpublished keys", () => {
    expect(roleItems(roleById(pub, "CFO")!, live).map((i) => i.key)).toEqual(["story-b", "calc"]);
  });

  it("editor's briefing uses the chosen lead and support, and ?featured= swaps the lead", () => {
    const b = editorsBriefing(props, live);
    expect(b.lead?.key).toBe("report-a");
    expect(b.support.map((i) => i.key)).toEqual(["story-b", "pod-c"]);
    const swapped = editorsBriefing(props, live, "story-b");
    expect(swapped.lead?.key).toBe("story-b");
    expect(swapped.support.map((i) => i.key)).not.toContain("story-b");
    expect(latestFeed(pub, live, [b.lead!, ...b.support])).toEqual([]);
  });
});

describe("briefing publication: search and filters", () => {
  const live = visibleItems(items, false);
  const keys = (f: Parameters<typeof filterItems>[1]) => filterItems(live, f, pub).map((i) => i.key);

  it("searches titles, organisations, guests, keywords, topics, formats and roles", () => {
    expect(keys({ q: "enable dental" })).toEqual(["story-b"]);
    expect(keys({ q: "suter" })).toEqual(["story-b"]);
    expect(keys({ q: "chair time" })).toEqual(["story-b"]);
    expect(keys({ q: "margin line" })).toEqual(["pod-c"]);
    expect(keys({ q: "cfo" })).toEqual(["story-b"]);
    expect(keys({ q: "operations" })).toEqual(["report-a"]);
    expect(keys({ q: "calculator" })).toEqual(["calc"]);
    expect(keys({ q: "nothing-like-this" })).toEqual([]);
  });

  it("never finds unpublished items", () => {
    expect(keys({ q: "unreleased" })).toEqual([]);
    expect(keys({ q: "planner" })).toEqual([]);
  });

  it("ranks a title match above a passing mention", () => {
    expect(searchScore(live[0], "annual", pub)).toBeGreaterThan(searchScore(live[1], "economics", pub));
  });

  it("combines topic, format and role filters", () => {
    expect(keys({ topic: "growth" })).toEqual(["report-a", "story-b", "pod-c", "calc"]);
    expect(keys({ topic: "growth", format: "podcast" })).toEqual(["pod-c"]);
    expect(keys({ topic: "growth", role: "cfo" })).toEqual(["story-b"]);
    expect(keys({ format: "tools" })).toEqual(["calc"]);
  });
});

describe("briefing publication: the view in the URL", () => {
  it("reads topic pages, the library, role briefings and bare searches", () => {
    expect(parseView("?topic=GROWTH", pub)).toEqual({ view: "topic", topic: "growth", format: undefined, q: undefined });
    expect(parseView("?view=library&format=podcast&q=remakes&topic=ops", pub)).toEqual({ view: "library", topic: "ops", format: "podcast", role: undefined, q: "remakes" });
    expect(parseView("?role=cfo", pub)).toEqual({ view: "role", role: "cfo" });
    expect(parseView("?q=dentures", pub)).toEqual({ view: "library", format: undefined, role: undefined, q: "dentures" });
    expect(parseView("?format=podcast", pub).view).toBe("library");
  });

  it("ignores unknown topics, roles and formats", () => {
    expect(parseView("?topic=nope", pub)).toEqual({ view: "home" });
    expect(parseView("?role=nope&utm_source=x", pub)).toEqual({ view: "home" });
    expect(parseView("?view=library&format=bogus", pub)).toEqual({ view: "library", topic: undefined, format: undefined, role: undefined, q: undefined });
    expect(parseView("", undefined)).toEqual({ view: "home" });
  });

  it("writes a shareable query string and keeps unrelated parameters", () => {
    expect(viewSearch({ view: "topic", topic: "growth" }, "")).toBe("?topic=growth");
    expect(viewSearch({ view: "role", role: "cfo" }, "?utm_source=email&topic=ops")).toBe("?utm_source=email&role=cfo");
    expect(viewSearch({ view: "library", format: "podcast", q: "lab data" }, "?featured=2")).toBe("?featured=2&view=library&format=podcast&q=lab+data");
    expect(viewSearch({ view: "home" }, "?topic=growth&q=x")).toBe("");
    const round = { view: "library" as const, topic: "ops", format: "research", role: "coo", q: "remakes" };
    expect(parseView(viewSearch(round, ""), pub)).toEqual(round);
  });
});

describe("briefing publication: labels and dates", () => {
  it("never invents a date", () => {
    expect(dateLabel(it_({}))).toBe("");
    expect(dateLabel(it_({ date: "soon" }))).toBe("");
    expect(dateLabel(it_({ date: "2026-03-14" }))).toBe("March 2026");
    const sorted = newestFirst([it_({ key: "a" }), it_({ key: "b", date: "2026-01-01" }), it_({ key: "c", date: "2026-06-01" })]);
    expect(sorted.map((i) => i.key)).toEqual(["c", "b", "a"]);
  });

  it("uses meta as a length only when it states one", () => {
    expect(lengthLabel(it_({ meta: "40 pages" }))).toBe("40 pages");
    expect(lengthLabel(it_({ meta: "Customer story" }))).toBe("");
  });

  it("labels formats and routes tools out to their page", () => {
    expect(kindLabel(it_({ format: "guide", kind: "Executive guide" }))).toBe("Executive guide");
    expect(kindLabel(it_({ format: "tool" }))).toBe("Interactive tool");
    expect(groupOf(it_({ format: "video" }))).toBe("stories");
    expect(briefingViewMode(it_({ format: "tool", summary: "x", externalUrl: "https://x.test" }))).toBe("external");
  });
});

describe("briefing publication: rendering", () => {
  it("renders the home page: masthead, topic navigation, editor's briefing, toolkit, roles", () => {
    const html = render(props);
    expect(html).toContain('data-briefing-layout="publication"');
    expect(html).toContain("The Briefing Room");
    expect(html).toContain('href="?topic=growth"');
    expect(html).toContain('href="?role=cfo"');
    expect(html).toContain('href="?view=library"');
    expect(html).toContain("What changes when one workflow changes?");
    expect(html).toContain('href="https://x.test/calc"');
    // No dates on any item, so the feed is not presented as "the latest".
    expect(html).not.toContain("The latest");
    expect(html).not.toMatch(/<img[^>]+src=""/);
  });

  it("offers an email-only subscribe with the updates tick box ticked", () => {
    const html = render(props);
    expect(html).toContain('type="email"');
    expect(html).toMatch(/type="checkbox"[^>]*checked=""/);
    expect(html).toContain("Email me when new briefings are published");
    expect(render({ ...props, gate: { enabled: false } })).not.toContain('type="email"');
  });

  it("is reached through the block renderer only when the layout asks for it", () => {
    const block = { id: "b", type: "briefing-room" as const, props };
    const pubHtml = renderToStaticMarkup(createElement(StaticRenderContext.Provider, { value: true }, createElement(BlockRenderer, { block, brand: DEFAULT_BRAND })));
    expect(pubHtml).toContain('data-briefing-layout="publication"');
    const lib = { id: "b", type: "briefing-room" as const, props: { ...props, layout: undefined } };
    const libHtml = renderToStaticMarkup(createElement(StaticRenderContext.Provider, { value: true }, createElement(BlockRenderer, { block: lib, brand: DEFAULT_BRAND })));
    expect(libHtml).not.toContain('data-briefing-layout="publication"');
    expect(libHtml).toContain("data-briefing-room");
  });
});
