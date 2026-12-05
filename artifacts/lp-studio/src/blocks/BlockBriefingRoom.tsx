import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ElementType, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, BookOpen, CalendarDays, ChevronLeft, ChevronRight, Download, FileText, Headphones, Lock, Play, Search, SlidersHorizontal, Unlock, X } from "lucide-react";
import type { BrandConfig } from "@/lib/brand-config";
import type { BriefingFormat, BriefingItem, BriefingRoomBlockProps } from "@/lib/block-types";
import { usePageContext } from "@/lib/page-context";
import { useStaticRender } from "@/lib/reveal-fallback";
import { getAutoplayEmbedUrl, isNativeVideoUrl } from "@/lib/video-utils";
import { HUB_BODY, HUB_DISPLAY, resolveHubPalette } from "@/lib/hub-theme";
import { CtaButton } from "@/components/CtaButton";
import { InlineText } from "@/components/InlineText";
import { InlineImageButton } from "@/components/InlineImageButton";
import { HubGateModal } from "./hub/HubGate";
import { readHubUnlock, type HubGateConfig } from "./hub/hub-gate";
import { trackHubAsset, trackHubInteraction } from "./hub/hub-assets";
import { useHubSeen } from "./hub/use-hub-seen";
import {
  BRIEFING_FORMAT_LABEL,
  briefingAsset,
  briefingNeedsGate,
  briefingVerb,
  briefingViewMode,
  featuredItem,
  featuredParamFrom,
  itemsByCollection,
  matchesQuery,
  paragraphs,
} from "@/lib/briefing-room";

/* ----------------------------------------------------------------------------
 * Briefing Room — type "briefing-room"
 *
 * An executive content library on one page: a dark masthead with the featured
 * piece, a sticky bar of collections + search + access status, then each
 * collection as an editorial grid (a lead card and supporting cards). Every
 * item opens in a full-screen on-page viewer: video and podcast players,
 * an audio player, a document reader for reports and guides, a long-form
 * article layout for stories, and an event sheet. Nothing links out unless
 * the author chose to.
 *
 * Gate + tracking come from the Content Hub engine: items marked `free` open
 * for everyone; anything else asks for an email once (linked form, Marketo or
 * the simple form), after which everything on the site unlocks. Opens, viewer
 * time, downloads and searches beacon to /api/lp/track/asset and show in
 * Analytics → Resources, attributed to the lead after the unlock.
 * -------------------------------------------------------------------------- */

interface Props {
  props: BriefingRoomBlockProps;
  brand: BrandConfig;
  blockId?: string;
  onFieldChange?: (updated: BriefingRoomBlockProps) => void;
}

/** Equal-width columns for n cards: 2 for 2 or 4, 3 otherwise, 1 for a single card. */
export function gridCols(n: number): number {
  if (n <= 1) return 1;
  if (n === 2 || n === 4) return 2;
  return 3;
}

/** Collections mostly without photography read better as a list than as image cards. */
export function collectionLayout(items: BriefingItem[]): "cards" | "list" {
  if (!items.length) return "list";
  const withThumb = items.filter((i) => !!i.thumbnailUrl).length;
  return withThumb / items.length >= 0.75 ? "cards" : "list";
}

export const FORMAT_ICON: Record<BriefingFormat, typeof Play> = {
  video: Play,
  podcast: Headphones,
  report: FileText,
  article: BookOpen,
  guide: FileText,
  event: CalendarDays,
  tool: SlidersHorizontal,
};

function hex(c: string | undefined, fallback: string): string {
  return c && /^#[0-9a-f]{6}$/i.test(c.trim()) ? c.trim() : fallback;
}
function mix(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return "#" + pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, "0")).join("");
}

export function BlockBriefingRoom({ props, brand, blockId, onFieldChange }: Props) {
  const isEditor = !!onFieldChange;
  const staticRender = useStaticRender();
  const { pageId, sessionId } = usePageContext();
  const ctx = useMemo(() => ({ pageId, sessionId, blockId }), [pageId, sessionId, blockId]);
  const items = props.items ?? [];
  const collections = props.collections ?? [];
  // `?featured=2` / `?featured=item-key` swaps the masthead feature. Read after mount so the
  // server/static HTML stays the default; ignored in the builder.
  const [featuredParam, setFeaturedParam] = useState("");
  useEffect(() => {
    if (!isEditor) setFeaturedParam(featuredParamFrom(window.location.search));
  }, [isEditor]);
  const featured = featuredItem(props, isEditor ? "" : featuredParam);

  // Inline editing (builder only): field helpers, never inside a <button>/<a>.
  const field = (key: "brandLine" | "eyebrow" | "intro" | "closingHeadline" | "closingBody") =>
    onFieldChange ? (v: string) => onFieldChange({ ...props, [key]: v }) : undefined;
  const updateItem = (item: BriefingItem, patch: Partial<BriefingItem>) => {
    if (!onFieldChange) return;
    const idx = items.indexOf(item);
    if (idx < 0) return;
    onFieldChange({ ...props, items: items.map((it, i) => (i === idx ? { ...it, ...patch } : it)) });
  };
  const updateCollection = (id: string, patch: Partial<(typeof collections)[number]>) =>
    onFieldChange?.({ ...props, collections: collections.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  const itemEdit = (item: BriefingItem): ItemEdit | undefined =>
    onFieldChange ? { set: (patch) => updateItem(item, patch) } : undefined;

  const deep = hex(brand.primaryColor, "#003A30");
  const accent = hex(brand.accentColor, "#C7E738");
  const vars = {
    "--brm-deep": deep,
    "--brm-accent": accent,
    "--brm-night": mix(deep, "#000000", 0.86),
    "--brm-night2": mix(deep, "#000000", 0.78),
    "--brm-paper": "#FAF8F3",
    "--brm-stone": mix("#FAF8F3", deep, 0.06),
    "--brm-ink": mix(deep, "#000000", 0.55),
    "--brm-display": HUB_DISPLAY,
    "--brm-body": HUB_BODY,
  } as CSSProperties;

  const [unlocked, setUnlocked] = useState(false);
  useEffect(() => setUnlocked(!!readHubUnlock()), []);
  const [tab, setTab] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [viewing, setViewing] = useState<BriefingItem | null>(null);
  const [pending, setPending] = useState<BriefingItem | null>(null);
  const openedAt = useRef(0);
  const rootRef = useRef<HTMLElement | null>(null);
  const assets = useMemo(() => items.map(briefingAsset), [items]);
  useHubSeen(rootRef, assets, ctx, !isEditor && !staticRender);

  const gate = props.gate;
  const hubGate: HubGateConfig = { ...(gate ?? {}), enabled: !!gate?.enabled, mode: "first-open" };
  const gatePalette = useMemo(() => resolveHubPalette({ theme: "midnight", surface: "dark" }, brand, "library"), [brand]);

  const reallyOpen = useCallback(
    (item: BriefingItem) => {
      const mode = briefingViewMode(item);
      const asset = briefingAsset(item);
      if (mode === "external") {
        trackHubAsset(ctx, asset, "open");
        if (item.externalUrl) window.open(item.externalUrl, "_blank", "noopener");
        return;
      }
      trackHubAsset(ctx, asset, "view");
      openedAt.current = Date.now();
      setViewing(item);
    },
    [ctx],
  );

  const open = useCallback(
    (item: BriefingItem) => {
      if (briefingNeedsGate(item, gate, { unlocked, isEditor })) {
        setPending(item);
        return;
      }
      reallyOpen(item);
    },
    [gate, unlocked, isEditor, reallyOpen],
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

  // Search beacons, debounced.
  useEffect(() => {
    if (isEditor || !query.trim()) return;
    const t = setTimeout(() => trackHubInteraction(ctx, "search", { detail: query.trim(), value: items.filter((i) => matchesQuery(i, query)).length }), 900);
    return () => clearTimeout(t);
  }, [query, isEditor, ctx, items]);

  const grouped = itemsByCollection(collections, items)
    .filter((g) => tab === "all" || g.collection.id === tab)
    .map((g) => ({ ...g, items: g.items.filter((i) => matchesQuery(i, query)) }))
    .filter((g) => g.items.length > 0);
  const counts = useMemo(() => Object.fromEntries(itemsByCollection(collections, items).map((g) => [g.collection.id, g.items.length])), [collections, items]);
  const freeCount = items.filter((i) => i.free).length;
  const locked = !!gate?.enabled && !unlocked && !isEditor;

  const cta = (label: string, className: string, children?: ReactNode) =>
    props.chilipiperUrl ? (
      <CtaButton ctaAction="chilipiper" chilipiperUrl={props.chilipiperUrl} brand={brand} source="briefing-room" modalTheme="dark" className={className}>
        {children ?? label}
      </CtaButton>
    ) : null;

  const headline = (props.headline ?? "").split("\n");

  return (
    <section ref={rootRef} className="brm" style={vars} data-briefing-room>
      <style>{BRM_CSS}</style>

      {/* Masthead */}
      <header className="brm-mast">
        <div className="brm-wrap brm-bar">
          <div className="brm-brand">
            {props.logoUrl ? <img src={props.logoUrl} alt={brand.brandName || "Logo"} /> : null}
            {props.brandLine || isEditor ? (
              <span className="brm-brandline">
                <InlineText as="span" value={props.brandLine ?? ""} onUpdate={field("brandLine")} />
              </span>
            ) : null}
          </div>
          {cta(props.navCtaLabel || "Book a briefing", "brm-btn brm-btn--ghost brm-btn--sm")}
        </div>
        <div className="brm-wrap brm-hero">
          <div className="brm-hero-copy">
            {props.eyebrow || isEditor ? (
              <p className="brm-eyebrow">
                <InlineText as="span" value={props.eyebrow ?? ""} onUpdate={field("eyebrow")} />
              </p>
            ) : null}
            <h1 className="brm-h1">
              {headline.map((l, i) => (
                <span key={i} className={i === headline.length - 1 && headline.length > 1 ? "brm-hl" : undefined}>
                  <InlineText
                    as="span"
                    value={l}
                    onUpdate={onFieldChange ? (v) => onFieldChange({ ...props, headline: headline.map((x, j) => (j === i ? v : x)).join("\n") }) : undefined}
                  />
                </span>
              ))}
            </h1>
            {props.intro || isEditor ? (
              <p className="brm-intro">
                <InlineText as="span" value={props.intro ?? ""} onUpdate={field("intro")} multiline />
              </p>
            ) : null}
            {collections.length ? (
              <ul className="brm-ledger" aria-label="What's inside">
                {collections.map((c) => (
                  <li key={c.id}>
                    <b>{String(counts[c.id] ?? 0).padStart(2, "0")}</b>
                    <InlineText as="span" value={c.label} onUpdate={onFieldChange ? (v) => updateCollection(c.id, { label: v }) : undefined} />
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          {featured ? (
            <FeatureCard item={featured} edit={itemEdit(featured)} onOpen={() => open(featured)} />
          ) : null}
        </div>
      </header>

      {/* Sticky bar */}
      <div className="brm-sticky">
        <div className="brm-wrap brm-toolbar">
          <div className="brm-tabs" role="tablist" aria-label="Collections">
            <button type="button" role="tab" aria-selected={tab === "all"} className="brm-tab" onClick={() => setTab("all")}>
              All <span>{items.length}</span>
            </button>
            {collections.map((c) => (
              <button key={c.id} type="button" role="tab" aria-selected={tab === c.id} className="brm-tab" onClick={() => setTab(c.id)}>
                {c.label} <span>{counts[c.id] ?? 0}</span>
              </button>
            ))}
          </div>
          <div className="brm-tools">
            <label className="brm-search">
              <Search size={16} aria-hidden />
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" aria-label="Search the briefing room" />
            </label>
            {gate?.enabled ? (
              locked ? (
                <button type="button" className="brm-access" onClick={() => setPending(items.find((i) => !i.free) ?? null)}>
                  <Lock size={14} aria-hidden /> {freeCount > 0 ? `${freeCount} free · Unlock all` : "Unlock all"}
                </button>
              ) : (
                <span className="brm-access brm-access--on">
                  <Unlock size={14} aria-hidden /> Full access
                </span>
              )
            ) : null}
          </div>
        </div>
      </div>

      {/* Collections */}
      <div className="brm-lib">
        <div className="brm-wrap">
          {grouped.length === 0 ? <p className="brm-empty">Nothing matches &ldquo;{query}&rdquo;.</p> : null}
          {grouped.map((g, gi) => (
            <section key={g.collection.id} className="brm-coll" aria-labelledby={`brm-c-${g.collection.id}`}>
              <div className="brm-coll-head">
                <div>
                  <p className="brm-coll-label">
                    <span className="brm-num">{String(collections.findIndex((c) => c.id === g.collection.id) + 1).padStart(2, "0")}</span>
                    {!isEditor ? g.collection.label : <InlineText as="span" value={g.collection.label} onUpdate={(v) => updateCollection(g.collection.id, { label: v })} />}
                  </p>
                  <h2 id={`brm-c-${g.collection.id}`} className="brm-h2">
                    <InlineText
                      as="span"
                      value={g.collection.title || g.collection.label}
                      onUpdate={onFieldChange ? (v) => updateCollection(g.collection.id, { title: v }) : undefined}
                    />
                  </h2>
                </div>
                {g.collection.description || isEditor ? (
                  <p className="brm-coll-desc">
                    <InlineText as="span" value={g.collection.description ?? ""} onUpdate={onFieldChange ? (v) => updateCollection(g.collection.id, { description: v }) : undefined} multiline />
                  </p>
                ) : null}
              </div>
              {collectionLayout(g.items) === "cards" ? (
                <div className={`brm-grid brm-grid--${gridCols(g.items.length)}`}>
                  {g.items.map((it, i) => (
                    <Card key={it.key || `${gi}-${i}`} item={it} wide={g.items.length === 1} locked={locked && !it.free} free={locked && !!it.free} edit={itemEdit(it)} onOpen={() => open(it)} />
                  ))}
                </div>
              ) : (
                <ol className="brm-list">
                  {g.items.map((it, i) => (
                    <Row key={it.key || `${gi}-${i}`} item={it} n={i + 1} locked={locked && !it.free} free={locked && !!it.free} edit={itemEdit(it)} onOpen={() => open(it)} />
                  ))}
                </ol>
              )}
            </section>
          ))}
        </div>
      </div>

      {/* Closing */}
      {props.closingHeadline || isEditor ? (
        <div className="brm-close">
          <div className="brm-wrap brm-close-in">
            <h2 className="brm-close-h">
              <InlineText as="span" value={props.closingHeadline ?? ""} onUpdate={field("closingHeadline")} multiline />
            </h2>
            <div>
              {props.closingBody || isEditor ? (
                <p>
                  <InlineText as="span" value={props.closingBody ?? ""} onUpdate={field("closingBody")} multiline />
                </p>
              ) : null}
              {cta(props.closingCtaLabel || "Book a briefing", "brm-btn brm-btn--deep", (
                <>
                  {props.closingCtaLabel || "Book a briefing"} <ArrowUpRight size={16} aria-hidden />
                </>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {viewing ? (
        <Viewer
          item={viewing}
          items={items}
          onClose={close}
          onSwitch={switchTo}
          onDownload={(it) => trackHubAsset(ctx, briefingAsset(it), "download")}
          onExternal={(it) => trackHubAsset(ctx, briefingAsset(it), "open")}
          vars={vars}
          cta={cta}
          locked={(it) => briefingNeedsGate(it, gate, { unlocked, isEditor })}
        />
      ) : null}

      {gate?.enabled && !isEditor ? (
        <HubGateModal
          gate={hubGate}
          open={!!pending}
          onClose={() => setPending(null)}
          onUnlocked={() => {
            setUnlocked(true);
            const p = pending;
            setPending(null);
            if (p) reallyOpen(p);
          }}
          palette={gatePalette}
          brand={brand}
        />
      ) : null}
    </section>
  );
}

function FormatChip({ item, dark }: { item: BriefingItem; dark?: boolean }) {
  const Icon = FORMAT_ICON[item.format];
  return (
    <span className={dark ? "brm-chip brm-chip--dark" : "brm-chip"}>
      <Icon size={12} aria-hidden />
      {BRIEFING_FORMAT_LABEL[item.format]}
      {item.meta ? <em>{item.meta}</em> : null}
    </span>
  );
}

function Thumb({ item }: { item: BriefingItem; large?: boolean }) {
  const playable = item.format === "video" || item.format === "podcast";
  return (
    <div className={`brm-thumb brm-thumb--${item.format}${item.thumbnailUrl ? "" : " brm-thumb--art"}`}>
      {item.thumbnailUrl ? (
        <img src={item.thumbnailUrl} alt="" loading="lazy" />
      ) : (
        <div className="brm-art" aria-hidden>
          {item.stat ? (
            <span className="brm-art-stat">
              <b>{item.stat.value}</b>
              <span>{item.stat.label}</span>
            </span>
          ) : (
            <span className="brm-art-word">{item.org || BRIEFING_FORMAT_LABEL[item.format]}</span>
          )}
        </div>
      )}
      {playable ? (
        <span className="brm-play" aria-hidden>
          {item.format === "podcast" && !item.videoUrl ? <Headphones size={18} /> : <Play size={18} fill="currentColor" />}
        </span>
      ) : null}
    </div>
  );
}

/** Builder-only edit handle for one item (inline text + image swaps). */
interface ItemEdit {
  set: (patch: Partial<BriefingItem>) => void;
}

/** Click-to-edit text in the builder, plain text everywhere else. */
function Txt({ value, onUpdate, multiline }: { value: string; onUpdate?: (v: string) => void; multiline?: boolean }) {
  return onUpdate ? <InlineText as="span" value={value} onUpdate={onUpdate} multiline={multiline} /> : <>{value}</>;
}

function FeatureCard({ item, edit, onOpen }: { item: BriefingItem; edit?: ItemEdit; onOpen: () => void }) {
  const Shell: ElementType = edit ? "div" : "button";
  const shell = edit ? {} : { type: "button" as const, onClick: onOpen, "aria-label": `${briefingVerb(item)}: ${item.title}` };
  return (
    <Shell className="brm-feature" data-briefing-feature={item.key || undefined} {...shell}>
      {item.featureImageUrl || edit ? (
        <div className="brm-feature-media" onClick={edit ? onOpen : undefined}>
          {item.featureImageUrl ? (
            <img className="brm-feature-img" src={item.featureImageUrl} alt="" />
          ) : (
            <div className="brm-feature-img brm-feature-img--empty" data-briefing-photo-slot>Featured image</div>
          )}
          {edit ? <InlineImageButton value={item.featureImageUrl ?? ""} onChange={(url) => edit.set({ featureImageUrl: url })} label="Featured image" position="bottom-left" /> : null}
        </div>
      ) : null}
      <div className="brm-feature-body">
        <span className="brm-feature-top">
          <span className="brm-feature-label">Featured {BRIEFING_FORMAT_LABEL[item.format].toLowerCase()}</span>
          {item.meta ? <span className="brm-feature-meta">{item.meta}</span> : null}
        </span>
        {item.stat ? (
          <span className="brm-feature-stat">
            <b>{item.stat.value}</b>
            <span>{item.stat.label}</span>
          </span>
        ) : null}
        <span className="brm-feature-title">
          <Txt value={item.title} onUpdate={edit ? (v) => edit.set({ title: v }) : undefined} />
        </span>
        {item.summary || edit ? (
          <span className="brm-feature-sum">
            <Txt value={item.summary ?? ""} onUpdate={edit ? (v) => edit.set({ summary: v }) : undefined} multiline />
          </span>
        ) : null}
        <span
          className="brm-btn brm-btn--accent"
          role={edit ? "button" : undefined}
          tabIndex={edit ? 0 : undefined}
          onClick={edit ? onOpen : undefined}
        >
          {briefingVerb(item)} {item.format === "report" ? "the report" : "now"} <ArrowUpRight size={16} aria-hidden />
        </span>
      </div>
    </Shell>
  );
}

function Row({ item, n, locked, free, edit, onOpen }: { item: BriefingItem; n: number; locked: boolean; free: boolean; edit?: ItemEdit; onOpen: () => void }) {
  const Icon = FORMAT_ICON[item.format];
  const Shell: ElementType = edit ? "div" : "button";
  const shell = edit ? {} : { type: "button" as const, onClick: onOpen };
  return (
    <li>
      <Shell className="brm-row" data-briefing-item={item.key} {...shell}>
        <span className="brm-row-n">{String(n).padStart(2, "0")}</span>
        <span className="brm-row-media" aria-hidden onClick={edit ? onOpen : undefined}>
          {item.thumbnailUrl ? <img src={item.thumbnailUrl} alt="" loading="lazy" /> : <Icon size={22} strokeWidth={1.5} />}
        </span>
        <span className="brm-row-main">
          <span className="brm-row-kicker">
            <span>{BRIEFING_FORMAT_LABEL[item.format]}</span>
            {item.org || edit ? (
              <span>
                <Txt value={item.org ?? ""} onUpdate={edit ? (v) => edit.set({ org: v }) : undefined} />
              </span>
            ) : null}
            {item.meta ? <span>{item.meta}</span> : null}
          </span>
          <span className="brm-row-title">
            <Txt value={item.title} onUpdate={edit ? (v) => edit.set({ title: v }) : undefined} />
          </span>
          {item.summary || edit ? (
            <span className="brm-row-sum">
              <Txt value={item.summary ?? ""} onUpdate={edit ? (v) => edit.set({ summary: v }) : undefined} multiline />
            </span>
          ) : null}
        </span>
        <span className="brm-row-side">
          {item.stat ? (
            <span className="brm-row-stat">
              <b>{item.stat.value}</b>
              <span>{item.stat.label}</span>
            </span>
          ) : null}
        </span>
        <span className="brm-row-go">
          {edit ? <InlineImageButton value={item.thumbnailUrl ?? ""} onChange={(url) => edit.set({ thumbnailUrl: url })} label="Thumbnail" compact inline /> : null}
          {free ? <span className="brm-free">Free</span> : locked ? <Lock size={14} aria-label="Unlock to open" /> : null}
          {briefingVerb(item)} <ArrowUpRight size={15} aria-hidden />
        </span>
      </Shell>
    </li>
  );
}

function Card({ item, wide, locked, free, edit, onOpen }: { item: BriefingItem; wide?: boolean; locked: boolean; free: boolean; edit?: ItemEdit; onOpen: () => void }) {
  const Shell: ElementType = edit ? "div" : "button";
  const shell = edit ? {} : { type: "button" as const, onClick: onOpen };
  return (
    <Shell className={`brm-card${wide ? " brm-card--wide" : ""}`} data-briefing-item={item.key} {...shell}>
      <div className="brm-card-media" onClick={edit ? onOpen : undefined}>
        <Thumb item={item} />
        <span className="brm-card-chips">
          <FormatChip item={item} />
        </span>
        {free ? <span className="brm-free brm-card-flag">Free</span> : locked ? <span className="brm-lock brm-card-flag" aria-label="Unlock to open"><Lock size={13} /></span> : null}
        {edit ? <InlineImageButton value={item.thumbnailUrl ?? ""} onChange={(url) => edit.set({ thumbnailUrl: url })} label="Thumbnail" position="bottom-left" /> : null}
      </div>
      <div className="brm-card-body">
        {item.org || edit ? (
          <span className="brm-org">
            <Txt value={item.org ?? ""} onUpdate={edit ? (v) => edit.set({ org: v }) : undefined} />
          </span>
        ) : null}
        <span className="brm-card-title">
          <Txt value={item.title} onUpdate={edit ? (v) => edit.set({ title: v }) : undefined} />
        </span>
        {item.summary || edit ? (
          <span className="brm-card-sum">
            <Txt value={item.summary ?? ""} onUpdate={edit ? (v) => edit.set({ summary: v }) : undefined} multiline />
          </span>
        ) : null}
        <span className="brm-card-foot">
          {item.stat && item.thumbnailUrl ? (
            <span className="brm-stat">
              <b>{item.stat.value}</b> {item.stat.label}
            </span>
          ) : (
            <span />
          )}
          <span className="brm-go" role={edit ? "button" : undefined} tabIndex={edit ? 0 : undefined} onClick={edit ? onOpen : undefined}>
            {briefingVerb(item)} <ArrowUpRight size={15} aria-hidden />
          </span>
        </span>
      </div>
    </Shell>
  );
}

export function Viewer({
  item,
  items,
  related: relatedOverride,
  relatedLabel,
  onClose,
  onSwitch,
  onDownload,
  onExternal,
  vars,
  cta,
  locked,
}: {
  item: BriefingItem;
  items: BriefingItem[];
  /** Items to suggest under the piece. Default: the others in its collection. */
  related?: BriefingItem[];
  relatedLabel?: string;
  onClose: () => void;
  onSwitch: (it: BriefingItem) => void;
  onDownload: (it: BriefingItem) => void;
  onExternal: (it: BriefingItem) => void;
  vars: CSSProperties;
  cta: (label: string, className: string, children?: ReactNode) => ReactNode;
  locked: (it: BriefingItem) => boolean;
}) {
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const idx = items.indexOf(item);
  const prev = idx > 0 ? items[idx - 1] : undefined;
  const next = idx >= 0 && idx < items.length - 1 ? items[idx + 1] : undefined;
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const mode = briefingViewMode(item);
  const related = (relatedOverride ?? items.filter((i) => i !== item && i.collection === item.collection)).slice(0, 3);
  const body = (() => {
    if (mode === "player") {
      const src = item.videoUrl ?? "";
      return (
        <div className="brm-v-stage">
          <div className="brm-v-player">
            {isNativeVideoUrl(src) ? (
              <video src={src} controls autoPlay playsInline poster={item.thumbnailUrl} />
            ) : (
              <iframe src={getAutoplayEmbedUrl(src)} title={item.title} allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowFullScreen />
            )}
          </div>
          <Article item={item} compact />
        </div>
      );
    }
    if (mode === "audio") {
      return (
        <div className="brm-v-stage">
          <div className="brm-v-audio">
            <div className="brm-v-audio-art">{item.thumbnailUrl ? <img src={item.thumbnailUrl} alt="" /> : <Headphones size={48} strokeWidth={1.4} />}</div>
            <div className="brm-v-audio-meta">
              <FormatChip item={item} dark />
              <p className="brm-v-audio-title">{item.title}</p>
              {item.byline ? <p className="brm-v-by">{item.byline}</p> : null}
              <audio src={item.audioUrl} controls autoPlay preload="metadata" />
            </div>
          </div>
          <Article item={item} compact />
        </div>
      );
    }
    if (mode === "document") {
      return (
        <div className="brm-v-doc">
          <iframe src={`${item.fileUrl}#view=FitH`} title={item.title} />
        </div>
      );
    }
    return (
      <div className="brm-v-read">
        {item.thumbnailUrl && mode === "event" ? <img className="brm-v-cover" src={item.thumbnailUrl} alt="" /> : null}
        <Article item={item} />
        {item.externalUrl ? (
          <div className="brm-v-cta">
            <a className="brm-btn brm-btn--accent" href={item.externalUrl} target="_blank" rel="noopener noreferrer" onClick={() => onExternal(item)}>
              {item.ctaLabel || (mode === "event" ? "Request a spot" : "Read the full version")} <ArrowUpRight size={16} aria-hidden />
            </a>
          </div>
        ) : null}
        {mode !== "event" ? (
          <div className="brm-v-talk">
            <p>Want to talk through what this could mean for your organization?</p>
            {cta("Book a private briefing", "brm-btn brm-btn--ghost")}
          </div>
        ) : null}
      </div>
    );
  })();

  return createPortal(
    <div className="brm brm-viewer" style={vars} role="dialog" aria-modal="true" aria-label={item.title}>
      <style>{BRM_CSS}</style>
      <div className="brm-v-top">
        <div className="brm-v-title">
          <FormatChip item={item} dark />
          <span>{item.title}</span>
        </div>
        <div className="brm-v-actions">
          {mode === "document" && item.readerUrl ? (
            <a className="brm-btn brm-btn--ghost brm-btn--sm" href={item.readerUrl} target="_blank" rel="noopener noreferrer" onClick={() => onExternal(item)}>
              Interactive version <ArrowUpRight size={14} aria-hidden />
            </a>
          ) : null}
          {mode === "document" && item.fileUrl ? (
            <a className="brm-btn brm-btn--accent brm-btn--sm" href={item.fileUrl} download onClick={() => onDownload(item)}>
              <Download size={14} aria-hidden /> Download
            </a>
          ) : null}
          <button ref={closeRef} type="button" className="brm-v-close" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>
      </div>
      <div className="brm-v-scroll">
        {body}
        {related.length > 0 ? (
          <div className="brm-v-related">
            <p className="brm-coll-label">{relatedLabel || "More in this collection"}</p>
            <div className="brm-v-rel-grid">
              {related.map((r) => (
                <button key={r.key || r.title} type="button" className="brm-v-rel" onClick={() => onSwitch(r)}>
                  <Thumb item={r} />
                  <span className="brm-v-rel-body">
                    <FormatChip item={r} dark />
                    <span>{r.title}</span>
                  </span>
                  {locked(r) ? <Lock size={13} className="brm-v-rel-lock" aria-label="Unlock to open" /> : null}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
      <div className="brm-v-nav">
        <button type="button" disabled={!prev} onClick={() => prev && onSwitch(prev)}>
          <ChevronLeft size={16} aria-hidden /> Previous
        </button>
        <button type="button" disabled={!next} onClick={() => next && onSwitch(next)}>
          Next <ChevronRight size={16} aria-hidden />
        </button>
      </div>
    </div>,
    document.body,
  );
}

function Article({ item, compact }: { item: BriefingItem; compact?: boolean }) {
  const stats = item.stats?.length ? item.stats : item.stat ? [item.stat] : [];
  return (
    <article className={compact ? "brm-art-wrap brm-art-wrap--compact" : "brm-art-wrap"}>
      {!compact ? (
        <header>
          {item.org ? <p className="brm-org">{item.org}</p> : null}
          <h3 className="brm-a-title">{item.title}</h3>
          {item.dek || item.summary ? <p className="brm-a-dek">{item.dek || item.summary}</p> : null}
          {item.byline ? <p className="brm-v-by">{item.byline}</p> : null}
        </header>
      ) : (
        <header>
          <h3 className="brm-a-title brm-a-title--sm">{item.title}</h3>
          {item.byline ? <p className="brm-v-by">{item.byline}</p> : null}
          {item.dek || item.summary ? <p className="brm-a-dek">{item.dek || item.summary}</p> : null}
        </header>
      )}
      {stats.length ? (
        <div className="brm-a-stats">
          {stats.map((s, i) => (
            <div key={i}>
              <b>{s.value}</b>
              <span>{s.label}</span>
            </div>
          ))}
        </div>
      ) : null}
      {(item.sections ?? []).map((s, i) => (
        <section key={i} className="brm-a-sec">
          {s.heading ? <h4>{s.heading}</h4> : null}
          {paragraphs(s.body).map((p, j) =>
            p.startsWith("- ") ? (
              <ul key={j}>
                {p
                  .split(/\n/)
                  .map((l) => l.replace(/^-\s*/, "").trim())
                  .filter(Boolean)
                  .map((l, k) => (
                    <li key={k}>{l}</li>
                  ))}
              </ul>
            ) : (
              <p key={j}>{p}</p>
            ),
          )}
          {i === 0 && item.quote?.text ? (
            <figure className="brm-a-quote">
              <blockquote>&ldquo;{item.quote.text}&rdquo;</blockquote>
              <figcaption>
                <b>{item.quote.name}</b>
                {item.quote.role ? <span>{item.quote.role}</span> : null}
              </figcaption>
            </figure>
          ) : null}
        </section>
      ))}
      {(item.sections ?? []).length === 0 && item.quote?.text ? (
        <figure className="brm-a-quote">
          <blockquote>&ldquo;{item.quote.text}&rdquo;</blockquote>
          <figcaption>
            <b>{item.quote.name}</b>
            {item.quote.role ? <span>{item.quote.role}</span> : null}
          </figcaption>
        </figure>
      ) : null}
    </article>
  );
}

export const BRM_CSS = `
.brm{--brm-line:rgba(255,255,255,.14);--brm-lineD:rgba(11,31,26,.12);font-family:var(--brm-body);color:var(--brm-ink);-webkit-font-smoothing:antialiased}
.brm *,.brm *:before,.brm *:after{box-sizing:border-box}
:where(.brm) button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;text-align:left}
:where(.brm) img{display:block;max-width:100%}
.brm-wrap{width:min(1440px,100% - 2*max(4vw,20px));margin-inline:auto}
.brm-btn{display:inline-flex;align-items:center;gap:10px;height:50px;padding:0 24px;border-radius:999px;font-weight:600;font-size:15px;text-decoration:none;white-space:nowrap;transition:transform .3s cubic-bezier(.2,.7,.15,1),box-shadow .3s,background .3s,color .3s}
.brm-btn--sm{height:40px;padding:0 18px;font-size:13.5px}
.brm-btn--accent{background:var(--brm-accent);color:var(--brm-deep)}
.brm-btn--accent:hover{transform:translateY(-1px);box-shadow:0 14px 34px -14px var(--brm-accent)}
.brm-btn--ghost{color:#FAF8F3;box-shadow:inset 0 0 0 1px rgba(250,248,243,.32)}
.brm-btn--ghost:hover{box-shadow:inset 0 0 0 1px rgba(250,248,243,.8)}
.brm-btn--deep{background:var(--brm-deep);color:#FAF8F3}
.brm-btn--deep:hover{transform:translateY(-1px)}
.brm-mast{position:relative;color:#FAF8F3;background:radial-gradient(1100px 620px at 85% -10%,color-mix(in srgb,var(--brm-deep) 70%,transparent),transparent 70%),linear-gradient(180deg,var(--brm-night),var(--brm-night2));overflow:hidden}
.brm-mast:after{content:"";position:absolute;inset:0;background-image:linear-gradient(rgba(255,255,255,.035) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.035) 1px,transparent 1px);background-size:72px 72px;mask-image:linear-gradient(180deg,#000,transparent 85%);pointer-events:none}
.brm-bar{position:relative;z-index:1;display:flex;align-items:center;justify-content:space-between;gap:20px;padding:22px 0;border-bottom:1px solid var(--brm-line)}
.brm-brand{display:flex;align-items:center;gap:16px}
.brm-brand img{height:24px;width:auto}
.brm-brandline{font-size:12px;font-weight:600;letter-spacing:.18em;text-transform:uppercase;color:rgba(250,248,243,.7);padding-left:16px;border-left:1px solid var(--brm-line)}
.brm-hero{position:relative;z-index:1;display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);gap:clamp(36px,5vw,96px);align-items:center;padding:clamp(56px,7vw,112px) 0 clamp(56px,6vw,96px)}
.brm-eyebrow{margin:0;font-size:12px;font-weight:600;letter-spacing:.2em;text-transform:uppercase;color:var(--brm-accent);display:flex;align-items:center;gap:12px}
.brm-eyebrow:before{content:"";width:28px;height:1px;background:currentColor}
.brm-h1{margin:22px 0 0;font-family:var(--brm-display);font-weight:400;font-size:clamp(44px,5.6vw,96px);line-height:.94;letter-spacing:-.05em;text-wrap:balance}
.brm-h1 span{display:block}
.brm-h1 .brm-hl{color:var(--brm-accent)}
.brm-intro{margin:26px 0 0;max-width:48ch;font-size:clamp(16px,1.25vw,19px);line-height:1.6;color:rgba(250,248,243,.8)}
.brm-ledger{list-style:none;margin:36px 0 0;padding:20px 0 0;border-top:1px solid var(--brm-line);display:flex;flex-wrap:wrap;gap:12px 32px;font-size:13.5px;color:rgba(250,248,243,.66)}
.brm-ledger b{display:block;font-family:var(--brm-display);font-weight:400;font-size:30px;letter-spacing:-.04em;color:#FAF8F3;line-height:1;margin-bottom:6px}
.brm-feature{display:block;width:100%;border-radius:22px;overflow:hidden;background:rgba(255,255,255,.04);box-shadow:inset 0 0 0 1px var(--brm-line),0 50px 100px -50px rgba(0,0,0,.9);transition:transform .5s cubic-bezier(.2,.7,.15,1),box-shadow .5s}
.brm-feature:hover{transform:translateY(-4px);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--brm-accent) 40%,transparent),0 60px 110px -50px rgba(0,0,0,.95)}
.brm-feature-media{position:relative}
.brm-feature-img{display:block;width:100%;aspect-ratio:16/8.4;object-fit:cover}
.brm-feature-img--empty{display:grid;place-items:center;border-bottom:1px dashed var(--brm-line);color:rgba(250,248,243,.5);font-size:12px;font-weight:600;letter-spacing:.14em;text-transform:uppercase}
.brm-feature-body{display:flex;flex-direction:column;gap:12px;padding:26px 28px 30px}
.brm-feature-title{font-family:var(--brm-display);font-size:clamp(24px,2.1vw,34px);line-height:1.08;letter-spacing:-.03em;color:#FAF8F3;text-wrap:balance}
.brm-feature-sum{font-size:15px;line-height:1.55;color:rgba(250,248,243,.72);max-width:56ch}
.brm-feature .brm-btn{align-self:flex-start;margin-top:8px}
.brm-kicker{display:flex;gap:8px;align-items:center}
.brm-chip{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 10px;border-radius:999px;background:rgba(250,248,243,.94);color:var(--brm-deep);font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;backdrop-filter:blur(8px)}
.brm-chip em{font-style:normal;font-weight:500;letter-spacing:.02em;text-transform:none;opacity:.7;padding-left:6px;border-left:1px solid currentColor}
.brm-chip--dark{background:rgba(250,248,243,.1);color:#FAF8F3;box-shadow:inset 0 0 0 1px var(--brm-line)}
.brm-free{display:inline-flex;align-items:center;height:24px;padding:0 10px;border-radius:999px;background:var(--brm-accent);color:var(--brm-deep);font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase}
.brm-lock{display:grid;place-items:center;width:30px;height:30px;border-radius:50%;background:rgba(4,12,9,.62);color:#FAF8F3;backdrop-filter:blur(8px)}
.brm-sticky{position:sticky;top:0;z-index:20;background:color-mix(in srgb,var(--brm-paper) 88%,transparent);backdrop-filter:saturate(1.4) blur(14px);border-bottom:1px solid var(--brm-lineD)}
.brm-toolbar{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:70px}
.brm-tabs{display:flex;gap:4px;overflow-x:auto;scrollbar-width:none;padding:12px 0}
.brm-tabs::-webkit-scrollbar{display:none}
.brm-tab{height:40px;padding:0 16px;border-radius:999px;font-size:14px;font-weight:600;white-space:nowrap;color:var(--brm-ink);transition:background .25s,color .25s}
.brm-tab span{font-weight:500;opacity:.55;margin-left:6px;font-variant-numeric:tabular-nums}
.brm-tab:hover{background:var(--brm-stone)}
.brm-tab[aria-selected="true"]{background:var(--brm-deep);color:#FAF8F3}
.brm-tab[aria-selected="true"] span{opacity:.85;color:var(--brm-accent)}
.brm-tools{display:flex;align-items:center;gap:10px;flex:none}
.brm-search{display:flex;align-items:center;gap:8px;height:40px;padding:0 14px;border-radius:999px;background:#fff;box-shadow:inset 0 0 0 1px var(--brm-lineD);color:color-mix(in srgb,var(--brm-ink) 60%,transparent)}
.brm-search input{border:0;outline:0;background:none;font:inherit;font-size:14px;width:150px;color:var(--brm-ink)}
.brm-access{display:inline-flex;align-items:center;gap:8px;height:40px;padding:0 16px;border-radius:999px;font-size:13px;font-weight:600;background:var(--brm-deep);color:#FAF8F3}
.brm-access--on{background:color-mix(in srgb,var(--brm-accent) 40%,#fff);color:var(--brm-deep)}
.brm-lib{background:var(--brm-paper);padding:clamp(40px,4vw,72px) 0 clamp(80px,8vw,140px)}
.brm-coll{padding-top:clamp(40px,4vw,72px)}
.brm-coll-head{display:grid;grid-template-columns:auto minmax(0,1fr) minmax(0,.9fr);gap:12px 28px;align-items:end;padding-bottom:22px;margin-bottom:28px;border-bottom:1px solid var(--brm-lineD)}
.brm-num{font-family:var(--brm-display);font-size:clamp(40px,4vw,64px);line-height:.85;letter-spacing:-.05em;color:color-mix(in srgb,var(--brm-deep) 22%,transparent)}
.brm-coll-label{margin:0;font-size:11.5px;font-weight:700;letter-spacing:.18em;text-transform:uppercase;color:var(--brm-deep)}
.brm-h2{margin:8px 0 0;font-family:var(--brm-display);font-weight:400;font-size:clamp(28px,2.8vw,46px);line-height:1;letter-spacing:-.035em;color:var(--brm-ink)}
.brm-coll-desc{margin:0;justify-self:end;max-width:44ch;font-size:15px;line-height:1.55;color:color-mix(in srgb,var(--brm-ink) 70%,transparent)}
.brm-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:clamp(16px,1.6vw,26px)}
.brm-card{display:flex;flex-direction:column;border-radius:18px;background:#fff;box-shadow:0 0 0 1px var(--brm-lineD);overflow:hidden;transition:transform .45s cubic-bezier(.2,.7,.15,1),box-shadow .45s}
.brm-card:hover{transform:translateY(-4px);box-shadow:0 0 0 1px color-mix(in srgb,var(--brm-deep) 30%,transparent),0 30px 60px -34px color-mix(in srgb,var(--brm-deep) 60%,transparent)}
.brm-card--lead{grid-column:span 2;flex-direction:row}
.brm-card--lead .brm-card-media{flex:1.25}
.brm-card--lead .brm-card-media .brm-thumb{height:100%;aspect-ratio:auto;min-height:320px}
.brm-card--lead .brm-card-body{flex:1;padding:30px 30px 28px}
.brm-card--lead .brm-card-title{font-size:clamp(24px,2vw,32px)}
.brm-card--full{grid-column:1/-1}
.brm-card--full .brm-card-media{flex:1.6}
.brm-card-media{position:relative}
.brm-card-chips{position:absolute;left:14px;top:14px;z-index:2}
.brm-card-flag{position:absolute;right:14px;top:14px;z-index:2}
.brm-card-body{display:flex;flex-direction:column;gap:8px;padding:20px 22px 22px;flex:1}
.brm-org{font-size:12.5px;font-weight:700;color:var(--brm-deep);letter-spacing:.01em;margin:0}
.brm-card-title{font-family:var(--brm-display);font-size:clamp(19px,1.45vw,23px);line-height:1.15;letter-spacing:-.022em;color:var(--brm-ink);text-wrap:balance}
.brm-card-sum{font-size:14.5px;line-height:1.5;color:color-mix(in srgb,var(--brm-ink) 72%,transparent);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.brm-card-foot{margin-top:auto;padding-top:14px;display:flex;justify-content:space-between;align-items:center;gap:12px;border-top:1px solid var(--brm-lineD)}
.brm-stat{display:flex;align-items:baseline;gap:8px;font-size:13px;line-height:1.3;color:color-mix(in srgb,var(--brm-ink) 70%,transparent);max-width:30ch}
.brm-stat b{flex:none;font-family:var(--brm-display);font-weight:400;font-size:22px;letter-spacing:-.03em;color:var(--brm-deep)}
.brm-go{display:inline-flex;align-items:center;gap:6px;font-size:14px;font-weight:700;color:var(--brm-deep)}
.brm-card:hover .brm-go svg{transform:translate(2px,-2px)}
.brm-go svg{transition:transform .3s}
.brm-thumb{position:relative;aspect-ratio:16/9;overflow:hidden;background:var(--brm-deep)}
.brm-thumb img{width:100%;height:100%;object-fit:cover;transition:transform 1.2s cubic-bezier(.2,.7,.15,1)}
.brm-card:hover .brm-thumb img,.brm-feature:hover .brm-thumb img{transform:scale(1.04)}
.brm-thumb--art{background:radial-gradient(520px 300px at 85% 0%,color-mix(in srgb,var(--brm-accent) 22%,transparent),transparent 60%),linear-gradient(160deg,var(--brm-deep),var(--brm-night))}
.brm-thumb--guide.brm-thumb--art,.brm-thumb--report.brm-thumb--art{background:linear-gradient(160deg,var(--brm-stone),#fff);color:var(--brm-deep)}
.brm-art{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:flex-end;padding:22px 84px 22px 22px;color:var(--brm-accent)}
.brm-art-icon{position:absolute;right:-12px;top:50%;transform:translateY(-50%);opacity:.14}
.brm-thumb--guide .brm-art,.brm-thumb--report .brm-art{color:var(--brm-deep)}
.brm-art-stat b{display:block;font-family:var(--brm-display);font-weight:400;font-size:clamp(34px,3vw,52px);letter-spacing:-.05em;line-height:.9;color:#FAF8F3}
.brm-art-stat span{display:block;font-size:13px;margin-top:6px;color:rgba(250,248,243,.75)}
.brm-art-word{font-family:var(--brm-display);font-size:clamp(22px,1.9vw,30px);letter-spacing:-.03em;line-height:1.05;color:#FAF8F3;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;text-wrap:balance}
.brm-thumb--guide .brm-art-word,.brm-thumb--report .brm-art-word{color:var(--brm-deep)}
.brm-play{position:absolute;right:16px;bottom:16px;z-index:2;display:grid;place-items:center;width:48px;height:48px;border-radius:50%;background:var(--brm-accent);color:var(--brm-deep);box-shadow:0 10px 30px -8px rgba(0,0,0,.5);transition:transform .3s}
.brm-card:hover .brm-play,.brm-feature:hover .brm-play{transform:scale(1.08)}
.brm-empty{padding:60px 0;font-size:16px;color:color-mix(in srgb,var(--brm-ink) 60%,transparent)}
.brm-close{background:var(--brm-accent);color:var(--brm-deep);padding:clamp(70px,7vw,120px) 0}
.brm-close-in{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:40px;align-items:end}
.brm-close-h{margin:0;font-family:var(--brm-display);font-weight:400;font-size:clamp(40px,5vw,84px);line-height:.95;letter-spacing:-.05em;text-wrap:balance}
.brm-close p{margin:0 0 24px;font-size:18px;line-height:1.55;max-width:44ch}
.brm-viewer{position:fixed;inset:0;z-index:2147483000;display:flex;flex-direction:column;background:var(--brm-night);color:#FAF8F3;animation:brmIn .35s cubic-bezier(.2,.7,.15,1)}
@keyframes brmIn{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
.brm-v-top{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:14px max(3vw,18px);border-bottom:1px solid var(--brm-line);background:var(--brm-night2)}
.brm-v-title{display:flex;align-items:center;gap:14px;min-width:0}
.brm-v-title>span:last-child{font-weight:600;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.brm-v-actions{display:flex;align-items:center;gap:10px;flex:none}
.brm-v-close{display:grid;place-items:center;width:42px;height:42px;border-radius:50%;box-shadow:inset 0 0 0 1px var(--brm-line);color:#FAF8F3}
.brm-v-close:hover{background:rgba(255,255,255,.08)}
.brm-v-scroll{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch}
.brm-v-stage{width:min(1180px,100% - 2*max(3vw,18px));margin:0 auto;padding:clamp(20px,3vw,40px) 0}
.brm-v-player{aspect-ratio:16/9;border-radius:16px;overflow:hidden;background:#000;box-shadow:0 40px 90px -40px rgba(0,0,0,.9)}
.brm-v-player iframe,.brm-v-player video{width:100%;height:100%;border:0;display:block}
.brm-v-audio{display:grid;grid-template-columns:220px minmax(0,1fr);gap:32px;align-items:center;padding:32px;border-radius:20px;background:linear-gradient(140deg,var(--brm-deep),var(--brm-night2));box-shadow:inset 0 0 0 1px var(--brm-line)}
.brm-v-audio-art{aspect-ratio:1;border-radius:14px;overflow:hidden;display:grid;place-items:center;background:rgba(255,255,255,.06);color:var(--brm-accent)}
.brm-v-audio-art img{width:100%;height:100%;object-fit:cover}
.brm-v-audio-title{margin:14px 0 4px;font-family:var(--brm-display);font-size:clamp(24px,2.2vw,34px);letter-spacing:-.03em;line-height:1.08}
.brm-v-audio audio{width:100%;margin-top:18px}
.brm-v-by{margin:6px 0 0;font-size:14px;color:rgba(250,248,243,.66)}
.brm-v-doc{height:100%;min-height:calc(100vh - 140px);padding:0 max(3vw,18px) 20px}
.brm-v-doc iframe{width:100%;height:calc(100vh - 160px);border:0;border-radius:12px;background:#fff;margin-top:20px}
.brm-v-read{width:min(820px,100% - 2*max(4vw,20px));margin:0 auto;padding:clamp(32px,5vw,72px) 0 24px}
.brm-v-cover{width:100%;aspect-ratio:16/8;object-fit:cover;border-radius:16px;margin-bottom:36px}
.brm-art-wrap .brm-org{color:var(--brm-accent)}
.brm-a-title{margin:10px 0 0;font-family:var(--brm-display);font-weight:400;font-size:clamp(34px,4vw,60px);line-height:1;letter-spacing:-.045em;text-wrap:balance}
.brm-a-title--sm{font-size:clamp(24px,2.4vw,36px);margin-top:28px}
.brm-a-dek{margin:18px 0 0;font-size:clamp(17px,1.4vw,21px);line-height:1.55;color:rgba(250,248,243,.8);max-width:62ch}
.brm-a-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));margin:36px 0 8px;border-top:1px solid var(--brm-line);border-bottom:1px solid var(--brm-line)}
.brm-a-stats div{padding:22px 20px 22px 0}
.brm-a-stats div+div{padding-left:20px;border-left:1px solid var(--brm-line)}
.brm-a-stats b{display:block;font-family:var(--brm-display);font-weight:400;font-size:clamp(34px,3.2vw,52px);letter-spacing:-.05em;line-height:.9;color:var(--brm-accent)}
.brm-a-stats span{display:block;margin-top:8px;font-size:13.5px;line-height:1.4;color:rgba(250,248,243,.72)}
.brm-a-sec{margin-top:36px}
.brm-a-sec h4{margin:0 0 12px;font-size:12px;font-weight:700;letter-spacing:.18em;text-transform:uppercase;color:var(--brm-accent)}
.brm-a-sec p{margin:0 0 16px;font-size:17px;line-height:1.75;color:rgba(250,248,243,.86)}
.brm-a-sec ul{margin:0 0 16px;padding-left:20px;font-size:17px;line-height:1.7;color:rgba(250,248,243,.86)}
.brm-a-sec li+li{margin-top:8px}
.brm-a-quote{margin:32px 0;padding:28px 30px;border-radius:16px;background:rgba(255,255,255,.05);box-shadow:inset 3px 0 0 var(--brm-accent)}
.brm-a-quote blockquote{margin:0;font-family:var(--brm-display);font-size:clamp(22px,2vw,30px);line-height:1.25;letter-spacing:-.02em}
.brm-a-quote figcaption{margin-top:16px;font-size:14px;color:rgba(250,248,243,.7)}
.brm-a-quote figcaption b{display:block;color:#FAF8F3;font-weight:600}
.brm-art-wrap--compact{margin-top:8px}
.brm-v-cta{margin-top:36px}
.brm-v-talk{margin-top:48px;padding:28px 30px;border-radius:16px;background:linear-gradient(140deg,var(--brm-deep),var(--brm-night2));display:flex;align-items:center;justify-content:space-between;gap:20px;flex-wrap:wrap}
.brm-v-talk p{margin:0;font-size:17px;max-width:40ch}
.brm-v-related{width:min(1180px,100% - 2*max(3vw,18px));margin:24px auto 0;padding:32px 0 48px;border-top:1px solid var(--brm-line)}
.brm-v-related .brm-coll-label{color:var(--brm-accent)}
.brm-v-rel-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;margin-top:18px}
.brm-v-rel{position:relative;display:flex;flex-direction:column;border-radius:14px;overflow:hidden;background:rgba(255,255,255,.04);box-shadow:inset 0 0 0 1px var(--brm-line);transition:background .3s}
.brm-v-rel:hover{background:rgba(255,255,255,.08)}
.brm-v-rel .brm-play{width:38px;height:38px}
.brm-v-rel-body{display:flex;flex-direction:column;gap:10px;padding:14px 16px 18px;font-size:15px;font-weight:600;line-height:1.35}
.brm-v-rel-body .brm-chip{align-self:flex-start}
.brm-v-rel-lock{position:absolute;right:12px;top:12px;color:#FAF8F3}
.brm-v-nav{display:flex;justify-content:space-between;padding:10px max(3vw,18px);border-top:1px solid var(--brm-line);background:var(--brm-night2)}
.brm-v-nav button{display:inline-flex;align-items:center;gap:6px;height:38px;padding:0 14px;border-radius:999px;font-size:14px;font-weight:600;color:#FAF8F3}
.brm-v-nav button:hover:not(:disabled){background:rgba(255,255,255,.08)}
.brm-v-nav button:disabled{opacity:.3;cursor:default}
@media (max-width:1100px){.brm-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.brm-card--lead{grid-column:1/-1}.brm-coll-head{grid-template-columns:auto minmax(0,1fr)}.brm-coll-desc{grid-column:1/-1;justify-self:start}}
@media (max-width:900px){.brm-hero,.brm-close-in{grid-template-columns:minmax(0,1fr)}.brm-v-rel-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.brm-v-audio{grid-template-columns:minmax(0,1fr)}.brm-v-audio-art{max-width:220px}}
@media (max-width:700px){.brm-grid{grid-template-columns:minmax(0,1fr)}.brm-card--lead,.brm-card--full{grid-column:auto;flex-direction:column}.brm-card--lead .brm-card-media .brm-thumb{min-height:0;aspect-ratio:16/9}.brm-toolbar{flex-wrap:wrap;padding-bottom:10px}.brm-tools{width:100%}.brm-search{flex:1}.brm-search input{width:100%}.brm-brandline{display:none}.brm-v-rel-grid{grid-template-columns:minmax(0,1fr)}.brm-v-title>span:last-child{display:none}}
@media (prefers-reduced-motion:reduce){.brm *{transition:none!important;animation:none!important}}

/* ---- executive refinement ---- */
.brm-wrap{width:min(1240px,100% - 2*max(4vw,20px))}
.brm-btn{border-radius:4px;height:48px;font-size:14.5px;letter-spacing:.01em}
.brm-btn--sm{height:40px}
.brm-hero{grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr);align-items:end;padding:clamp(64px,8vw,128px) 0 clamp(56px,6vw,96px)}
.brm-h1{font-size:clamp(44px,5.2vw,84px);line-height:.96}
.brm-intro{color:rgba(250,248,243,.72)}
.brm-ledger{gap:0;margin-top:44px;padding-top:0;border-top:1px solid var(--brm-line);display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr))}
.brm-ledger li{padding:18px 18px 0 0;font-size:12px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:rgba(250,248,243,.6)}
.brm-ledger li+li{padding-left:18px;border-left:1px solid var(--brm-line)}
.brm-ledger b{font-size:34px;margin-bottom:10px;letter-spacing:-.04em;text-transform:none}
.brm-feature{border-radius:6px;background:linear-gradient(160deg,color-mix(in srgb,var(--brm-deep) 70%,transparent),rgba(255,255,255,.02));box-shadow:inset 0 0 0 1px var(--brm-line)}
.brm-feature:hover{transform:none;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--brm-accent) 55%,transparent)}
.brm-feature-body{gap:14px;padding:34px 34px 36px}
.brm-feature-top{display:flex;justify-content:space-between;gap:12px;padding-bottom:16px;border-bottom:1px solid var(--brm-line);font-size:11.5px;font-weight:700;letter-spacing:.18em;text-transform:uppercase}
.brm-feature-label{color:var(--brm-accent)}
.brm-feature-meta{color:rgba(250,248,243,.55);letter-spacing:.1em}
.brm-feature-stat{display:block;margin-top:10px}
.brm-feature-stat b{display:block;font-family:var(--brm-display);font-weight:400;font-size:clamp(52px,5vw,84px);line-height:.9;letter-spacing:-.05em;color:#FAF8F3}
.brm-feature-stat span{display:block;margin-top:10px;font-size:13.5px;color:rgba(250,248,243,.62)}
.brm-feature-title{font-size:clamp(21px,1.7vw,27px);margin-top:12px}
.brm-feature-sum{font-size:14.5px;color:rgba(250,248,243,.66)}
.brm-feature .brm-btn{margin-top:14px}
.brm-sticky{background:color-mix(in srgb,var(--brm-paper) 94%,transparent)}
.brm-toolbar{min-height:64px}
.brm-tab{height:64px;padding:0 4px;margin-right:24px;border-radius:0;font-size:14px;color:color-mix(in srgb,var(--brm-ink) 70%,transparent);box-shadow:inset 0 -2px 0 transparent}
.brm-tabs{padding:0;gap:0}
.brm-tab:hover{background:none;color:var(--brm-ink)}
.brm-tab[aria-selected="true"]{background:none;color:var(--brm-ink);box-shadow:inset 0 -2px 0 var(--brm-deep)}
.brm-tab[aria-selected="true"] span{color:var(--brm-deep);opacity:.6}
.brm-search,.brm-access{border-radius:4px}
.brm-lib{padding-top:clamp(24px,3vw,48px)}
.brm-coll{padding-top:clamp(56px,5vw,88px)}
.brm-coll-head{grid-template-columns:minmax(0,1fr) minmax(0,.75fr);padding-bottom:20px;margin-bottom:0;border-bottom:1.5px solid var(--brm-ink)}
.brm-num{font-size:inherit;font-family:var(--brm-body);font-weight:700;letter-spacing:.12em;color:var(--brm-deep);line-height:1;padding-right:12px;margin-right:12px;border-right:1px solid var(--brm-lineD)}
.brm-coll-label{display:flex;align-items:center;color:color-mix(in srgb,var(--brm-ink) 60%,transparent)}
.brm-h2{margin:12px 0 0;font-size:clamp(26px,2.4vw,38px)}
.brm-coll-desc{font-size:14.5px}
.brm-grid{margin-top:28px;gap:clamp(20px,2vw,32px)}
.brm-grid--1{grid-template-columns:minmax(0,1fr)}
.brm-grid--2{grid-template-columns:repeat(2,minmax(0,1fr))}
.brm-grid--3{grid-template-columns:repeat(3,minmax(0,1fr))}
.brm-card{border-radius:4px;box-shadow:none;background:none}
.brm-card:hover{transform:none;box-shadow:none}
.brm-card-media{border-radius:4px;overflow:hidden}
.brm-thumb{aspect-ratio:16/10}
.brm-card-body{padding:18px 0 0;gap:8px}
.brm-card-title{font-size:clamp(20px,1.6vw,25px)}
.brm-card-foot{border-top:1px solid var(--brm-lineD);margin-top:auto;padding-top:14px}
.brm-card--wide{flex-direction:row;gap:48px;align-items:center}
.brm-card--wide .brm-thumb{aspect-ratio:16/9}
.brm-card--wide .brm-card-title{font-size:clamp(26px,2.2vw,36px)}
.brm-card--wide .brm-card-sum{font-size:16px;-webkit-line-clamp:4}
.brm-card--wide .brm-card-foot{margin-top:22px}
.brm-card--wide .brm-card-media{flex:1.2}
.brm-card--wide .brm-card-body{flex:1;padding:8px 0 0}
.brm-chip{border-radius:3px;height:24px;font-size:10.5px}
.brm-free{border-radius:3px}
.brm-thumb--art,.brm-thumb--guide.brm-thumb--art,.brm-thumb--report.brm-thumb--art{background:linear-gradient(160deg,var(--brm-deep),var(--brm-night));color:var(--brm-accent)}
.brm-art{padding:22px}
.brm-art-word,.brm-thumb--guide .brm-art-word,.brm-thumb--report .brm-art-word{font-size:clamp(18px,1.5vw,22px);color:rgba(250,248,243,.9)}
.brm-list{list-style:none;margin:0;padding:0}
.brm-row{display:grid;grid-template-columns:44px 72px minmax(0,1fr) minmax(0,190px) 128px;gap:24px;align-items:center;width:100%;padding:24px 0;border-bottom:1px solid var(--brm-lineD);transition:background .25s}
.brm-row:hover{background:color-mix(in srgb,var(--brm-stone) 70%,transparent)}
.brm-row-n{font-size:12.5px;font-weight:700;letter-spacing:.1em;color:color-mix(in srgb,var(--brm-ink) 45%,transparent);font-variant-numeric:tabular-nums}
.brm-row-media{display:grid;place-items:center;width:72px;height:72px;border-radius:4px;overflow:hidden;background:var(--brm-deep);color:var(--brm-accent)}
.brm-row-media img{width:100%;height:100%;object-fit:cover}
.brm-row-main{display:flex;flex-direction:column;gap:6px;min-width:0}
.brm-row-kicker{display:flex;flex-wrap:wrap;gap:0;font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--brm-deep)}
.brm-row-kicker span+span:before{content:"·";margin:0 8px;opacity:.5}
.brm-row-kicker span:not(:first-child){font-weight:600;color:color-mix(in srgb,var(--brm-ink) 60%,transparent);letter-spacing:.08em}
.brm-row-title{font-family:var(--brm-display);font-size:clamp(19px,1.5vw,23px);line-height:1.18;letter-spacing:-.022em;color:var(--brm-ink);text-wrap:balance}
.brm-row-sum{font-size:14px;line-height:1.5;color:color-mix(in srgb,var(--brm-ink) 66%,transparent);max-width:70ch;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.brm-row-stat b{display:block;font-family:var(--brm-display);font-weight:400;font-size:26px;letter-spacing:-.03em;line-height:1;color:var(--brm-deep)}
.brm-row-stat span{display:block;margin-top:6px;font-size:12.5px;line-height:1.35;color:color-mix(in srgb,var(--brm-ink) 62%,transparent)}
.brm-row-go{display:inline-flex;align-items:center;justify-content:flex-end;gap:8px;font-size:14px;font-weight:700;color:var(--brm-deep)}
.brm-row-go svg:last-child{transition:transform .3s}
.brm-row:hover .brm-row-go svg:last-child{transform:translate(2px,-2px)}
.brm-close{background:var(--brm-night);color:#FAF8F3;border-top:3px solid var(--brm-accent)}
.brm-close-h{font-size:clamp(36px,4vw,64px)}
.brm-close p{color:rgba(250,248,243,.72)}
.brm-close .brm-btn--deep{background:var(--brm-accent);color:var(--brm-deep)}
@media (max-width:1100px){.brm-grid--3{grid-template-columns:repeat(2,minmax(0,1fr))}.brm-row{grid-template-columns:36px 64px minmax(0,1fr) 110px}.brm-row-side{display:none}.brm-coll-head{grid-template-columns:minmax(0,1fr)}}
@media (max-width:900px){.brm-hero{grid-template-columns:minmax(0,1fr);align-items:start}.brm-ledger{grid-template-columns:repeat(2,minmax(0,1fr))}.brm-ledger li,.brm-ledger li+li{padding:16px 12px 16px 0;border-left:0;border-bottom:1px solid var(--brm-line)}.brm-feature-body{padding:26px 22px 28px}}
@media (max-width:700px){.brm-grid--2,.brm-grid--3{grid-template-columns:minmax(0,1fr)}.brm-card--wide{flex-direction:column;gap:0}.brm-row{grid-template-columns:56px minmax(0,1fr);gap:14px}.brm-row-n{display:none}.brm-row-media{width:56px;height:56px}.brm-row-go{grid-column:2;justify-content:flex-start}.brm-tab{margin-right:18px}}
`;
