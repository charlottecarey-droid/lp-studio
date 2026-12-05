/**
 * Briefing Room, publication layout — pure helpers (Dec 2026).
 *
 * `layout: "publication"` turns the Briefing Room block into a topic-led
 * executive publication: a compact masthead, a sticky topic bar, an editor's
 * briefing (one lead story, two supporting), then a topic index, the podcast,
 * interactive tools, role briefings and experiences. Topic pages, the full
 * searchable library and role briefings are views of the same block, held in
 * the URL (`?topic=growth`, `?view=library&format=podcast&q=remakes`,
 * `?role=cfo`) so each can be shared.
 *
 * Every item is ONE record in `props.items`; topics, roles, formats and the
 * curated slots only point at item keys, so nothing is duplicated. Items
 * whose status is not "published" never reach visitors.
 */
import type {
  BriefingItem,
  BriefingPublication,
  BriefingRole,
  BriefingRoomBlockProps,
  BriefingTopic,
} from "@/lib/block-types";
import { featuredItem } from "@/lib/briefing-room";

/* ── Visibility ─────────────────────────────────────────────────────────── */

/** True when visitors may see the item (a missing status means published). */
export function isPublished(item: BriefingItem): boolean {
  return (item.status ?? "published") === "published";
}

/** Items a reader may see. The builder also shows drafts and scheduled items (never archived). */
export function visibleItems(items: BriefingItem[], isEditor: boolean): BriefingItem[] {
  return isEditor ? items.filter((i) => i.status !== "archived") : items.filter(isPublished);
}

/* ── Formats (secondary navigation) ─────────────────────────────────────── */

export type BriefingGroupId = "research" | "stories" | "podcast" | "guides" | "tools" | "experiences";

export const BRIEFING_GROUPS: { id: BriefingGroupId; label: string }[] = [
  { id: "research", label: "Research" },
  { id: "stories", label: "Customer stories" },
  { id: "podcast", label: "Podcast" },
  { id: "guides", label: "Guides" },
  { id: "tools", label: "Interactive tools" },
  { id: "experiences", label: "Events and experiences" },
];

export function groupOf(item: BriefingItem): BriefingGroupId {
  switch (item.format) {
    case "report":
      return "research";
    case "podcast":
      return "podcast";
    case "guide":
      return "guides";
    case "tool":
      return "tools";
    case "event":
      return "experiences";
    default:
      return "stories";
  }
}

export function groupLabel(id: BriefingGroupId, pub?: BriefingPublication): string {
  if (id === "podcast" && pub?.podcastName?.trim()) return pub.podcastName.trim();
  return BRIEFING_GROUPS.find((g) => g.id === id)?.label ?? id;
}

const KIND_DEFAULT: Record<BriefingItem["format"], string> = {
  report: "Research",
  article: "Customer story",
  video: "Video",
  podcast: "Podcast",
  guide: "Guide",
  tool: "Interactive tool",
  event: "Event",
};

/** The format label a reader sees ("Customer story", "Executive guide"). */
export function kindLabel(item: BriefingItem): string {
  return item.kind?.trim() || KIND_DEFAULT[item.format] || "Resource";
}

/** `meta` only when it states a length ("40 pages", "4 min"); older items use it as a format label. */
export function lengthLabel(item: BriefingItem): string {
  const m = (item.meta ?? "").trim();
  return /\d/.test(m) ? m : "";
}

/** The headline shown on the page. The approved title stays on the record. */
export function headlineOf(item: BriefingItem): string {
  return item.displayTitle?.trim() || item.title;
}

/** "March 2026" from "2026-03-14"; "" when the date is missing or malformed. */
export function dateLabel(item: BriefingItem): string {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec((item.date ?? "").trim());
  if (!m) return "";
  const month = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][Number(m[2]) - 1];
  return month ? `${month} ${m[1]}` : "";
}

export function anyDated(items: BriefingItem[]): boolean {
  return items.some((i) => !!dateLabel(i));
}

/* ── Topics and roles ───────────────────────────────────────────────────── */

export function topicName(t: BriefingTopic): string {
  return t.name?.trim() || t.label;
}

export function topicById(pub: BriefingPublication | undefined, id: string | undefined): BriefingTopic | undefined {
  const v = (id ?? "").trim().toLowerCase();
  return v ? (pub?.topics ?? []).find((t) => t.id.toLowerCase() === v) : undefined;
}

export function roleById(pub: BriefingPublication | undefined, id: string | undefined): BriefingRole | undefined {
  const v = (id ?? "").trim().toLowerCase();
  return v ? (pub?.roles ?? []).find((r) => r.id.toLowerCase() === v) : undefined;
}

/** The item's primary topic (its first known topic id). */
export function primaryTopic(item: BriefingItem, pub: BriefingPublication | undefined): BriefingTopic | undefined {
  for (const id of item.topics ?? []) {
    const t = topicById(pub, id);
    if (t) return t;
  }
  return undefined;
}

export function inTopic(item: BriefingItem, topicId: string): boolean {
  const v = topicId.toLowerCase();
  return (item.topics ?? []).some((t) => t.toLowerCase() === v);
}

/** Curated order: priority (high first), then the authored order. Stable. */
export function curated(items: BriefingItem[]): BriefingItem[] {
  return items
    .map((it, i) => ({ it, i }))
    .sort((a, b) => (b.it.priority ?? 0) - (a.it.priority ?? 0) || a.i - b.i)
    .map((x) => x.it);
}

/** Newest first; undated items keep curated order after the dated ones. */
export function newestFirst(items: BriefingItem[]): BriefingItem[] {
  const c = curated(items);
  return c
    .map((it, i) => ({ it, i, d: dateLabel(it) ? (it.date as string) : "" }))
    .sort((a, b) => (a.d && b.d ? b.d.localeCompare(a.d) : a.d ? -1 : b.d ? 1 : 0) || a.i - b.i)
    .map((x) => x.it);
}

function pick(items: BriefingItem[], keys: string[] | undefined): BriefingItem[] {
  const out: BriefingItem[] = [];
  for (const k of keys ?? []) {
    const it = items.find((i) => i.key && i.key === k);
    if (it && !out.includes(it)) out.push(it);
  }
  return out;
}

/** Items a role briefing shows, in the curated order of its keys. Unknown or unpublished keys drop out. */
export function roleItems(role: BriefingRole, items: BriefingItem[]): BriefingItem[] {
  return pick(items, role.itemKeys);
}

/** The editor's briefing: one lead and up to two supporting stories. `override` is the ?featured= value. */
export function editorsBriefing(
  props: Pick<BriefingRoomBlockProps, "featuredKey" | "publication">,
  items: BriefingItem[],
  override?: string | null,
): { lead?: BriefingItem; support: BriefingItem[] } {
  const pub = props.publication;
  const stories = items.filter((i) => i.format !== "tool" && i.format !== "event");
  const lead =
    (override ? featuredItem({ featuredKey: "", items }, override) : undefined) ??
    pick(items, pub?.leadKey ? [pub.leadKey] : [])[0] ??
    (stories.length ? featuredItem({ featuredKey: props.featuredKey, items: stories }) : undefined);
  const chosen = pick(items, pub?.supportKeys).filter((i) => i !== lead);
  const fill = curated(stories).filter((i) => i !== lead && !chosen.includes(i));
  return { lead, support: [...chosen, ...fill].slice(0, 2) };
}

/** The mixed feed under the editor's briefing: chosen keys, else curated order, minus what is already above it. */
export function latestFeed(pub: BriefingPublication | undefined, items: BriefingItem[], exclude: BriefingItem[], limit = 6): BriefingItem[] {
  const chosen = pick(items, pub?.latestKeys).filter((i) => !exclude.includes(i));
  if (chosen.length) return chosen.slice(0, limit);
  const pool = items.filter((i) => !exclude.includes(i) && i.format !== "tool" && i.format !== "event");
  return (anyDated(pool) ? newestFirst(pool) : curated(pool)).slice(0, limit);
}

/** A topic page's curated top: the lead, two or three essentials, the featured tool and everything else. */
export function topicPage(topic: BriefingTopic, items: BriefingItem[]): { lead?: BriefingItem; essentials: BriefingItem[]; tool?: BriefingItem; rest: BriefingItem[]; all: BriefingItem[] } {
  const all = curated(items.filter((i) => inTopic(i, topic.id)));
  const stories = all.filter((i) => i.format !== "tool");
  const lead = pick(stories, topic.leadKey ? [topic.leadKey] : [])[0] ?? stories[0];
  const chosen = pick(stories, topic.essentialKeys).filter((i) => i !== lead);
  // With few items, keep them out of "essential" so "All perspectives" is not left empty.
  const auto = stories.length > 4 ? stories.filter((i) => i !== lead && !chosen.includes(i)) : [];
  const essentials = [...chosen, ...auto].slice(0, chosen.length ? 3 : 2);
  const tool = pick(items, topic.toolKey ? [topic.toolKey] : [])[0] ?? all.find((i) => i.format === "tool");
  const rest = stories.filter((i) => i !== lead && !essentials.includes(i));
  return { lead, essentials, tool, rest, all };
}

/** One representative headline for the topic index. */
export function topicHeadline(topic: BriefingTopic, items: BriefingItem[]): BriefingItem | undefined {
  return topicPage(topic, items).lead;
}

/* ── Search and filters ─────────────────────────────────────────────────── */

export interface BriefingFilters {
  q?: string;
  topic?: string;
  format?: string;
  role?: string;
}

/** Everything a reader might search an item by, lower-cased. */
export function searchText(item: BriefingItem, pub: BriefingPublication | undefined): string {
  const topics = (item.topics ?? []).map((id) => topicById(pub, id)).filter((t): t is BriefingTopic => !!t);
  const roles = (item.roles ?? []).map((id) => roleById(pub, id)).filter((r): r is BriefingRole => !!r);
  return [
    item.title,
    item.displayTitle,
    item.org,
    item.guest,
    item.byline,
    item.summary,
    item.dek,
    item.keywords,
    kindLabel(item),
    groupLabel(groupOf(item), pub),
    ...topics.flatMap((t) => [t.label, t.name, t.question]),
    ...roles.flatMap((r) => [r.label, r.title]),
    ...(item.roles ?? []),
    item.quote?.name,
    item.quote?.role,
  ]
    .filter(Boolean)
    .join(" \n ")
    .toLowerCase();
}

function terms(q: string | undefined): string[] {
  return (q ?? "").toLowerCase().split(/\s+/).map((t) => t.trim()).filter(Boolean);
}

/** Relevance of an item for a query: 0 = no match. Every word must appear somewhere. */
export function searchScore(item: BriefingItem, q: string | undefined, pub: BriefingPublication | undefined): number {
  const ts = terms(q);
  if (!ts.length) return 1;
  const all = searchText(item, pub);
  if (!ts.every((t) => all.includes(t))) return 0;
  const title = `${item.title} ${item.displayTitle ?? ""}`.toLowerCase();
  const who = `${item.org ?? ""} ${item.guest ?? ""} ${item.byline ?? ""}`.toLowerCase();
  return ts.reduce((n, t) => n + (title.includes(t) ? 4 : who.includes(t) ? 3 : 1), 0);
}

/** Items matching every active filter. With a query, most relevant first; otherwise curated order. */
export function filterItems(items: BriefingItem[], f: BriefingFilters, pub: BriefingPublication | undefined): BriefingItem[] {
  const pool = curated(items).filter(
    (i) =>
      (!f.topic || inTopic(i, f.topic)) &&
      (!f.format || groupOf(i) === f.format) &&
      (!f.role || (i.roles ?? []).some((r) => r.toLowerCase() === f.role!.toLowerCase())),
  );
  if (!terms(f.q).length) return pool;
  return pool
    .map((it, i) => ({ it, i, s: searchScore(it, f.q, pub) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.it);
}

/** Topics to suggest when a search finds nothing: those that still have items. */
export function suggestTopics(pub: BriefingPublication | undefined, items: BriefingItem[]): BriefingTopic[] {
  return (pub?.topics ?? []).filter((t) => items.some((i) => inTopic(i, t.id)));
}

/* ── The view, kept in the URL ──────────────────────────────────────────── */

export type BriefingView =
  | { view: "home" }
  | { view: "topic"; topic: string; format?: string; q?: string }
  | { view: "library"; topic?: string; format?: string; role?: string; q?: string }
  | { view: "role"; role: string };

const VIEW_PARAMS = ["view", "topic", "format", "role", "q"] as const;

function validGroup(v: string | null): string | undefined {
  const s = (v ?? "").trim().toLowerCase();
  return BRIEFING_GROUPS.some((g) => g.id === s) ? s : undefined;
}

/** The view a query string asks for. Unknown topics, roles and formats are ignored. */
export function parseView(search: string | undefined | null, pub: BriefingPublication | undefined): BriefingView {
  let p: URLSearchParams;
  try {
    p = new URLSearchParams(search ?? "");
  } catch {
    return { view: "home" };
  }
  const topic = topicById(pub, p.get("topic") ?? undefined)?.id;
  const role = roleById(pub, p.get("role") ?? undefined)?.id;
  const format = validGroup(p.get("format"));
  const q = (p.get("q") ?? "").trim().slice(0, 120) || undefined;
  const view = (p.get("view") ?? "").trim().toLowerCase();
  if (view === "library") return { view: "library", topic, format, role, q };
  if (topic) return { view: "topic", topic, format, q };
  if (role && !q && !format) return { view: "role", role };
  if (q || format || role) return { view: "library", format, role, q };
  return { view: "home" };
}

/** The query string for a view, keeping every unrelated parameter (UTMs, ?featured=). "" for a bare home. */
export function viewSearch(v: BriefingView, current: string | undefined | null): string {
  let p: URLSearchParams;
  try {
    p = new URLSearchParams(current ?? "");
  } catch {
    p = new URLSearchParams();
  }
  for (const k of VIEW_PARAMS) p.delete(k);
  const set = (k: string, val: string | undefined) => {
    if (val) p.set(k, val);
  };
  if (v.view === "topic") {
    set("topic", v.topic);
    set("format", v.format);
    set("q", v.q);
  } else if (v.view === "library") {
    p.set("view", "library");
    set("topic", v.topic);
    set("format", v.format);
    set("role", v.role);
    set("q", v.q);
  } else if (v.view === "role") {
    set("role", v.role);
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

/* ── Defaults ───────────────────────────────────────────────────────────── */

/** Neutral copy for a new publication; a page's own `publication` values win. */
export const BRIEFING_PUBLICATION_DEFAULTS: Required<
  Pick<
    BriefingPublication,
    | "tagline"
    | "latestHeadline"
    | "topicsHeadline"
    | "podcastHeadline"
    | "toolkitHeadline"
    | "toolkitBody"
    | "rolesHeadline"
    | "experiencesEyebrow"
    | "experiencesHeadline"
    | "libraryHeadline"
    | "libraryBody"
    | "subscribeHeadline"
    | "subscribeBody"
    | "briefingHeadline"
    | "briefingBody"
  >
> = {
  tagline: "Research, perspectives and conversations for leadership teams.",
  latestHeadline: "Ideas worth your attention.",
  topicsHeadline: "Explore by topic.",
  podcastHeadline: "Conversations worth having.",
  toolkitHeadline: "Put the thinking to work.",
  toolkitBody: "Explore your own organization with interactive tools built for leadership teams.",
  rolesHeadline: "Perspectives for your role.",
  experiencesEyebrow: "In the room",
  experiencesHeadline: "Go beyond the page.",
  libraryHeadline: "Looking for something specific?",
  libraryBody: "Explore the complete collection of research, customer stories, conversations and practical resources.",
  subscribeHeadline: "A little perspective goes a long way.",
  subscribeBody: "Research, conversations and perspectives, in one place.",
  briefingHeadline: "Make it relevant to your organization.",
  briefingBody: "Connect with our team to explore how these ideas could apply to you.",
};

export function pubCopy(pub: BriefingPublication | undefined, key: keyof typeof BRIEFING_PUBLICATION_DEFAULTS): string {
  const v = pub?.[key];
  return typeof v === "string" && v.trim() ? v : BRIEFING_PUBLICATION_DEFAULTS[key];
}
