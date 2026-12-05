import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, ArrowUpRight, Check, ChevronDown, Link2, Lock, Play, Search, X } from "lucide-react";
import type { BrandConfig } from "@/lib/brand-config";
import type { BriefingItem, BriefingMotif, BriefingPublication, BriefingRoomBlockProps, BriefingTopic } from "@/lib/block-types";
import { usePageContext } from "@/lib/page-context";
import { HUB_BODY, HUB_DISPLAY, resolveHubPalette } from "@/lib/hub-theme";
import { buildAttributionBody } from "@/lib/global-form-submission";
import { CtaButton } from "@/components/CtaButton";
import { InlineText } from "@/components/InlineText";
import { HubGateModal } from "./hub/HubGate";
import { readHubUnlock, writeHubUnlock, type HubGateConfig } from "./hub/hub-gate";
import { trackHubAsset, trackHubInteraction, type HubTrackContext } from "./hub/hub-assets";
import { briefingAsset, briefingNeedsGate, briefingVerb, briefingViewMode, featuredParamFrom } from "@/lib/briefing-room";
import {
  BRIEFING_GROUPS,
  anyDated,
  dateLabel,
  editorsBriefing,
  filterItems,
  groupLabel,
  groupOf,
  headlineOf,
  inTopic,
  kindLabel,
  latestFeed,
  lengthLabel,
  newestFirst,
  parseView,
  primaryTopic,
  pubCopy,
  roleById,
  roleItems,
  suggestTopics,
  topicById,
  topicHeadline,
  topicName,
  topicPage,
  viewSearch,
  visibleItems,
  type BriefingGroupId,
  type BriefingView,
} from "@/lib/briefing-publication";
import { Viewer } from "./BlockBriefingRoom";

/* ----------------------------------------------------------------------------
 * Briefing Room, publication layout — type "briefing-room", layout "publication"
 *
 * A topic-led executive publication built on the Briefing Room's items, gate,
 * viewer and tracking. One page, four views held in the URL: the home page
 * (editor's briefing, selected perspectives, topic index, podcast, toolkit,
 * role briefings, experiences), a page per topic, the searchable library and
 * a briefing per executive role. See lib/briefing-publication.ts.
 * -------------------------------------------------------------------------- */

interface Props {
  props: BriefingRoomBlockProps;
  brand: BrandConfig;
  blockId?: string;
  onFieldChange?: (updated: BriefingRoomBlockProps) => void;
}

type PubTextKey =
  | "tagline"
  | "latestHeadline"
  | "topicsHeadline"
  | "podcastHeadline"
  | "podcastBody"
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
  | "briefingBody";

function hex(c: string | undefined, fallback: string): string {
  return c && /^#[0-9a-f]{6}$/i.test(c.trim()) ? c.trim() : fallback;
}
function mix(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return "#" + pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, "0")).join("");
}

const PAGE = 8;

const NavCtx = createContext<{ go: (v: BriefingView) => void; isEditor: boolean }>({ go: () => {}, isEditor: false });

/** A link to another view of the publication: a real URL, handled in place. */
function ViewLink({ to, className, children, current, label }: { to: BriefingView; className?: string; children: ReactNode; current?: boolean; label?: string }) {
  const { go, isEditor } = useContext(NavCtx);
  return (
    <a
      className={className}
      href={isEditor ? "#" : viewSearch(to, "") || "?"}
      aria-current={current ? "page" : undefined}
      aria-label={label}
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        go(to);
      }}
    >
      {children}
    </a>
  );
}

export function BlockBriefingPublication({ props, brand, blockId, onFieldChange }: Props) {
  const isEditor = !!onFieldChange;
  const { pageId, sessionId } = usePageContext();
  const ctx = useMemo(() => ({ pageId, sessionId, blockId }), [pageId, sessionId, blockId]);
  const pub: BriefingPublication = props.publication ?? {};
  const allItems = props.items ?? [];
  const items = useMemo(() => visibleItems(allItems, isEditor), [allItems, isEditor]);
  const topics = pub.topics ?? [];
  const roles = pub.roles ?? [];
  const gate = props.gate;

  const deep = hex(brand.primaryColor, "#003A30");
  const accent = hex(brand.accentColor, "#C7E738");
  const vars = {
    "--brm-deep": deep,
    "--brm-accent": accent,
    "--brm-night": mix(deep, "#000000", 0.72),
    "--brm-night2": mix(deep, "#000000", 0.6),
    "--brm-paper": "#FFFFFF",
    "--brm-stone": "#F4F4F1",
    "--brm-ink": mix(deep, "#000000", 0.35),
    "--brm-display": HUB_DISPLAY,
    "--brm-body": HUB_BODY,
  } as CSSProperties;

  /* ── View state, mirrored in the URL ── */
  const [view, setView] = useState<BriefingView>({ view: "home" });
  const [featuredParam, setFeaturedParam] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [viewing, setViewing] = useState<BriefingItem | null>(null);
  const [pending, setPending] = useState<BriefingItem | "subscribe" | null>(null);
  const [draft, setDraft] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [sort, setSort] = useState<"curated" | "newest">("curated");
  const [roleTab, setRoleTab] = useState("");
  const [copied, setCopied] = useState(false);
  const openedAt = useRef(0);
  const rootRef = useRef<HTMLElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const pubRef = useRef(pub);
  pubRef.current = pub;

  useEffect(() => setUnlocked(!!readHubUnlock()), []);
  useEffect(() => {
    if (isEditor) return;
    const read = () => {
      const v = parseView(window.location.search, pubRef.current);
      setView(v);
      setDraft(("q" in v && v.q) || "");
      setLimit(PAGE);
    };
    read();
    setFeaturedParam(featuredParamFrom(window.location.search));
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, [isEditor]);

  const go = useCallback(
    (v: BriefingView, opts: { replace?: boolean; keepScroll?: boolean } = {}) => {
      setView(v);
      if (!opts.keepScroll) {
        setLimit(PAGE);
        setDraft(("q" in v && v.q) || "");
      }
      if (!isEditor && typeof window !== "undefined") {
        const url = window.location.pathname + viewSearch(v, window.location.search) + window.location.hash;
        try {
          window.history[opts.replace ? "replaceState" : "pushState"](null, "", url);
        } catch {
          /* history can be blocked in embeds; the view still changes */
        }
        if (!opts.replace) {
          if (v.view === "topic") trackHubInteraction(ctx, "section", { detail: `topic:${v.topic}` });
          else if (v.view === "role") trackHubInteraction(ctx, "audience", { detail: v.role });
          else if (v.view === "library" && v.format) trackHubInteraction(ctx, "section", { detail: `format:${v.format}` });
          else if (v.view === "library") trackHubInteraction(ctx, "section", { detail: "library" });
        }
      }
      if (!opts.keepScroll && typeof window !== "undefined") {
        requestAnimationFrame(() => {
          const root = rootRef.current;
          if (!root) return;
          if (!isEditor) window.scrollTo({ top: Math.max(0, root.getBoundingClientRect().top + window.scrollY) });
          root.querySelector<HTMLElement>("[data-brp-title]")?.focus({ preventScroll: true });
        });
      }
    },
    [isEditor, ctx],
  );

  /* Search: typing anywhere searches the library (or the open topic), debounced. */
  const viewRef = useRef(view);
  viewRef.current = view;
  const onSearch = (value: string) => {
    setDraft(value);
  };
  useEffect(() => {
    const cur = viewRef.current;
    const curQ = ("q" in cur && cur.q) || "";
    const q = draft.trim();
    if (q === curQ) return;
    const t = setTimeout(() => {
      const v = viewRef.current;
      const next: BriefingView =
        v.view === "topic" ? { ...v, q: q || undefined } : v.view === "library" ? { ...v, q: q || undefined } : { view: "library", q: q || undefined };
      if (v.view !== "topic" && v.view !== "library" && !q) return;
      setLimit(PAGE);
      go(next, { replace: v.view === next.view, keepScroll: true });
    }, 250);
    return () => clearTimeout(t);
  }, [draft, go]);
  useEffect(() => {
    const q = ("q" in view && view.q) || "";
    if (isEditor || q.length < 2) return;
    const n = filterItems(items, { q, topic: "topic" in view ? view.topic : undefined, format: "format" in view ? view.format : undefined }, pub).length;
    const t = setTimeout(() => trackHubInteraction(ctx, "search", { detail: q, value: n }), 900);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, isEditor, ctx, items]);

  /* ── Opening items: gate, viewer, tracking ── */
  const hubGate: HubGateConfig = { ...(gate ?? {}), enabled: !!gate?.enabled, mode: "first-open" };
  const gatePalette = useMemo(() => resolveHubPalette({ theme: "midnight", surface: "dark" }, brand, "library"), [brand]);
  const needsGate = useCallback(
    (item: BriefingItem) => item.format !== "tool" && briefingNeedsGate(item, gate, { unlocked, isEditor }),
    [gate, unlocked, isEditor],
  );
  const reallyOpen = useCallback(
    (item: BriefingItem) => {
      const asset = briefingAsset(item);
      if (briefingViewMode(item) === "external") {
        trackHubAsset(ctx, asset, "open");
        if (item.externalUrl && !isEditor) window.open(item.externalUrl, item.format === "tool" ? "_self" : "_blank", "noopener");
        return;
      }
      trackHubAsset(ctx, asset, "view");
      openedAt.current = Date.now();
      setViewing(item);
    },
    [ctx, isEditor],
  );
  const open = useCallback(
    (item: BriefingItem) => {
      if (needsGate(item)) {
        setPending(item);
        return;
      }
      reallyOpen(item);
    },
    [needsGate, reallyOpen],
  );
  const close = useCallback(() => {
    if (viewing && openedAt.current) {
      const seconds = Math.round((Date.now() - openedAt.current) / 1000);
      if (seconds > 0) trackHubAsset(ctx, briefingAsset(viewing), "time", { value: seconds });
    }
    openedAt.current = 0;
    setViewing(null);
  }, [viewing, ctx]);
  const switchTo = useCallback(
    (item: BriefingItem) => {
      close();
      open(item);
    },
    [close, open],
  );
  const onUnlocked = () => {
    setUnlocked(true);
    const p = pending;
    setPending(null);
    if (p && p !== "subscribe") reallyOpen(p);
  };
  const locked = !!gate?.enabled && !unlocked && !isEditor;
  /** Email-only subscribe with the updates tick box; a Marketo-embedded form keeps the shared gate modal. */
  const ownSubscribe = gate?.subscribe !== false && gate?.modalFormSource !== "marketo";

  /* ── Editing helpers (builder only) ── */
  const pubField = (key: PubTextKey) => (onFieldChange ? (v: string) => onFieldChange({ ...props, publication: { ...pub, [key]: v } }) : undefined);
  const copy = (key: PubTextKey) => (key === "podcastBody" ? pub.podcastBody ?? "" : pubCopy(pub, key));
  const setItemTitle = (item: BriefingItem) =>
    onFieldChange
      ? (v: string) => onFieldChange({ ...props, items: allItems.map((it) => (it === item ? (item.displayTitle?.trim() ? { ...it, displayTitle: v } : { ...it, title: v }) : it)) })
      : undefined;

  const cta = (label: string, className: string, children?: ReactNode) =>
    props.chilipiperUrl ? (
      <CtaButton ctaAction="chilipiper" chilipiperUrl={props.chilipiperUrl} brand={brand} source="briefing-room" modalTheme="dark" className={className}>
        {children ?? label}
      </CtaButton>
    ) : null;

  const card = { pub, locked, needsGate, open, isEditor, setItemTitle };

  /* ── Derived content ── */
  const { lead, support } = editorsBriefing(props, items, isEditor ? "" : featuredParam);
  const latest = latestFeed(pub, items, [lead, ...support].filter((i): i is BriefingItem => !!i));
  const dated = anyDated(latest);
  const episodes = items.filter((i) => groupOf(i) === "podcast");
  const episodeLead = episodes.find((i) => i.key && i.key === pub.podcastFeatureKey) ?? episodes[0];
  const tools = items.filter((i) => i.format === "tool");
  const experiences = items.filter((i) => groupOf(i) === "experiences");
  const activeRole = roleById(pub, roleTab) ?? roles[0];
  const podcastName = groupLabel("podcast", pub);
  const showSubscribe = !!gate?.enabled;

  const head = (eyebrow: string | undefined, key: PubTextKey, bodyKey?: PubTextKey, aside?: ReactNode, id?: string) => (
    <div className="brp-shead">
      <div>
        {eyebrow ? <p className="brp-eyebrow">{eyebrow}</p> : null}
        <h2 className="brp-h2" id={id}>
          <InlineText as="span" value={copy(key)} onUpdate={pubField(key)} />
        </h2>
        {bodyKey && (copy(bodyKey) || isEditor) ? (
          <p className="brp-lead">
            <InlineText as="span" value={copy(bodyKey)} onUpdate={pubField(bodyKey)} multiline />
          </p>
        ) : null}
      </div>
      {aside}
    </div>
  );

  const home = (
    <>
      {lead ? (
        <section className="brp-sec brp-sec--first" aria-label="The editor's briefing">
          <div className="brp-wrap">
            <p className="brp-rule-label">The editor&rsquo;s briefing</p>
            <div className="brp-brief">
              <LeadStory item={lead} {...card} eager />
              {support.length ? (
                <div className="brp-brief-side">
                  {support.map((it, i) => (
                    <SupportStory key={it.key || i} item={it} {...card} image={i === 0} />
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}

      {latest.length ? (
        <section className="brp-sec brp-sec--tight" aria-labelledby="brp-latest">
          <div className="brp-wrap">
            {head(dated ? "The latest" : "Selected perspectives", "latestHeadline", undefined, (
              <ViewLink to={{ view: "library" }} className="brp-more">
                View all perspectives <ArrowRight size={15} aria-hidden />
              </ViewLink>
            ), "brp-latest")}
            <ul className="brp-feed">
              {latest.map((it, i) => (
                <li key={it.key || i}>
                  <Row item={it} {...card} dense />
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      {topics.length ? (
        <section className="brp-sec brp-sec--stone" aria-labelledby="brp-topics-h">
          <div className="brp-wrap">
            {head("Explore what matters to you", "topicsHeadline", undefined, undefined, "brp-topics-h")}
            <ul className="brp-index">
              {topics.map((t) => {
                const rep = topicHeadline(t, items);
                return (
                  <li key={t.id}>
                    <ViewLink to={{ view: "topic", topic: t.id }} className="brp-entry">
                      <span className="brp-entry-top">
                        <span className="brp-entry-name">{topicName(t)}</span>
                        {t.motif ? <Motif kind={t.motif} className="brp-entry-motif" /> : null}
                      </span>
                      <span className="brp-entry-q">{t.question || t.description || topicName(t)}</span>
                      {rep ? <span className="brp-entry-rep">{headlineOf(rep)}</span> : null}
                      <span className="brp-go">
                        Explore {t.label.toLowerCase()} <ArrowRight size={15} aria-hidden />
                      </span>
                    </ViewLink>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>
      ) : null}

      {episodeLead ? (
        <section className="brp-sec brp-sec--dark" aria-labelledby="brp-pod-h">
          <div className="brp-wrap">
            {head(podcastName, "podcastHeadline", "podcastBody", (
              <ViewLink to={{ view: "library", format: "podcast" }} className="brp-more">
                Explore all episodes <ArrowRight size={15} aria-hidden />
              </ViewLink>
            ), "brp-pod-h")}
            <div className="brp-pod">
              <Episode item={episodeLead} {...card} />
              {episodes.length > 1 ? (
                <ul className="brp-pod-list">
                  {episodes
                    .filter((e) => e !== episodeLead)
                    .slice(0, 3)
                    .map((e, i) => (
                      <li key={e.key || i}>
                        <Row item={e} {...card} dense square />
                      </li>
                    ))}
                </ul>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}

      {tools.length ? (
        <section className="brp-sec" aria-labelledby="brp-tools-h">
          <div className="brp-wrap">
            {head("The executive toolkit", "toolkitHeadline", "toolkitBody", undefined, "brp-tools-h")}
            <ul className={`brp-tools brp-tools--${Math.min(tools.length, 4)}`}>
              {tools.slice(0, 4).map((t, i) => (
                <li key={t.key || i}>
                  <Tool item={t} {...card} ctx={ctx} wide={tools.length === 1} />
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      {roles.length && activeRole ? (
        <section className="brp-sec brp-sec--stone" aria-labelledby="brp-roles-h">
          <div className="brp-wrap brp-roles">
            <div>
              {head("Curated briefings", "rolesHeadline", undefined, undefined, "brp-roles-h")}
              <div className="brp-tabs" role="tablist" aria-label="Role">
                {roles.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    role="tab"
                    id={`brp-role-tab-${r.id}`}
                    aria-selected={r.id === activeRole.id}
                    aria-controls="brp-role-panel"
                    tabIndex={r.id === activeRole.id ? 0 : -1}
                    className="brp-tab"
                    onClick={() => {
                      setRoleTab(r.id);
                      if (!isEditor) trackHubInteraction(ctx, "audience", { detail: r.id });
                    }}
                    onKeyDown={(e) => {
                      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
                      const i = roles.findIndex((x) => x.id === activeRole.id);
                      const n = roles[(i + (e.key === "ArrowRight" ? 1 : roles.length - 1)) % roles.length];
                      setRoleTab(n.id);
                      requestAnimationFrame(() => document.getElementById(`brp-role-tab-${n.id}`)?.focus());
                    }}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>
            <div id="brp-role-panel" role="tabpanel" aria-labelledby={`brp-role-tab-${activeRole.id}`} className="brp-role-panel">
              <p className="brp-role-h">{activeRole.headline || activeRole.title || activeRole.label}</p>
              <ul className="brp-rows">
                {roleItems(activeRole, items)
                  .slice(0, 4)
                  .map((it, i) => (
                    <li key={it.key || i}>
                      <Row item={it} {...card} dense />
                    </li>
                  ))}
              </ul>
              <ViewLink to={{ view: "role", role: activeRole.id }} className="brp-more">
                Open the {activeRole.title || `${activeRole.label} briefing`} <ArrowRight size={15} aria-hidden />
              </ViewLink>
            </div>
          </div>
        </section>
      ) : null}

      {experiences.length ? (
        <section className="brp-sec" aria-labelledby="brp-exp-h">
          <div className="brp-wrap">
            {head(copy("experiencesEyebrow"), "experiencesHeadline", undefined, experiences.length > 1 ? (
              <ViewLink to={{ view: "library", format: "experiences" }} className="brp-more">
                Explore all experiences <ArrowRight size={15} aria-hidden />
              </ViewLink>
            ) : undefined, "brp-exp-h")}
            <Experience item={experiences[0]} {...card} />
            {experiences.length > 1 ? (
              <ul className="brp-rows">
                {experiences.slice(1, 4).map((it, i) => (
                  <li key={it.key || i}>
                    <Row item={it} {...card} dense />
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </section>
      ) : null}
    </>
  );

  /* ── Topic page ── */
  const topicView = (() => {
    if (view.view !== "topic") return null;
    const t = topicById(pub, view.topic);
    if (!t) return null;
    const page = topicPage(t, items);
    const filtering = !!(view.format || view.q);
    const stories = page.all.filter((i) => i.format !== "tool");
    const pool = filtering ? filterItems(stories, { q: view.q, format: view.format }, pub) : page.rest;
    const sorted = sort === "newest" && anyDated(pool) ? newestFirst(pool) : pool;
    const groups = BRIEFING_GROUPS.filter((g) => g.id !== "tools" && stories.some((i) => groupOf(i) === g.id));
    const related = (t.related ?? []).map((id) => topicById(pub, id)).filter((x): x is BriefingTopic => !!x);
    return (
      <>
        <header className="brp-vhead">
          <div className="brp-wrap brp-vhead-in">
            <div>
              <p className="brp-crumb">
                <ViewLink to={{ view: "home" }}>{props.brandLine || "Briefing Room"}</ViewLink> <span aria-hidden>/</span> Topic
              </p>
              <h1 className="brp-h1" tabIndex={-1} data-brp-title>
                {topicName(t)}
              </h1>
              {t.description ? <p className="brp-lead">{t.description}</p> : null}
            </div>
            {t.motif ? <Motif kind={t.motif} className="brp-vhead-motif" /> : null}
          </div>
        </header>
        {view.q ? null : page.lead ? (
          <section className="brp-sec brp-sec--first" aria-label="Essential reading">
            <div className="brp-wrap">
              <p className="brp-rule-label">Essential reading</p>
              <div className={`brp-brief${page.essentials.length ? "" : " brp-brief--solo"}`}>
                <LeadStory item={page.lead} {...card} eager />
                {page.essentials.length ? (
                  <div className="brp-brief-side">
                    {page.essentials.map((it, i) => (
                      <SupportStory key={it.key || i} item={it} {...card} image={i === 0 && page.essentials.length < 3} />
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          </section>
        ) : (
          <section className="brp-sec brp-sec--first">
            <div className="brp-wrap">
              <p className="brp-empty">Nothing has been published on this topic yet.</p>
            </div>
          </section>
        )}
        {page.rest.length || filtering ? (
          <section className={`brp-sec ${view.q ? "brp-sec--first" : "brp-sec--tight"}`} aria-labelledby="brp-all-h">
            <div className="brp-wrap">
              <div className="brp-shead">
                <h2 className="brp-h2 brp-h2--sm" id="brp-all-h">
                  {view.q ? `Results in ${topicName(t)}` : "All perspectives"}
                </h2>
              </div>
              <div className="brp-filters">
                <div className="brp-filter" role="group" aria-label="Format">
                  <ViewLink to={{ view: "topic", topic: t.id, q: view.q }} className="brp-fl" current={!view.format}>
                    All formats
                  </ViewLink>
                  {groups.map((g) => (
                    <ViewLink key={g.id} to={{ view: "topic", topic: t.id, format: g.id, q: view.q }} className="brp-fl" current={view.format === g.id}>
                      {groupLabel(g.id, pub)}
                    </ViewLink>
                  ))}
                </div>
                {anyDated(stories) ? <SortSelect value={sort} onChange={setSort} /> : null}
              </div>
              <Results
                pool={sorted}
                limit={limit}
                onMore={() => setLimit((n) => n + PAGE)}
                card={card}
                status={filtering ? <Status n={sorted.length} view={view} pub={pub} onClear={() => go({ view: "topic", topic: t.id }, { keepScroll: true })} /> : null}
                empty={
                  <Empty q={view.q} topics={suggestTopics(pub, items).filter((x) => x.id !== t.id)} onClear={() => go({ view: "topic", topic: t.id }, { keepScroll: true })} />
                }
              />
            </div>
          </section>
        ) : null}
        {page.tool ? (
          <section className="brp-sec brp-sec--tight" aria-label="Put it into practice">
            <div className="brp-wrap">
              <p className="brp-rule-label">Put it into practice</p>
              <Tool item={page.tool} {...card} ctx={ctx} wide />
            </div>
          </section>
        ) : null}
        {related.length ? (
          <section className="brp-sec brp-sec--stone" aria-label="Related topics">
            <div className="brp-wrap">
              <p className="brp-rule-label">Related topics</p>
              <ul className="brp-index brp-index--related">
                {related.map((r) => (
                  <li key={r.id}>
                    <ViewLink to={{ view: "topic", topic: r.id }} className="brp-entry">
                      <span className="brp-entry-top">
                        <span className="brp-entry-name">{topicName(r)}</span>
                        {r.motif ? <Motif kind={r.motif} className="brp-entry-motif" /> : null}
                      </span>
                      <span className="brp-entry-q">{r.question || topicName(r)}</span>
                      <span className="brp-go">
                        Explore {r.label.toLowerCase()} <ArrowRight size={15} aria-hidden />
                      </span>
                    </ViewLink>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        ) : null}
      </>
    );
  })();

  /* ── Library ── */
  const libraryView = (() => {
    if (view.view !== "library") return null;
    const pool = filterItems(items, view, pub);
    const sorted = sort === "newest" && !view.q && anyDated(pool) ? newestFirst(pool) : pool;
    const groups = BRIEFING_GROUPS.filter((g) => items.some((i) => groupOf(i) === g.id));
    const fmt = view.format as BriefingGroupId | undefined;
    const title = fmt && !view.topic && !view.role && !view.q ? groupLabel(fmt, pub) : "The library";
    return (
      <>
        <header className="brp-vhead">
          <div className="brp-wrap">
            <p className="brp-crumb">
              <ViewLink to={{ view: "home" }}>{props.brandLine || "Briefing Room"}</ViewLink> <span aria-hidden>/</span> {fmt && title !== "The library" ? "Collection" : "Library"}
            </p>
            <h1 className="brp-h1" tabIndex={-1} data-brp-title>
              {title}
            </h1>
            {view.q || view.topic || view.format || view.role ? null : <p className="brp-lead">{copy("libraryBody")}</p>}
          </div>
        </header>
        <section className="brp-sec brp-sec--first">
          <div className="brp-wrap">
            <div className="brp-filters brp-filters--stack">
              {topics.length ? (
                <div className="brp-filter" role="group" aria-label="Topic">
                  <span className="brp-filter-l">Topic</span>
                  <ViewLink to={{ ...view, topic: undefined }} className="brp-fl" current={!view.topic}>
                    All
                  </ViewLink>
                  {topics.map((t) => (
                    <ViewLink key={t.id} to={{ ...view, topic: t.id }} className="brp-fl" current={view.topic === t.id}>
                      {t.label}
                    </ViewLink>
                  ))}
                </div>
              ) : null}
              <div className="brp-filter" role="group" aria-label="Format">
                <span className="brp-filter-l">Format</span>
                <ViewLink to={{ ...view, format: undefined }} className="brp-fl" current={!view.format}>
                  All
                </ViewLink>
                {groups.map((g) => (
                  <ViewLink key={g.id} to={{ ...view, format: g.id }} className="brp-fl" current={view.format === g.id}>
                    {groupLabel(g.id, pub)}
                  </ViewLink>
                ))}
              </div>
              {roles.length ? (
                <div className="brp-filter" role="group" aria-label="Role">
                  <span className="brp-filter-l">Role</span>
                  <ViewLink to={{ ...view, role: undefined }} className="brp-fl" current={!view.role}>
                    All
                  </ViewLink>
                  {roles.map((r) => (
                    <ViewLink key={r.id} to={{ ...view, role: r.id }} className="brp-fl" current={view.role === r.id}>
                      {r.label}
                    </ViewLink>
                  ))}
                </div>
              ) : null}
            </div>
            <Results
              pool={sorted}
              limit={limit + 4}
              onMore={() => setLimit((n) => n + PAGE)}
              card={card}
              status={
                <div className="brp-status-row">
                  <Status n={sorted.length} view={view} pub={pub} onClear={() => go({ view: "library" }, { keepScroll: true })} />
                  {anyDated(pool) && !view.q ? <SortSelect value={sort} onChange={setSort} /> : null}
                </div>
              }
              empty={<Empty q={view.q} topics={suggestTopics(pub, items)} onClear={() => go({ view: "library" }, { keepScroll: true })} />}
            />
          </div>
        </section>
      </>
    );
  })();

  /* ── Role briefing ── */
  const roleView = (() => {
    if (view.view !== "role") return null;
    const r = roleById(pub, view.role);
    if (!r) return null;
    const list = roleItems(r, items);
    const more = filterItems(items, { role: r.id }, pub).filter((i) => !list.includes(i));
    return (
      <>
        <header className="brp-vhead">
          <div className="brp-wrap brp-vhead-in">
            <div>
              <p className="brp-crumb">
                <ViewLink to={{ view: "home" }}>{props.brandLine || "Briefing Room"}</ViewLink> <span aria-hidden>/</span> Executive briefing
              </p>
              <h1 className="brp-h1" tabIndex={-1} data-brp-title>
                {r.title || `${r.label} briefing`}
              </h1>
              {r.headline ? <p className="brp-lead">{r.headline}</p> : null}
            </div>
            {!isEditor ? (
              <button
                type="button"
                className="brp-btn brp-btn--line"
                onClick={() => {
                  void navigator.clipboard?.writeText(window.location.href).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  });
                }}
              >
                {copied ? <Check size={15} aria-hidden /> : <Link2 size={15} aria-hidden />} {copied ? "Link copied" : "Copy link to this briefing"}
              </button>
            ) : null}
          </div>
        </header>
        <section className="brp-sec brp-sec--first">
          <div className="brp-wrap">
            {list.length ? (
              <div className={`brp-brief${list.length > 1 ? "" : " brp-brief--solo"}`}>
                <LeadStory item={list[0]} {...card} eager />
                {list.length > 1 ? (
                  <div className="brp-brief-side">
                    {list.slice(1, 4).map((it, i) => (
                      <SupportStory key={it.key || i} item={it} {...card} />
                    ))}
                  </div>
                ) : null}
              </div>
            ) : (
              <p className="brp-empty">This briefing is being prepared.</p>
            )}
            {list.length > 4 || more.length ? (
              <>
                <p className="brp-rule-label brp-rule-label--gap">Also relevant</p>
                <ul className="brp-rows">
                  {[...list.slice(4), ...more].slice(0, 8).map((it, i) => (
                    <li key={it.key || i}>
                      <Row item={it} {...card} />
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </div>
        </section>
        {roles.length > 1 ? (
          <section className="brp-sec brp-sec--stone brp-sec--tight" aria-label="Other briefings">
            <div className="brp-wrap">
              <p className="brp-rule-label">Other briefings</p>
              <div className="brp-filter">
                {roles
                  .filter((x) => x.id !== r.id)
                  .map((x) => (
                    <ViewLink key={x.id} to={{ view: "role", role: x.id }} className="brp-fl">
                      {x.title || `${x.label} briefing`}
                    </ViewLink>
                  ))}
              </div>
            </div>
          </section>
        ) : null}
      </>
    );
  })();

  const isHome = view.view === "home" || (!topicView && !libraryView && !roleView);
  const activeTopic = view.view === "topic" ? view.topic : undefined;
  const relatedFor = (it: BriefingItem) => {
    const t = primaryTopic(it, pub);
    const pool = t ? items.filter((i) => i !== it && i.format !== "tool" && inTopic(i, t.id)) : [];
    return pool.length ? pool : items.filter((i) => i !== it && i.collection === it.collection);
  };

  const nav = useMemo(() => ({ go: (v: BriefingView) => go(v), isEditor }), [go, isEditor]);

  return (
    <NavCtx.Provider value={nav}>
    <section ref={rootRef} className="brp" style={vars} data-briefing-room data-briefing-layout="publication" data-briefing-view={view.view}>
      <style>{BRP_CSS}</style>

      {/* Masthead */}
      <header className={`brp-mast${isHome ? "" : " brp-mast--slim"}`}>
        <div className="brp-wrap brp-bar">
          <div className="brp-brand">
            {props.logoUrl ? <img src={props.logoUrl} alt={brand.brandName || "Logo"} /> : null}
          </div>
          <div className="brp-bar-r">
            {showSubscribe && locked ? (
              <button type="button" className="brp-textbtn" onClick={() => setPending("subscribe")}>
                Subscribe
              </button>
            ) : null}
            {cta(props.navCtaLabel || "Book a briefing", "brp-btn brp-btn--accent brp-btn--sm")}
          </div>
        </div>
        {pub.siteNav?.length ? (
          <nav className="brp-site" aria-label={pub.siteLabel || "Site"}>
            <div className="brp-wrap brp-site-in">
              {pub.siteLabel ? <span className="brp-site-l">{pub.siteLabel}</span> : null}
              {pub.siteNav.map((l, i) =>
                l.current ? (
                  <ViewLink key={i} to={{ view: "home" }} current>
                    {l.label}
                  </ViewLink>
                ) : l.href ? (
                  <a key={i} href={l.href}>
                    {l.label}
                  </a>
                ) : (
                  <span key={i} className="brp-site-off" aria-disabled="true">
                    {l.label}
                    <small>Soon</small>
                  </span>
                ),
              )}
            </div>
          </nav>
        ) : null}
        <div className="brp-wrap brp-mast-in">
          <div className="brp-mast-copy">
            {isHome ? (
              <>
                {props.eyebrow || isEditor ? (
                  <p className="brp-eyebrow brp-eyebrow--on-dark">
                    <InlineText as="span" value={props.eyebrow ?? ""} onUpdate={onFieldChange ? (v) => onFieldChange({ ...props, eyebrow: v }) : undefined} />
                  </p>
                ) : null}
                <h1 className="brp-name" tabIndex={-1} data-brp-title>
                  <InlineText as="span" value={props.brandLine ?? ""} onUpdate={onFieldChange ? (v) => onFieldChange({ ...props, brandLine: v }) : undefined} />
                </h1>
                <p className="brp-tagline">
                  <InlineText as="span" value={copy("tagline")} onUpdate={pubField("tagline")} multiline />
                </p>
              </>
            ) : (
              <p className="brp-name brp-name--sm">
                <ViewLink to={{ view: "home" }}>{props.brandLine || "Briefing Room"}</ViewLink>
              </p>
            )}
          </div>
          <form
            className="brp-search"
            role="search"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              const q = draft.trim();
              if (view.view === "topic") go({ ...view, q: q || undefined }, { keepScroll: true });
              else go({ ...(view.view === "library" ? view : { view: "library" as const }), q: q || undefined }, { keepScroll: view.view === "library" });
            }}
          >
            <Search size={18} aria-hidden />
            <input
              ref={searchRef}
              type="search"
              value={draft}
              onChange={(e) => onSearch(e.target.value)}
              placeholder={activeTopic ? `Search ${topicById(pub, activeTopic)?.label ?? "this topic"}` : "Search by topic, organization or question"}
              aria-label="Search the Briefing Room"
            />
            {draft ? (
              <button type="button" aria-label="Clear search" onClick={() => onSearch("")}>
                <X size={16} aria-hidden />
              </button>
            ) : null}
          </form>
        </div>
      </header>

      {/* Sticky topic navigation */}
      {topics.length ? (
        <div className="brp-nav">
          <div className="brp-wrap brp-nav-in">
            <nav className="brp-nav-topics" aria-label="Topics">
              <ViewLink to={{ view: "home" }} current={isHome}>
                All topics
              </ViewLink>
              {topics.map((t) => (
                <ViewLink key={t.id} to={{ view: "topic", topic: t.id }} current={activeTopic === t.id}>
                  {t.label}
                </ViewLink>
              ))}
            </nav>
            <div className="brp-nav-tools">
              <BrowseMenu
                groups={BRIEFING_GROUPS.filter((g) => items.some((i) => groupOf(i) === g.id)).map((g) => ({ id: g.id, label: groupLabel(g.id, pub) }))}
                roles={roles.map((r) => ({ id: r.id, label: r.title || `${r.label} briefing` }))}
                go={go}
              />
              <button
                type="button"
                className="brp-iconbtn"
                aria-label="Search"
                onClick={() => {
                  if (view.view !== "library" && view.view !== "topic") go({ view: "library" });
                  else if (!isEditor) window.scrollTo({ top: Math.max(0, (rootRef.current?.getBoundingClientRect().top ?? 0) + window.scrollY) });
                  setTimeout(() => searchRef.current?.focus(), 60);
                }}
              >
                <Search size={17} aria-hidden />
              </button>
              {showSubscribe ? (
                locked ? (
                  <button type="button" className="brp-access" onClick={() => setPending("subscribe")}>
                    <Lock size={13} aria-hidden /> Subscribe to unlock
                  </button>
                ) : (
                  <span className="brp-access brp-access--on">
                    <Check size={13} aria-hidden /> {isEditor ? "Subscriber view" : "Subscribed"}
                  </span>
                )
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      <div className="brp-main">{topicView ?? libraryView ?? roleView ?? home}</div>

      {/* Closing */}
      <div className="brp-close">
        <div className="brp-wrap">
          {isHome ? (
            <div className="brp-lib-strip">
              <div>
                <h2 className="brp-h2 brp-h2--sm">
                  <InlineText as="span" value={copy("libraryHeadline")} onUpdate={pubField("libraryHeadline")} />
                </h2>
                <p>
                  <InlineText as="span" value={copy("libraryBody")} onUpdate={pubField("libraryBody")} multiline />
                </p>
              </div>
              <ViewLink to={{ view: "library" }} className="brp-btn brp-btn--line">
                Browse the library <ArrowRight size={15} aria-hidden />
              </ViewLink>
            </div>
          ) : null}
          <div className="brp-close-in">
            <div>
              <h2 className="brp-close-h">
                <InlineText as="span" value={copy("subscribeHeadline")} onUpdate={pubField("subscribeHeadline")} multiline />
              </h2>
              <p className="brp-close-p">
                <InlineText as="span" value={copy("subscribeBody")} onUpdate={pubField("subscribeBody")} multiline />
              </p>
              {showSubscribe && ownSubscribe ? (
                locked || isEditor ? (
                  <SubscribeForm gate={gate} formId="brp-sub-close" disabled={isEditor} onDone={() => setUnlocked(true)} />
                ) : (
                  <p className="brp-subscribed">
                    <Check size={16} aria-hidden /> You&rsquo;re subscribed. Everything here is open to you.
                  </p>
                )
              ) : showSubscribe && locked ? (
                <button type="button" className="brp-btn brp-btn--accent" onClick={() => setPending("subscribe")}>
                  {gate?.modalSubmitText || "Unlock"} <ArrowRight size={15} aria-hidden />
                </button>
              ) : null}
              {!isHome || !showSubscribe ? (
                <p className="brp-close-keep">
                  <ViewLink to={{ view: isHome ? "library" : "home" }} className="brp-more brp-more--on-dark">
                    Keep exploring the Briefing Room <ArrowRight size={15} aria-hidden />
                  </ViewLink>
                </p>
              ) : null}
            </div>
            {props.chilipiperUrl ? (
              <div className="brp-close-side">
                <h3>
                  <InlineText as="span" value={copy("briefingHeadline")} onUpdate={pubField("briefingHeadline")} multiline />
                </h3>
                <p>
                  <InlineText as="span" value={copy("briefingBody")} onUpdate={pubField("briefingBody")} multiline />
                </p>
                {cta(props.closingCtaLabel || "Book a private briefing", "brp-btn brp-btn--line", (
                  <>
                    {props.closingCtaLabel || "Book a private briefing"} <ArrowUpRight size={15} aria-hidden />
                  </>
                ))}
              </div>
            ) : null}
          </div>
          {props.logoUrl || pub.footerLinks?.length || pub.footerNote ? (
            <footer className="brp-foot">
              {props.logoUrl ? <img src={props.logoUrl} alt={brand.brandName || "Logo"} loading="lazy" /> : <span />}
              {pub.footerLinks?.length ? (
                <nav aria-label="Footer">
                  {pub.footerLinks
                    .filter((l) => l.href)
                    .map((l, i) => (
                      <a key={i} href={l.href} target="_blank" rel="noopener noreferrer">
                        {l.label}
                      </a>
                    ))}
                </nav>
              ) : null}
              {pub.footerNote ? <small>{pub.footerNote}</small> : null}
            </footer>
          ) : null}
        </div>
      </div>

      {viewing ? (
        <Viewer
          item={viewing}
          items={items.filter((i) => i.format !== "tool")}
          related={relatedFor(viewing)}
          relatedLabel={primaryTopic(viewing, pub) ? `More on ${topicName(primaryTopic(viewing, pub) as BriefingTopic)}` : undefined}
          onClose={close}
          onSwitch={switchTo}
          onDownload={(it) => trackHubAsset(ctx, briefingAsset(it), "download")}
          onExternal={(it) => trackHubAsset(ctx, briefingAsset(it), "open")}
          vars={vars}
          cta={(label, className, children) => cta(label, className, children)}
          locked={needsGate}
        />
      ) : null}

      {gate?.enabled && !isEditor ? (
        ownSubscribe ? (
          <SubscribeModal gate={gate} open={!!pending} vars={vars} onClose={() => setPending(null)} onDone={onUnlocked} />
        ) : (
          <HubGateModal gate={hubGate} open={!!pending} onClose={() => setPending(null)} onUnlocked={onUnlocked} palette={gatePalette} brand={brand} />
        )
      ) : null}
    </section>
    </NavCtx.Provider>
  );
}

/* ── Shared item pieces ─────────────────────────────────────────────────── */

interface CardCtx {
  pub: BriefingPublication;
  locked: boolean;
  needsGate: (item: BriefingItem) => boolean;
  open: (item: BriefingItem) => void;
  isEditor: boolean;
  setItemTitle: (item: BriefingItem) => ((v: string) => void) | undefined;
}

function verbOf(item: BriefingItem): string {
  if (item.format === "event") return "View details";
  if (item.format === "tool") return item.ctaLabel || "Open the tool";
  return briefingVerb(item);
}

function Kicker({ item, pub, topicOnly }: { item: BriefingItem; pub: BriefingPublication; topicOnly?: boolean }) {
  const t = primaryTopic(item, pub);
  return (
    <span className="brp-kick">
      {t ? <b>{topicName(t)}</b> : null}
      {topicOnly && t ? null : <span>{kindLabel(item)}</span>}
      {item.status && item.status !== "published" ? <em>Not published</em> : null}
    </span>
  );
}

function metaOf(item: BriefingItem): string {
  return [item.org || item.guest, dateLabel(item), lengthLabel(item)].filter(Boolean).join(" · ");
}

function Go({ item, c }: { item: BriefingItem; c: CardCtx }) {
  const gated = c.locked && c.needsGate(item);
  return (
    <span className="brp-go">
      {verbOf(item)} <ArrowRight size={15} aria-hidden />
      {gated ? (
        <span className="brp-lock" title="Subscribe to open">
          <Lock size={12} aria-label="Subscribe to open" />
        </span>
      ) : null}
    </span>
  );
}

/** The clickable shell of an item: a button for readers, a plain block in the builder (so text can be edited). */
function Shell({ item, c, className, children }: { item: BriefingItem; c: CardCtx; className: string; children: ReactNode }) {
  if (c.isEditor) {
    return (
      <div className={className} data-briefing-item={item.key}>
        {children}
      </div>
    );
  }
  return (
    <button type="button" className={className} data-briefing-item={item.key} onClick={() => c.open(item)}>
      {children}
    </button>
  );
}

function Title({ item, c }: { item: BriefingItem; c: CardCtx }) {
  const edit = c.setItemTitle(item);
  return edit ? <InlineText as="span" value={headlineOf(item)} onUpdate={edit} /> : <>{headlineOf(item)}</>;
}

function Media({ item, eager, className, cover }: { item: BriefingItem; eager?: boolean; className?: string; cover?: boolean }) {
  const src = item.featureImageUrl || item.thumbnailUrl;
  const playable = item.format === "video" || item.format === "podcast";
  // Research with no wide artwork of its own gets a drawn publication cover instead of a cropped thumbnail.
  if (cover && item.format === "report" && !item.featureImageUrl) {
    return (
      <span className={`brp-media brp-cover${className ? ` ${className}` : ""}`} aria-hidden>
        <span className="brp-cover-book">
          <i>{kindLabel(item)}</i>
          <b>{item.title}</b>
          <em>{[item.org, lengthLabel(item)].filter(Boolean).join(" · ")}</em>
        </span>
        {item.stat ? (
          <span className="brp-cover-stat">
            <b>{item.stat.value}</b>
            <span>{item.stat.label}</span>
          </span>
        ) : null}
      </span>
    );
  }
  return (
    <span className={`brp-media${className ? ` ${className}` : ""}${src ? "" : " brp-media--art"}`}>
      {src ? (
        <img src={src} alt="" loading={eager ? "eager" : "lazy"} decoding="async" />
      ) : (
        <span className="brp-art" aria-hidden>
          {item.stat ? (
            <>
              <b>{item.stat.value}</b>
              <span>{item.stat.label}</span>
            </>
          ) : (
            <span>{item.org || kindLabel(item)}</span>
          )}
        </span>
      )}
      {playable ? (
        <span className="brp-play" aria-hidden>
          <Play size={16} fill="currentColor" />
        </span>
      ) : null}
    </span>
  );
}

function LeadStory({ item, eager, ...c }: CardCtx & { item: BriefingItem; eager?: boolean }) {
  return (
    <Shell item={item} c={c} className="brp-leadstory">
      <Media item={item} eager={eager} cover />
      <span className="brp-leadstory-body">
        <Kicker item={item} pub={c.pub} />
        <span className="brp-leadstory-h">
          <Title item={item} c={c} />
        </span>
        {item.summary ? <span className="brp-sum">{item.summary}</span> : null}
        <span className="brp-leadstory-foot">
          {item.stat && !(item.format === "report" && !item.featureImageUrl) ? (
            <span className="brp-stat">
              <b>{item.stat.value}</b>
              <span>{item.stat.label}</span>
            </span>
          ) : null}
          <span className="brp-foot-r">
            {metaOf(item) ? <span className="brp-meta">{metaOf(item)}</span> : null}
            <Go item={item} c={c} />
          </span>
        </span>
      </span>
    </Shell>
  );
}

function SupportStory({ item, image, ...c }: CardCtx & { item: BriefingItem; image?: boolean }) {
  return (
    <Shell item={item} c={c} className="brp-support">
      {image && (item.thumbnailUrl || item.featureImageUrl) ? <Media item={item} /> : null}
      <Kicker item={item} pub={c.pub} />
      <span className="brp-support-h">
        <Title item={item} c={c} />
      </span>
      {item.summary ? <span className="brp-sum brp-sum--2">{item.summary}</span> : null}
      <span className="brp-support-foot">
        {metaOf(item) ? <span className="brp-meta">{metaOf(item)}</span> : <span />}
        <Go item={item} c={c} />
      </span>
    </Shell>
  );
}

function Row({ item, dense, square, ...c }: CardCtx & { item: BriefingItem; dense?: boolean; square?: boolean }) {
  const src = item.thumbnailUrl;
  return (
    <Shell item={item} c={c} className={`brp-row${dense ? " brp-row--dense" : ""}${square ? " brp-row--sq" : ""}`}>
      <span className="brp-row-main">
        <Kicker item={item} pub={c.pub} />
        <span className="brp-row-h">
          <Title item={item} c={c} />
        </span>
        {!dense && item.summary ? <span className="brp-sum brp-sum--2">{item.summary}</span> : null}
        <span className="brp-row-foot">
          {metaOf(item) ? <span className="brp-meta">{metaOf(item)}</span> : null}
          <Go item={item} c={c} />
        </span>
      </span>
      {src ? (
        <span className="brp-row-thumb" aria-hidden>
          <img src={src} alt="" loading="lazy" decoding="async" />
        </span>
      ) : null}
    </Shell>
  );
}

function Episode({ item, ...c }: CardCtx & { item: BriefingItem }) {
  return (
    <Shell item={item} c={c} className="brp-episode">
      <Media item={item} />
      <span className="brp-episode-body">
        <span className="brp-kick">
          <span>Featured episode</span>
        </span>
        <span className="brp-episode-h">
          <Title item={item} c={c} />
        </span>
        {item.byline || item.org ? <span className="brp-meta">{item.byline || item.org}</span> : null}
        {item.summary ? <span className="brp-sum">{item.summary}</span> : null}
        <Go item={item} c={c} />
      </span>
    </Shell>
  );
}

function Tool({ item, wide, ctx, ...c }: CardCtx & { item: BriefingItem; wide?: boolean; ctx: HubTrackContext }) {
  const inner = (
    <>
      <span className="brp-tool-art" aria-hidden>
        <Motif kind={item.motif ?? "signal"} />
      </span>
      <span className="brp-tool-body">
        <Kicker item={item} pub={c.pub} topicOnly />
        <span className="brp-tool-h">
          <Title item={item} c={c} />
        </span>
        {item.summary ? <span className="brp-sum">{item.summary}</span> : null}
        <span className="brp-go">
          {verbOf(item)} <ArrowUpRight size={15} aria-hidden />
        </span>
      </span>
    </>
  );
  const cls = `brp-tool${wide ? " brp-tool--wide" : ""}`;
  if (c.isEditor || !item.externalUrl) {
    return (
      <div className={cls} data-briefing-item={item.key}>
        {inner}
      </div>
    );
  }
  return (
    <a className={cls} data-briefing-item={item.key} href={item.externalUrl} onClick={() => trackHubAsset(ctx, briefingAsset(item), "open")}>
      {inner}
    </a>
  );
}

function Experience({ item, ...c }: CardCtx & { item: BriefingItem }) {
  return (
    <Shell item={item} c={c} className="brp-exp">
      <Media item={item} />
      <span className="brp-exp-body">
        <span className="brp-kick">
          <span>{kindLabel(item)}</span>
        </span>
        <span className="brp-exp-h">
          <Title item={item} c={c} />
        </span>
        {item.summary ? <span className="brp-sum">{item.summary}</span> : null}
        {item.org ? <span className="brp-meta">{item.org}</span> : null}
        <Go item={item} c={c} />
      </span>
    </Shell>
  );
}

function Results({ pool, limit, onMore, card, status, empty }: { pool: BriefingItem[]; limit: number; onMore: () => void; card: CardCtx; status: ReactNode; empty: ReactNode }) {
  return (
    <div aria-live="polite">
      {status}
      {pool.length === 0 ? (
        empty
      ) : (
        <ul className="brp-rows">
          {pool.slice(0, limit).map((it, i) => (
            <li key={it.key || i}>
              <Row item={it} {...card} />
            </li>
          ))}
        </ul>
      )}
      {pool.length > limit ? (
        <p className="brp-loadmore">
          <button type="button" className="brp-btn brp-btn--outline" onClick={onMore}>
            Show more <span>({pool.length - limit} remaining)</span>
          </button>
        </p>
      ) : null}
    </div>
  );
}

function Status({ n, view, pub, onClear }: { n: number; view: BriefingView; pub: BriefingPublication; onClear: () => void }) {
  if (view.view !== "library" && view.view !== "topic") return null;
  const chips: { label: string; to: BriefingView }[] = [];
  if (view.q) chips.push({ label: `“${view.q}”`, to: { ...view, q: undefined } });
  if (view.view === "library" && view.topic) chips.push({ label: topicById(pub, view.topic)?.label ?? view.topic, to: { ...view, topic: undefined } });
  if (view.format) chips.push({ label: groupLabel(view.format as BriefingGroupId, pub), to: { ...view, format: undefined } });
  if (view.view === "library" && view.role) chips.push({ label: roleById(pub, view.role)?.label ?? view.role, to: { ...view, role: undefined } });
  return (
    <p className="brp-status">
      <b>
        {n} {n === 1 ? "resource" : "resources"}
      </b>
      {chips.map((ch, i) => (
        <ViewLink key={i} to={ch.to} className="brp-chip" label={`Remove filter ${ch.label}`}>
          {ch.label} <X size={12} aria-hidden />
        </ViewLink>
      ))}
      {chips.length > 1 ? (
        <button type="button" className="brp-clear" onClick={onClear}>
          Clear all
        </button>
      ) : null}
    </p>
  );
}

function Empty({ q, topics, onClear }: { q?: string; topics: BriefingTopic[]; onClear: () => void }) {
  return (
    <div className="brp-empty">
      <p>
        <b>{q ? `Nothing matches “${q}” with these filters.` : "Nothing matches these filters yet."}</b>
      </p>
      <p>
        Try a broader search, or{" "}
        <button type="button" className="brp-clear" onClick={onClear}>
          clear the filters
        </button>
        .
      </p>
      {topics.length ? (
        <div className="brp-filter">
          <span className="brp-filter-l">Explore a topic</span>
          {topics.map((t) => (
            <ViewLink key={t.id} to={{ view: "topic", topic: t.id }} className="brp-fl">
              {t.label}
            </ViewLink>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function SortSelect({ value, onChange }: { value: "curated" | "newest"; onChange: (v: "curated" | "newest") => void }) {
  return (
    <label className="brp-sort">
      Sort
      <select value={value} onChange={(e) => onChange(e.target.value === "newest" ? "newest" : "curated")}>
        <option value="curated">Editor&rsquo;s order</option>
        <option value="newest">Newest first</option>
      </select>
    </label>
  );
}

function BrowseMenu({ groups, roles, go }: { groups: { id: string; label: string }[]; roles: { id: string; label: string }[]; go: (v: BriefingView) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: Event) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        ref.current?.querySelector<HTMLElement>("button")?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const pick = (v: BriefingView) => {
    setOpen(false);
    go(v);
  };
  return (
    <div className="brp-menu" ref={ref}>
      <button type="button" className="brp-menu-btn" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((o) => !o)}>
        Browse <ChevronDown size={14} aria-hidden />
      </button>
      {open ? (
        <div className="brp-menu-pop">
          {groups.length ? (
            <div>
              <p>By format</p>
              {groups.map((g) => (
                <button key={g.id} type="button" onClick={() => pick({ view: "library", format: g.id })}>
                  {g.label}
                </button>
              ))}
            </div>
          ) : null}
          {roles.length ? (
            <div>
              <p>By role</p>
              {roles.map((r) => (
                <button key={r.id} type="button" onClick={() => pick({ view: "role", role: r.id })}>
                  {r.label}
                </button>
              ))}
            </div>
          ) : null}
          <div>
            <p>Everything</p>
            <button type="button" onClick={() => pick({ view: "library" })}>
              The full library
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* ── Subscribe: email only, with an email-updates tick box ──────────────── */

function SubscribeForm({ gate, formId, disabled, onDone }: { gate: BriefingRoomBlockProps["gate"]; formId: string; disabled?: boolean; onDone: (r: { leadId?: number; email: string }) => void }) {
  const { pageId, variantId, sessionId } = usePageContext();
  const [email, setEmail] = useState("");
  const [updates, setUpdates] = useState(true);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (disabled || state === "loading") return;
    const value = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      setState("error");
      return;
    }
    setState("loading");
    let leadId: number | undefined;
    try {
      if (pageId) {
        const body: Record<string, unknown> = {
          pageId,
          fields: { email: value, emailUpdates: updates ? "yes" : "no", source: "briefing-room-subscribe" },
          ...buildAttributionBody(),
        };
        if (variantId != null) body.variantId = variantId;
        if (sessionId) body.sessionId = sessionId;
        if (gate?.modalFormSource === "linked" && gate.modalFormId != null) body.formId = gate.modalFormId;
        try {
          const trk = document.cookie.split("; ").find((c) => c.startsWith("_mkto_trk="))?.slice("_mkto_trk=".length);
          if (trk) body.mktoTrk = trk;
        } catch {
          /* cookie access can throw in sandboxed embeds */
        }
        const resp = await fetch("/api/lp/leads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        if (!resp.ok) throw new Error("failed");
        const created = (await resp.json().catch(() => ({}))) as { leadId?: number };
        if (typeof created.leadId === "number") leadId = created.leadId;
      }
    } catch {
      setState("error");
      return;
    }
    writeHubUnlock({ leadId, email: value });
    setState("idle");
    onDone({ leadId, email: value });
  };
  return (
    <form className="brp-sub" onSubmit={submit} noValidate>
      <div className="brp-sub-row">
        <label className="brp-sr" htmlFor={formId}>
          Work email
        </label>
        <input
          id={formId}
          type="email"
          autoComplete="email"
          placeholder="Work email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (state === "error") setState("idle");
          }}
          aria-invalid={state === "error"}
          aria-describedby={state === "error" ? `${formId}-err` : undefined}
          required
        />
        <button type="submit" className="brp-btn brp-btn--accent" disabled={state === "loading"}>
          {state === "loading" ? "One moment" : gate?.modalSubmitText || "Subscribe"}
        </button>
      </div>
      <label className="brp-check">
        <input type="checkbox" checked={updates} onChange={(e) => setUpdates(e.target.checked)} />
        <span>{gate?.updatesLabel || "Email me when new briefings are published"}</span>
      </label>
      {state === "error" ? (
        <p className="brp-sub-err" id={`${formId}-err`} role="alert">
          Enter a valid email address and try again.
        </p>
      ) : null}
      {gate?.modalDisclaimer ? <p className="brp-sub-note">{gate.modalDisclaimer}</p> : null}
    </form>
  );
}

function SubscribeModal({ gate, open, vars, onClose, onDone }: { gate: BriefingRoomBlockProps["gate"]; open: boolean; vars: CSSProperties; onClose: () => void; onDone: () => void }) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    boxRef.current?.querySelector<HTMLInputElement>("input[type=email]")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key !== "Tab" || !boxRef.current) return;
      const f = Array.from(boxRef.current.querySelectorAll<HTMLElement>("button,input,a[href]")).filter((el) => !el.hasAttribute("disabled"));
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [open, onClose]);
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div className="brp brp-modal" style={vars} role="dialog" aria-modal="true" aria-labelledby="brp-modal-h" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <style>{BRP_CSS}</style>
      <div className="brp-modal-box" ref={boxRef}>
        <button type="button" className="brp-modal-x" onClick={onClose} aria-label="Close">
          <X size={18} aria-hidden />
        </button>
        <p className="brp-eyebrow brp-eyebrow--on-dark">Subscribe</p>
        <h2 id="brp-modal-h">{gate?.modalHeadline || "Unlock the Briefing Room"}</h2>
        {gate?.modalSubheadline ? <p className="brp-modal-p">{gate.modalSubheadline}</p> : null}
        <SubscribeForm gate={gate} formId="brp-sub-modal" onDone={onDone} />
      </div>
    </div>,
    document.body,
  );
}

/* ── Motifs: small drawn marks shared with the pillar pages ─────────────── */

export function Motif({ kind, className }: { kind: BriefingMotif; className?: string }) {
  const common = { className: `brp-motif${className ? ` ${className}` : ""}`, viewBox: "0 0 120 80", role: "img" as const, "aria-hidden": true };
  if (kind === "matrix") {
    // Doctor-by-product adoption matrix: current, expansion, untapped.
    const on = new Set([0, 1, 2, 8, 9, 16, 17, 18, 24]);
    const next = new Set([3, 10, 11, 19, 25, 26]);
    return (
      <svg {...common}>
        {Array.from({ length: 32 }, (_, i) => (
          <rect key={i} x={6 + (i % 8) * 14} y={8 + Math.floor(i / 8) * 17} width="10" height="12" rx="2" className={on.has(i) ? "m-a" : next.has(i) ? "m-b" : "m-c"} />
        ))}
      </svg>
    );
  }
  if (kind === "network") {
    // Practices (rings) and doctors (dots) joining a rollout.
    const nodes: [number, number, number][] = [[22, 24, 1], [58, 14, 1], [96, 26, 0], [40, 56, 1], [80, 58, 0], [108, 62, 0]];
    return (
      <svg {...common}>
        <path d="M22 24 58 14 96 26M22 24 40 56 80 58 96 26M80 58 108 62M58 14 40 56" className="m-line" />
        {nodes.map(([x, y, a], i) => (
          <g key={i}>
            <circle cx={x} cy={y} r="8" className={a ? "m-ring-a" : "m-ring"} />
            <circle cx={x} cy={y} r="2.6" className={a ? "m-b" : "m-c"} />
          </g>
        ))}
      </svg>
    );
  }
  if (kind === "magnify") {
    // Progressive magnification: organization to case.
    return (
      <svg {...common}>
        {[0, 1, 2, 3, 4].map((i) => (
          <rect key={i} x={6 + i * 23} y={10 + i * 5} width="18" height={60 - i * 10} rx="2" className={i === 4 ? "m-b" : i > 1 ? "m-a" : "m-c"} />
        ))}
        <path d="M24 40h5M47 40h5M70 40h5M93 40h5" className="m-line" />
      </svg>
    );
  }
  if (kind === "scan") {
    // Scan points, then a mesh, then the finished restoration.
    const ring = Array.from({ length: 12 }, (_, i) => [Math.cos((i / 12) * Math.PI * 2) * 13, Math.sin((i / 12) * Math.PI * 2) * 13] as [number, number]);
    return (
      <svg {...common}>
        <path d="M35 40h10M75 40h10" className="m-line" />
        {ring.map(([x, y], i) => (
          <circle key={i} cx={(20 + x).toFixed(1)} cy={(40 + y).toFixed(1)} r="1.7" className="m-c" />
        ))}
        <circle cx="60" cy="40" r="14" className="m-ring" />
        <path d="M46 40h28M60 26v28M50 30l20 20M70 30 50 50" className="m-line" />
        <circle cx="100" cy="40" r="14" className="m-b" />
        <path d="M92 37c3-5 13-5 16 0-1 6-3 10-4 12-2-5-6-5-8 0-1-2-3-6-4-12Z" className="m-a" />
      </svg>
    );
  }
  if (kind === "converge") {
    // Many lab relationships becoming one.
    return (
      <svg {...common}>
        {[8, 20, 32, 44, 56, 68].map((y, i) => (
          <path key={i} d={`M6 ${y}C44 ${y} 52 40 84 40`} className="m-line" />
        ))}
        {[8, 20, 32, 44, 56, 68].map((y, i) => (
          <circle key={i} cx="6" cy={y} r="2.6" className="m-c" />
        ))}
        <path d="M84 40h20" className="m-line-b" />
        <circle cx="108" cy="40" r="6" className="m-b" />
      </svg>
    );
  }
  // signal: layers of a digital workflow
  return (
    <svg {...common}>
      {[0, 1, 2, 3].map((i) => (
        <path key={i} d={`M14 ${60 - i * 13}L60 ${72 - i * 13} 106 ${60 - i * 13} 60 ${48 - i * 13}Z`} className={i === 3 ? "m-b" : i === 2 ? "m-a" : "m-ring"} />
      ))}
    </svg>
  );
}

const BRP_CSS = `
.brp{--brp-line:rgba(0,40,32,.14);--brp-lineD:rgba(255,255,255,.14);--brp-dim:rgba(255,255,255,.66);--brp-muted:color-mix(in srgb,var(--brm-deep) 72%,transparent);font-family:var(--brm-body);font-size:16px;line-height:1.55;color:var(--brm-deep);background:var(--brm-paper);-webkit-font-smoothing:antialiased}
.brp *,.brp *:before,.brp *:after{box-sizing:border-box}
:where(.brp) button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;text-align:left}
:where(.brp) a{color:inherit;text-decoration:none}
:where(.brp) img{display:block;max-width:100%}
:where(.brp) ul{list-style:none;margin:0;padding:0}
:where(.brp) h1,:where(.brp) h2,:where(.brp) h3,:where(.brp) p{margin:0}
.brp :focus-visible{outline:2px solid currentColor;outline-offset:3px;border-radius:3px}
.brp-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.brp-wrap{width:min(1320px,100% - 2*clamp(18px,4vw,56px));margin-inline:auto}
.brp-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:46px;padding:0 22px;border-radius:999px;font-size:15px;font-weight:600;white-space:nowrap;transition:transform .25s ease,box-shadow .25s ease,background .25s ease}
.brp-btn:hover{transform:translateY(-1px)}
.brp-btn--sm{height:40px;padding:0 18px;font-size:14px}
.brp-btn--accent{background:var(--brm-accent);color:var(--brm-deep)}
.brp-btn--accent:hover{box-shadow:0 10px 30px -12px var(--brm-accent)}
.brp-btn--line{box-shadow:inset 0 0 0 1px rgba(255,255,255,.5);color:#fff}
.brp-btn--line:hover{background:rgba(255,255,255,.08)}
.brp-vhead .brp-btn--line{box-shadow:inset 0 0 0 1px var(--brp-line);color:var(--brm-deep)}
.brp-vhead .brp-btn--line:hover{background:var(--brm-stone)}
.brp-btn--outline{box-shadow:inset 0 0 0 1px var(--brp-line);color:var(--brm-deep)}
.brp-btn--outline span{font-weight:500;opacity:.6}
.brp-btn[disabled]{opacity:.6;cursor:default;transform:none}
.brp-textbtn{font-size:14px;font-weight:600;color:rgba(255,255,255,.8);padding:8px 4px}
.brp-textbtn:hover{color:#fff}
.brp-eyebrow{font-size:12px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:color-mix(in srgb,var(--brm-deep) 62%,transparent)}
.brp-eyebrow--on-dark,.brp-sec--dark .brp-eyebrow{color:rgba(255,255,255,.62)}
.brp-h1{font-family:var(--brm-display);font-weight:400;font-size:clamp(34px,4.4vw,60px);line-height:1.04;letter-spacing:-.02em;text-wrap:balance;outline:none}
.brp-h2{font-family:var(--brm-display);font-weight:400;font-size:clamp(28px,3.1vw,44px);line-height:1.06;letter-spacing:-.018em;text-wrap:balance;margin-top:10px}
.brp-h2--sm{font-size:clamp(24px,2.3vw,32px);margin-top:0}
.brp-lead{margin-top:14px;max-width:60ch;font-size:clamp(16px,1.25vw,18.5px);line-height:1.5;color:var(--brp-muted)}
.brp-sec--dark .brp-lead{color:var(--brp-dim)}

/* masthead */
.brp-mast{background:var(--brm-night);color:#fff}
.brp-bar{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:14px 0}
.brp-brand img{height:24px;width:auto}
.brp-bar-r{display:flex;align-items:center;gap:14px}
.brp-site{border-top:1px solid var(--brp-lineD);border-bottom:1px solid var(--brp-lineD)}
.brp-site-in{display:flex;align-items:center;gap:26px;overflow-x:auto;scrollbar-width:none}
.brp-site-in::-webkit-scrollbar{display:none}
.brp-site-l{flex:none;padding-right:26px;border-right:1px solid var(--brp-lineD);font-size:13px;font-weight:600}
.brp-site a,.brp-site-off{flex:none;padding:13px 0;font-size:14px;font-weight:500;color:rgba(255,255,255,.66);transition:color .2s}
.brp-site a:hover{color:#fff}
.brp-site a[aria-current="page"]{color:#fff;box-shadow:inset 0 -2px 0 var(--brm-accent)}
.brp-site-off{color:rgba(255,255,255,.34)}
.brp-site-off small{margin-left:6px;font-size:10.5px;letter-spacing:.08em;text-transform:uppercase}
.brp-mast-in{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(280px,.8fr);gap:clamp(24px,4vw,72px);align-items:end;padding:clamp(34px,4.6vw,64px) 0 clamp(30px,3.6vw,48px)}
.brp-name{font-family:var(--brm-display);font-weight:400;font-size:clamp(38px,4.7vw,68px);line-height:1;letter-spacing:-.025em;margin-top:14px;outline:none}
.brp-tagline{margin-top:16px;max-width:52ch;font-size:clamp(16px,1.3vw,19px);line-height:1.45;color:var(--brp-dim)}
.brp-mast--slim .brp-mast-in{align-items:center;padding:18px 0}
.brp-name--sm{font-size:clamp(20px,1.8vw,24px);margin-top:0;letter-spacing:-.01em}
.brp-name--sm a:hover{color:var(--brm-accent)}
.brp-search{display:flex;align-items:center;gap:10px;height:52px;padding:0 16px;border-radius:999px;background:rgba(255,255,255,.07);box-shadow:inset 0 0 0 1px rgba(255,255,255,.22);color:rgba(255,255,255,.7);transition:box-shadow .2s,background .2s}
.brp-search:focus-within{background:rgba(255,255,255,.1);box-shadow:inset 0 0 0 1px var(--brm-accent)}
.brp-search input:focus-visible,.brp-sub input[type=email]:focus-visible{outline:0}
.brp-search input{flex:1;min-width:0;border:0;outline:0;background:none;font:inherit;font-size:15.5px;color:#fff}
.brp-search input::placeholder{color:rgba(255,255,255,.5)}
.brp-search input::-webkit-search-cancel-button{display:none}
.brp-search button{display:grid;place-items:center;width:28px;height:28px;border-radius:50%;color:rgba(255,255,255,.7)}
.brp-mast--slim .brp-search{height:44px}

/* sticky topic navigation */
.brp-nav{position:sticky;top:0;z-index:30;background:color-mix(in srgb,var(--brm-paper) 94%,transparent);backdrop-filter:saturate(1.3) blur(12px);border-bottom:1px solid var(--brp-line)}
.brp-nav-in{display:flex;align-items:center;justify-content:space-between;gap:20px;min-height:56px}
.brp-nav-topics{display:flex;gap:26px;overflow-x:auto;scrollbar-width:none;min-width:0;-webkit-mask-image:linear-gradient(90deg,#000 calc(100% - 28px),transparent);mask-image:linear-gradient(90deg,#000 calc(100% - 28px),transparent);padding-right:28px}
.brp-nav-topics::-webkit-scrollbar{display:none}
.brp-nav-topics a{flex:none;padding:17px 0 16px;font-size:14.5px;font-weight:500;color:var(--brp-muted);box-shadow:inset 0 -2px 0 transparent;transition:color .2s}
.brp-nav-topics a:hover{color:var(--brm-deep)}
.brp-nav-topics a[aria-current="page"]{color:var(--brm-deep);font-weight:600;box-shadow:inset 0 -2px 0 var(--brm-deep)}
.brp-nav-tools{display:flex;align-items:center;gap:6px;flex:none}
.brp-menu{position:relative}
.brp-menu-btn{display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 10px;font-size:14px;font-weight:600;border-radius:6px}
.brp-menu-btn:hover,.brp-iconbtn:hover{background:var(--brm-stone)}
.brp-menu-pop{position:absolute;right:0;top:calc(100% + 8px);z-index:40;display:grid;grid-template-columns:repeat(3,max-content);gap:8px 28px;padding:18px 20px;border-radius:10px;background:#fff;box-shadow:0 0 0 1px var(--brp-line),0 24px 60px -24px rgba(0,30,24,.35)}
.brp-menu-pop p{font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--brp-muted);margin-bottom:6px}
.brp-menu-pop button{display:block;width:100%;padding:6px 0;font-size:14.5px;white-space:nowrap}
.brp-menu-pop button:hover{text-decoration:underline;text-underline-offset:3px}
.brp-iconbtn{display:grid;place-items:center;width:36px;height:36px;border-radius:6px}
.brp-access{display:inline-flex;align-items:center;gap:7px;height:34px;margin-left:6px;padding:0 14px;border-radius:999px;font-size:13px;font-weight:600;background:var(--brm-deep);color:#fff;white-space:nowrap}
.brp-access--on{background:none;color:var(--brp-muted);padding:0 4px}

/* sections */
.brp-main{min-height:40vh}
.brp-sec{padding:clamp(56px,6.4vw,104px) 0}
.brp-sec--first{padding-top:clamp(28px,3.2vw,44px)}
.brp-sec--tight{padding:clamp(40px,4.6vw,72px) 0}
.brp-sec--first+.brp-sec--tight{padding-top:0}
.brp-sec--stone{background:var(--brm-stone)}
.brp-sec--dark{background:var(--brm-night);color:#fff}
.brp-shead{display:flex;align-items:flex-end;justify-content:space-between;gap:20px 40px;flex-wrap:wrap;margin-bottom:clamp(22px,2.6vw,36px)}
.brp-rule-label{display:flex;align-items:center;gap:16px;margin-bottom:clamp(18px,2vw,26px);font-size:12px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--brp-muted)}
.brp-rule-label:after{content:"";flex:1;height:1px;background:var(--brp-line)}
.brp-rule-label--gap{margin-top:clamp(40px,4vw,64px)}
.brp-more{display:inline-flex;align-items:center;gap:8px;padding-bottom:3px;border-bottom:1px solid currentColor;font-size:14.5px;font-weight:600;white-space:nowrap}
.brp-more svg,.brp-go svg{transition:transform .25s ease}
.brp-more:hover svg{transform:translateX(3px)}
.brp-more--on-dark{color:#fff}

/* shared item parts */
.brp-kick{display:flex;flex-wrap:wrap;align-items:center;gap:4px 21px;overflow:hidden;font-size:11.5px;line-height:1.3;font-weight:600;letter-spacing:.1em;text-transform:uppercase;color:var(--brp-muted)}
.brp-kick>*{margin-left:-11px;padding-left:10px;border-left:1px solid color-mix(in srgb,currentColor 45%,transparent)}
.brp-kick b{font-weight:700;color:var(--brm-deep)}
.brp-kick em{font-style:normal;border-left:0;margin-left:-8px;padding:1px 7px;border-radius:999px;background:#F6E7B4;color:#5B4300;letter-spacing:.04em}
.brp-sec--dark .brp-kick{color:rgba(255,255,255,.6)}
.brp-sec--dark .brp-kick b{color:#fff;border-left-color:rgba(255,255,255,.4)}
.brp-sum{display:block;font-size:15.5px;line-height:1.5;color:var(--brp-muted)}
.brp-sum--2{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.brp-sec--dark .brp-sum{color:var(--brp-dim)}
.brp-meta{font-size:13.5px;color:var(--brp-muted)}
.brp-sec--dark .brp-meta{color:rgba(255,255,255,.58)}
.brp-go{display:inline-flex;align-items:center;gap:7px;font-size:14.5px;font-weight:600;white-space:nowrap}
button:hover>* .brp-go svg:first-of-type,button:hover>.brp-go svg:first-of-type,a:hover .brp-go svg:first-of-type{transform:translateX(3px)}
.brp-lock{display:inline-grid;place-items:center;width:22px;height:22px;margin-left:2px;border-radius:50%;background:color-mix(in srgb,var(--brm-deep) 9%,transparent)}
.brp-sec--dark .brp-lock{background:rgba(255,255,255,.12)}
.brp-media{position:relative;display:block;overflow:hidden;border-radius:6px;background:var(--brm-deep);aspect-ratio:16/9}
.brp-media img{width:100%;height:100%;object-fit:cover;transition:transform 1.1s cubic-bezier(.2,.7,.2,1)}
button:hover>.brp-media img{transform:scale(1.025)}
.brp-art{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:flex-end;gap:8px;padding:clamp(18px,2.4vw,34px);color:rgba(255,255,255,.78);font-size:14px;background:linear-gradient(150deg,var(--brm-deep),var(--brm-night))}
.brp-art b{font-family:var(--brm-display);font-weight:400;font-size:clamp(40px,5vw,84px);line-height:.95;letter-spacing:-.03em;color:var(--brm-accent)}
.brp-cover{display:grid;grid-template-columns:minmax(0,.8fr) minmax(0,1fr);align-items:center;gap:clamp(18px,3vw,48px);padding:clamp(18px,3.2vw,48px);background:radial-gradient(120% 90% at 100% 0%,color-mix(in srgb,var(--brm-accent) 16%,transparent),transparent 60%),linear-gradient(150deg,var(--brm-deep),var(--brm-night));color:#fff}
.brp-cover-book{display:flex;flex-direction:column;justify-content:space-between;gap:14px;height:100%;max-height:100%;aspect-ratio:3/3.9;justify-self:center;padding:clamp(14px,1.8vw,26px);border-radius:3px;background:#F4F4F1;color:var(--brm-deep);box-shadow:0 30px 60px -24px rgba(0,0,0,.7),inset 5px 0 0 var(--brm-accent)}
.brp-cover-book i{font-style:normal;font-size:clamp(9px,.8vw,11px);font-weight:700;letter-spacing:.14em;text-transform:uppercase;opacity:.7}
.brp-cover-book b{font-family:var(--brm-display);font-weight:400;font-size:clamp(14px,1.75vw,25px);line-height:1.08;letter-spacing:-.015em}
.brp-cover-book em{font-style:normal;font-size:clamp(9px,.85vw,12px);opacity:.7}
.brp-cover-stat{display:flex;flex-direction:column;gap:10px}
.brp-cover-stat b{font-family:var(--brm-display);font-weight:400;font-size:clamp(34px,5.2vw,78px);line-height:.95;letter-spacing:-.03em;color:var(--brm-accent)}
.brp-cover-stat span{max-width:22ch;font-size:clamp(13px,1.2vw,17px);line-height:1.35;color:rgba(255,255,255,.76)}
.brp-play{position:absolute;left:16px;bottom:16px;display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:var(--brm-accent);color:var(--brm-deep)}

/* editor's briefing */
.brp-brief{display:grid;grid-template-columns:minmax(0,7.6fr) minmax(0,4.4fr);gap:clamp(24px,3.2vw,52px)}
.brp-brief--solo{grid-template-columns:minmax(0,1fr)}
.brp-leadstory{display:flex;flex-direction:column;gap:clamp(18px,2vw,26px);width:100%}
.brp-brief--solo .brp-leadstory{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);align-items:center;gap:clamp(24px,3.2vw,52px)}
.brp-leadstory-body{display:flex;flex-direction:column;gap:14px}
.brp-leadstory-h{font-family:var(--brm-display);font-size:clamp(28px,3.3vw,48px);line-height:1.05;letter-spacing:-.02em;text-wrap:balance}
.brp-leadstory .brp-sum{font-size:clamp(16px,1.3vw,18.5px);max-width:62ch}
.brp-leadstory-foot{display:flex;align-items:flex-end;justify-content:space-between;gap:16px 28px;flex-wrap:wrap;margin-top:6px;padding-top:16px;border-top:1px solid var(--brp-line)}
.brp-stat{display:flex;align-items:baseline;gap:10px;font-size:14px;color:var(--brp-muted);max-width:34ch}
.brp-stat b{flex:none;font-family:var(--brm-display);font-weight:400;font-size:30px;line-height:1;letter-spacing:-.02em;color:var(--brm-deep)}
.brp-foot-r{display:flex;align-items:center;gap:18px;flex-wrap:wrap;margin-left:auto}
.brp-brief-side{display:flex;flex-direction:column;padding-left:clamp(20px,2.6vw,40px);border-left:1px solid var(--brp-line)}
.brp-support{display:flex;flex-direction:column;gap:10px;width:100%;padding:clamp(18px,2vw,26px) 0}
.brp-support:first-child{padding-top:0}
.brp-support+.brp-support{border-top:1px solid var(--brp-line)}
.brp-support .brp-media{margin-bottom:6px}
.brp-support-h{font-family:var(--brm-display);font-size:clamp(20px,1.75vw,25px);line-height:1.14;letter-spacing:-.012em;text-wrap:balance}
.brp-support-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:4px}
button.brp-leadstory:hover .brp-leadstory-h,button.brp-support:hover .brp-support-h,button.brp-row:hover .brp-row-h,button.brp-episode:hover .brp-episode-h,button.brp-exp:hover .brp-exp-h,a.brp-tool:hover .brp-tool-h,a.brp-entry:hover .brp-entry-q{text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:.16em}

/* rows */
.brp-feed{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:clamp(28px,4vw,72px);border-top:1px solid var(--brp-line)}
.brp-feed>li,.brp-rows>li,.brp-pod-list>li{border-bottom:1px solid var(--brp-line)}
.brp-rows{border-top:1px solid var(--brp-line)}
.brp-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:clamp(16px,2.4vw,36px);align-items:center;width:100%;padding:clamp(18px,1.9vw,26px) 0}
.brp-row-main{display:flex;flex-direction:column;gap:8px;min-width:0}
.brp-row-h{font-family:var(--brm-display);font-size:clamp(19px,1.6vw,23px);line-height:1.18;letter-spacing:-.012em;text-wrap:balance}
.brp-row--dense .brp-row-h{font-size:clamp(18px,1.4vw,20.5px)}
.brp-row-foot{display:flex;align-items:center;gap:6px 18px;flex-wrap:wrap}
.brp-row-thumb{width:clamp(96px,11vw,152px);aspect-ratio:3/2;border-radius:5px;overflow:hidden;background:var(--brm-stone)}
.brp-row--dense .brp-row-thumb{width:clamp(84px,8vw,112px)}
.brp-row--sq .brp-row-thumb{width:72px;aspect-ratio:1}
.brp-row-thumb img{width:100%;height:100%;object-fit:cover}

/* topic index */
.brp-index{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0 clamp(24px,3vw,48px)}
.brp-index--related{grid-template-columns:repeat(3,minmax(0,1fr))}
.brp-entry{display:flex;flex-direction:column;gap:12px;height:100%;padding:22px 0 30px;border-top:1px solid color-mix(in srgb,var(--brm-deep) 34%,transparent)}
.brp-entry-top{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;min-height:44px}
.brp-entry-name{font-size:12px;font-weight:700;letter-spacing:.1em;text-transform:uppercase}
.brp-entry-motif{width:66px;height:44px;flex:none}
.brp-entry-q{font-family:var(--brm-display);font-size:clamp(22px,2vw,28px);line-height:1.12;letter-spacing:-.015em;text-wrap:balance}
.brp-entry-rep{font-size:14.5px;line-height:1.45;color:var(--brp-muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.brp-entry .brp-go{margin-top:auto;padding-top:6px}

/* podcast */
.brp-sec--dark .brp-shead{margin-bottom:clamp(26px,3vw,44px)}
.brp-pod{display:grid;grid-template-columns:minmax(0,7fr) minmax(0,5fr);gap:clamp(24px,3.4vw,56px);align-items:start}
.brp-episode{display:flex;flex-direction:column;gap:20px;width:100%}
.brp-episode-body{display:flex;flex-direction:column;gap:10px}
.brp-episode-h{font-family:var(--brm-display);font-size:clamp(24px,2.5vw,36px);line-height:1.08;letter-spacing:-.018em;text-wrap:balance}
.brp-episode .brp-go{margin-top:6px;color:var(--brm-accent)}
.brp-pod-list{border-top:1px solid var(--brp-lineD)}
.brp-pod-list>li{border-color:var(--brp-lineD)}
.brp-pod-list .brp-row{grid-template-columns:auto minmax(0,1fr)}
.brp-pod-list .brp-row-thumb{order:-1;background:rgba(255,255,255,.08)}
.brp-sec--dark .brp-more{color:#fff}

/* toolkit */
.brp-tools{display:grid;gap:clamp(18px,2vw,28px)}
.brp-tools--2{grid-template-columns:repeat(2,minmax(0,1fr))}
.brp-tools--3{grid-template-columns:repeat(3,minmax(0,1fr))}
.brp-tools--4{grid-template-columns:repeat(4,minmax(0,1fr))}
.brp-tool{display:flex;flex-direction:column;gap:18px;height:100%}
.brp-tool--wide{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);align-items:center;gap:clamp(24px,3.4vw,56px)}
.brp-tool-art{display:grid;place-items:center;aspect-ratio:16/10;border-radius:6px;background:var(--brm-night);padding:14% 16%}
.brp-tool--wide .brp-tool-art{aspect-ratio:16/8;padding:8% 22%}
.brp-tool-art .brp-motif{width:100%;height:100%}
.brp-tool-body{display:flex;flex-direction:column;gap:10px}
.brp-tool-h{font-family:var(--brm-display);font-size:clamp(20px,1.7vw,24px);line-height:1.14;letter-spacing:-.012em}
.brp-tool--wide .brp-tool-h{font-size:clamp(24px,2.5vw,34px)}
.brp-tool .brp-go{margin-top:4px}
.brp-motif{display:block;fill:none}
.brp-motif .m-a{fill:color-mix(in srgb,var(--brm-deep) 55%,#7fb39f)}
.brp-motif .m-b{fill:var(--brm-accent)}
.brp-motif .m-c{fill:color-mix(in srgb,var(--brm-deep) 82%,#fff)}
.brp-motif .m-line{stroke:rgba(255,255,255,.28);stroke-width:1}
.brp-motif .m-line-b{stroke:var(--brm-accent);stroke-width:1.5}
.brp-motif .m-ring{stroke:rgba(255,255,255,.3);stroke-width:1;fill:none}
.brp-motif .m-ring-a{stroke:var(--brm-accent);stroke-width:1;fill:none}
.brp-entry-motif .m-a,.brp-vhead-motif .m-a{fill:var(--brm-deep)}
.brp-entry-motif .m-b,.brp-vhead-motif .m-b{fill:color-mix(in srgb,var(--brm-accent) 78%,var(--brm-deep))}
.brp-entry-motif .m-c,.brp-vhead-motif .m-c{fill:color-mix(in srgb,var(--brm-deep) 20%,transparent)}
.brp-entry-motif .m-line,.brp-vhead-motif .m-line,.brp-entry-motif .m-ring,.brp-vhead-motif .m-ring{stroke:color-mix(in srgb,var(--brm-deep) 34%,transparent)}
.brp-entry-motif .m-line-b,.brp-entry-motif .m-ring-a,.brp-vhead-motif .m-line-b,.brp-vhead-motif .m-ring-a{stroke:var(--brm-deep)}

/* roles */
.brp-roles{display:grid;grid-template-columns:minmax(0,4.4fr) minmax(0,7.6fr);gap:clamp(24px,4vw,72px);align-items:start}
.brp-roles .brp-shead{margin-bottom:22px}
.brp-tabs{display:flex;flex-wrap:wrap;gap:4px 24px;border-bottom:1px solid var(--brp-line)}
.brp-tab{padding:10px 0;font-size:15px;font-weight:500;color:var(--brp-muted);box-shadow:inset 0 -2px 0 transparent}
.brp-tab:hover{color:var(--brm-deep)}
.brp-tab[aria-selected="true"]{color:var(--brm-deep);font-weight:600;box-shadow:inset 0 -2px 0 var(--brm-deep)}
.brp-role-h{font-family:var(--brm-display);font-size:clamp(22px,2vw,28px);line-height:1.12;letter-spacing:-.015em;margin-bottom:16px}
.brp-role-panel .brp-more{margin-top:22px}

/* experiences */
.brp-exp{display:grid;grid-template-columns:minmax(0,7fr) minmax(0,5fr);gap:clamp(24px,3.4vw,56px);align-items:center;width:100%}
.brp-exp .brp-media{aspect-ratio:16/9.4}
.brp-exp-body{display:flex;flex-direction:column;gap:12px}
.brp-exp-h{font-family:var(--brm-display);font-size:clamp(26px,2.8vw,40px);line-height:1.06;letter-spacing:-.018em;text-wrap:balance}
.brp-exp .brp-go{margin-top:6px}
.brp-exp+.brp-rows{margin-top:clamp(28px,3vw,44px)}

/* view headers, filters, results */
.brp-vhead{padding:clamp(30px,3.6vw,52px) 0 clamp(22px,2.4vw,32px);border-bottom:1px solid var(--brp-line)}
.brp-vhead-in{display:flex;align-items:flex-end;justify-content:space-between;gap:24px 40px;flex-wrap:wrap}
.brp-vhead-motif{width:clamp(120px,14vw,190px);height:auto;flex:none}
.brp-crumb{margin-bottom:14px;font-size:13px;font-weight:500;color:var(--brp-muted)}
.brp-crumb a{border-bottom:1px solid currentColor}
.brp-crumb span{margin:0 6px;opacity:.5}
.brp-filters{display:flex;align-items:center;justify-content:space-between;gap:12px 28px;flex-wrap:wrap;margin-bottom:18px}
.brp-filters--stack{flex-direction:column;align-items:stretch;gap:0;margin-bottom:22px;border-top:1px solid var(--brp-line)}
.brp-filters--stack .brp-filter{padding:11px 0;border-bottom:1px solid var(--brp-line)}
.brp-filter{display:flex;align-items:center;flex-wrap:wrap;gap:4px 22px}
.brp-filter-l{width:74px;flex:none;font-size:11.5px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:var(--brp-muted)}
.brp-fl{padding:5px 0;font-size:14.5px;font-weight:500;color:var(--brp-muted);box-shadow:inset 0 -1.5px 0 transparent}
.brp-fl:hover{color:var(--brm-deep)}
.brp-fl[aria-current="page"]{color:var(--brm-deep);font-weight:600;box-shadow:inset 0 -1.5px 0 var(--brm-deep)}
.brp-status-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.brp-status{display:flex;align-items:center;flex-wrap:wrap;gap:8px 10px;margin-bottom:14px;font-size:14.5px}
.brp-chip{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:999px;background:var(--brm-stone);font-size:13px;font-weight:500}
.brp-sec--stone .brp-chip{background:#fff}
.brp-chip:hover{background:color-mix(in srgb,var(--brm-deep) 12%,transparent)}
.brp-clear{font-size:14px;font-weight:600;border-bottom:1px solid currentColor}
.brp-sort{display:inline-flex;align-items:center;gap:8px;font-size:13.5px;color:var(--brp-muted)}
.brp-sort select{font:inherit;font-weight:600;color:var(--brm-deep);background:none;border:0;border-bottom:1px solid var(--brp-line);padding:4px 2px}
.brp-loadmore{margin-top:26px;text-align:center}
.brp-empty{padding:clamp(28px,4vw,56px) 0;font-size:16px;color:var(--brp-muted)}
.brp-empty b{font-family:var(--brm-display);font-weight:400;font-size:clamp(20px,1.8vw,24px);color:var(--brm-deep)}
.brp-empty p+p{margin-top:8px}
.brp-empty .brp-filter{margin-top:22px}

/* closing */
.brp-close{background:var(--brm-night);color:#fff;padding-top:clamp(40px,5vw,72px)}
.brp-lib-strip{display:flex;align-items:center;justify-content:space-between;gap:18px 40px;flex-wrap:wrap;padding-bottom:clamp(36px,4.4vw,64px);border-bottom:1px solid var(--brp-lineD)}
.brp-lib-strip p{margin-top:8px;max-width:60ch;color:var(--brp-dim)}
.brp-close-in{display:grid;grid-template-columns:minmax(0,7fr) minmax(0,5fr);gap:clamp(28px,5vw,96px);padding:clamp(48px,6vw,96px) 0}
.brp-close-h{font-family:var(--brm-display);font-weight:400;font-size:clamp(32px,4.2vw,60px);line-height:1.04;letter-spacing:-.022em;text-wrap:balance}
.brp-close-p{margin-top:16px;max-width:48ch;font-size:clamp(16px,1.3vw,19px);color:var(--brp-dim)}
.brp-close-keep{margin-top:26px}
.brp-subscribed{display:flex;align-items:center;gap:10px;margin-top:26px;font-size:15.5px;color:var(--brm-accent)}
.brp-close-side{align-self:end;padding-left:clamp(20px,3vw,44px);border-left:1px solid var(--brp-lineD)}
.brp-close-side h3{font-family:var(--brm-display);font-weight:400;font-size:clamp(22px,2vw,28px);line-height:1.12;letter-spacing:-.012em}
.brp-close-side p{margin:12px 0 22px;max-width:40ch;color:var(--brp-dim)}
.brp-sub{margin-top:26px;max-width:520px}
.brp-sub-row{display:flex;gap:10px}
.brp-sub input[type=email]{flex:1;min-width:0;height:46px;padding:0 18px;border-radius:999px;border:0;outline:0;background:rgba(255,255,255,.08);box-shadow:inset 0 0 0 1px rgba(255,255,255,.28);font:inherit;font-size:15.5px;color:#fff}
.brp-sub input[type=email]::placeholder{color:rgba(255,255,255,.5)}
.brp-sub input[type=email]:focus{box-shadow:inset 0 0 0 1.5px var(--brm-accent)}
.brp-check{display:flex;align-items:flex-start;gap:10px;margin-top:14px;font-size:14px;color:var(--brp-dim);cursor:pointer}
.brp-check input{width:16px;height:16px;margin-top:2px;accent-color:var(--brm-accent)}
.brp-sub-err{margin-top:10px;font-size:14px;color:#FFC9B8}
.brp-sub-note{margin-top:10px;font-size:12.5px;color:rgba(255,255,255,.5)}
.brp-foot{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:18px 24px;padding:26px 0;border-top:1px solid var(--brp-lineD)}
.brp-foot img{height:22px;width:auto}
.brp-foot nav{display:flex;flex-wrap:wrap;gap:8px 26px;font-size:13.5px;color:var(--brp-dim)}
.brp-foot nav a:hover{color:#fff}
.brp-foot small{font-size:13px;color:rgba(255,255,255,.45)}

/* subscribe modal */
.brp-modal{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;padding:20px;background:rgba(0,12,10,.72);backdrop-filter:blur(6px);animation:brpIn .25s ease}
@keyframes brpIn{from{opacity:0}to{opacity:1}}
.brp-modal-box{position:relative;width:min(520px,100%);padding:clamp(28px,4vw,44px);border-radius:14px;background:var(--brm-night);color:#fff;box-shadow:inset 0 0 0 1px var(--brp-lineD),0 40px 100px -30px rgba(0,0,0,.8)}
.brp-modal-box h2{margin-top:12px;font-family:var(--brm-display);font-weight:400;font-size:clamp(26px,3vw,34px);line-height:1.08;letter-spacing:-.018em}
.brp-modal-p{margin-top:12px;color:var(--brp-dim)}
.brp-modal-x{position:absolute;right:14px;top:14px;display:grid;place-items:center;width:36px;height:36px;border-radius:50%;color:rgba(255,255,255,.7)}
.brp-modal-x:hover{background:rgba(255,255,255,.1);color:#fff}

@media (max-width:1100px){
  .brp-tools--4{grid-template-columns:repeat(2,minmax(0,1fr))}
  .brp-index{grid-template-columns:repeat(2,minmax(0,1fr))}
}
@media (max-width:900px){
  .brp-mast-in{grid-template-columns:minmax(0,1fr);align-items:start;gap:22px}
  .brp-mast--slim .brp-mast-in{gap:12px}
  .brp-brief,.brp-pod,.brp-roles,.brp-exp,.brp-close-in,.brp-tool--wide,.brp-brief--solo .brp-leadstory{grid-template-columns:minmax(0,1fr)}
  .brp-brief-side{padding-left:0;border-left:0;border-top:1px solid var(--brp-line);padding-top:clamp(18px,2vw,26px)}
  .brp-close-side{padding-left:0;border-left:0;padding-top:28px;border-top:1px solid var(--brp-lineD)}
  .brp-feed{grid-template-columns:minmax(0,1fr)}
  .brp-tools--3{grid-template-columns:minmax(0,1fr)}
  .brp-tools--3 .brp-tool,.brp-tools--2 .brp-tool{display:grid;grid-template-columns:minmax(0,.8fr) minmax(0,1.2fr);align-items:center}
  .brp-access{display:none}
  .brp-menu-pop{grid-template-columns:repeat(2,max-content)}
}
@media (max-width:640px){
  .brp-index,.brp-tools--2,.brp-tools--4{grid-template-columns:minmax(0,1fr)}
  .brp-tools--4 .brp-tool,.brp-tools--3 .brp-tool,.brp-tools--2 .brp-tool{display:grid;grid-template-columns:104px minmax(0,1fr);align-items:start;gap:16px}
  .brp-tool-art{aspect-ratio:1;padding:14%}
  .brp-support .brp-media{display:none}
  .brp-cover{grid-template-columns:minmax(0,.7fr) minmax(0,1fr)}
  .brp-cover-book b{font-size:12.5px}
  .brp-cover-book em{display:none}
  .brp-entry-top{min-height:0}
  .brp-entry-motif{width:54px;height:36px}
  .brp-row{gap:14px}
  .brp-row-thumb,.brp-row--dense .brp-row-thumb{width:76px}
  .brp-sub-row{flex-direction:column}
  .brp-sub-row .brp-btn{width:100%}
  .brp-nav-topics{gap:20px}
  .brp-menu-pop{position:fixed;left:12px;right:12px;top:auto;grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
  .brp-filter-l{width:100%}
  .brp-vhead-motif{display:none}
  .brp-textbtn{display:none}
  .brp-leadstory-foot{align-items:flex-start;flex-direction:column}
  .brp-foot-r{margin-left:0}
}
@media (prefers-reduced-motion:reduce){.brp *{transition:none!important;animation:none!important}}
`;
