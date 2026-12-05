/**
 * Briefing Room — pure helpers for the "briefing-room" block (Nov 2026).
 *
 * The block is a premium, executive-grade content library: customer stories,
 * podcast episodes, research reports, guides and events, organised into
 * collections, every item opening in an on-page viewer. It reuses the
 * Content Hub engine: the same email gate (one unlock opens everything, and
 * is remembered for the whole site), the same asset beacons
 * (/api/lp/track/asset → Analytics → Resources) and the same lead
 * attribution. Items marked `free` form a sampler that opens without the gate.
 */
import type { BriefingCollection, BriefingFormat, BriefingItem, BriefingRoomBlockProps } from "@/lib/block-types";
import type { HubAsset } from "@/blocks/hub/hub-assets";

export const BRIEFING_FORMAT_LABEL: Record<BriefingFormat, string> = {
  video: "Video",
  podcast: "Podcast",
  report: "Report",
  article: "Story",
  guide: "Guide",
  event: "Event",
  tool: "Tool",
};

/** The verb on an item's action ("Watch", "Listen", "Read", "Register"). */
export function briefingVerb(item: BriefingItem): string {
  switch (item.format) {
    case "video":
      return "Watch";
    case "podcast":
      return item.videoUrl ? "Watch" : "Listen";
    case "event":
      return "View event";
    case "tool":
      return "Open";
    default:
      return "Read";
  }
}

/** What the viewer shows for an item. */
export type BriefingViewMode = "player" | "audio" | "document" | "article" | "event" | "external";

export function briefingViewMode(item: BriefingItem): BriefingViewMode {
  const has = (s?: string) => !!(s ?? "").trim();
  if ((item.format === "video" || item.format === "podcast") && has(item.videoUrl)) return "player";
  if (item.format === "podcast" && has(item.audioUrl)) return "audio";
  if ((item.format === "report" || item.format === "guide") && has(item.fileUrl)) return "document";
  if (item.format === "tool") return "external";
  if (item.format === "event") return "event";
  if (has(item.dek) || (item.sections?.length ?? 0) > 0 || has(item.summary)) return "article";
  return has(item.externalUrl) ? "external" : "article";
}

/** The Content Hub asset an item is tracked as (kinds the tracking endpoint accepts). */
export function briefingAsset(item: BriefingItem): HubAsset {
  const mode = briefingViewMode(item);
  const kind: HubAsset["kind"] = mode === "player" || mode === "audio" ? "video" : mode === "document" ? "pdf" : mode === "event" || mode === "external" ? "link" : "text";
  return {
    key: item.key || undefined,
    kind,
    title: item.title,
    description: item.summary,
    fileUrl: item.fileUrl,
    videoUrl: item.videoUrl || item.audioUrl,
    externalUrl: item.externalUrl,
    thumbnailUrl: item.thumbnailUrl,
    meta: item.meta,
    downloadable: mode === "document",
  };
}

/** True when opening this item must go through the email gate first. */
export function briefingNeedsGate(
  item: BriefingItem,
  gate: BriefingRoomBlockProps["gate"],
  opts: { unlocked: boolean; isEditor: boolean },
): boolean {
  if (!gate?.enabled || opts.isEditor || opts.unlocked) return false;
  return !item.free;
}

/** Items that belong to a collection, in authored order. Unknown collection ids fall into the first collection. */
export function itemsByCollection(collections: BriefingCollection[], items: BriefingItem[]): { collection: BriefingCollection; items: BriefingItem[] }[] {
  const ids = new Set(collections.map((c) => c.id));
  const first = collections[0]?.id;
  return collections.map((c) => ({
    collection: c,
    items: items.filter((it) => (ids.has(it.collection) ? it.collection : first) === c.id),
  }));
}

/** Free-text match on title, organisation, byline, summary and format. */
export function matchesQuery(item: BriefingItem, q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  return [item.title, item.org, item.byline, item.summary, item.meta, BRIEFING_FORMAT_LABEL[item.format]].some((v) => (v ?? "").toLowerCase().includes(s));
}

/** The `featured` value from a URL query string ("?featured=2" → "2"); "" when absent. */
export function featuredParamFrom(search: string | undefined | null): string {
  try {
    return (new URLSearchParams(search ?? "").get(FEATURED_PARAM) ?? "").trim();
  } catch {
    return "";
  }
}

/** Query-string name for picking the masthead feature: `?featured=2` or `?featured=item-key`. */
export const FEATURED_PARAM = "featured";

/**
 * The item a `featured` URL value points at: an item key (case-insensitive), else a
 * 1-based position in the authored item order. Undefined when it matches nothing.
 */
export function itemForFeaturedParam(items: BriefingItem[], param: string | undefined | null): BriefingItem | undefined {
  const v = (param ?? "").trim();
  if (!v) return undefined;
  const lower = v.toLowerCase();
  const byKey = items.find((i) => i.key && i.key.toLowerCase() === lower);
  if (byKey) return byKey;
  if (/^\d+$/.test(v)) return items[Number(v) - 1];
  return undefined;
}

/**
 * The featured item: the URL override (`?featured=`), else `featuredKey`, else the first
 * report, else the first item. A URL value that matches nothing is ignored.
 */
export function featuredItem(props: Pick<BriefingRoomBlockProps, "featuredKey" | "items">, override?: string | null): BriefingItem | undefined {
  const items = props.items ?? [];
  return (
    itemForFeaturedParam(items, override) ??
    items.find((i) => i.key && i.key === props.featuredKey) ??
    items.find((i) => i.format === "report") ??
    items[0]
  );
}

/** A URL-safe key from a title, unique among `taken`. */
export function uniqueItemKey(title: string, taken: string[]): string {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "item";
  const used = new Set(taken.map((k) => k.toLowerCase()));
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/** Paragraphs from a body string (blank line between paragraphs). */
export function paragraphs(body: string | undefined): string[] {
  return (body ?? "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
}

export const BRIEFING_ROOM_DEFAULT_PROPS: BriefingRoomBlockProps = {
  brandLine: "The Briefing Room",
  logoUrl: "",
  eyebrow: "For leadership teams",
  headline: "Lessons from the leaders\nbuilding what's next.",
  intro: "Customer stories, research and candid conversations, all in one place. Watch, read and listen right here.",
  navCtaLabel: "Book a briefing",
  chilipiperUrl: "",
  featuredKey: "",
  collections: [
    { id: "stories", label: "Customer stories", title: "How leaders did it", description: "Real results from organizations like yours." },
    { id: "research", label: "Research", title: "Data for planning", description: "Reports and frameworks for leadership teams." },
  ],
  items: [
    { key: "sample-report", format: "report", collection: "research", title: "The annual industry report", summary: "What senior decision-makers told us, and a practical path forward.", meta: "24 pages", fileUrl: "", free: true },
    { key: "sample-video", format: "video", collection: "stories", title: "A two-minute customer story", org: "Customer name", summary: "How one team rolled out a new workflow across every location.", meta: "2 min", videoUrl: "" },
    { key: "sample-story", format: "article", collection: "stories", title: "From fragmented to focused", org: "Customer name", summary: "The challenge, what changed and the results.", stat: { value: "29%", label: "lower remake rate" }, dek: "", sections: [{ heading: "The challenge", body: "" }] },
  ],
  gate: { enabled: false, alertSlack: false, modalFormSource: "simple", modalHeadline: "Unlock the full briefing room", modalSubheadline: "Enter your details once and everything here opens instantly. No login, nothing to remember.", modalSubmitText: "Unlock", modalSuccessMessage: "You're in. Opening it now." },
  closingHeadline: "See what this could look like for your organization.",
  closingBody: "Walk through the research and these results with our team.",
  closingCtaLabel: "Book a private briefing",
};
