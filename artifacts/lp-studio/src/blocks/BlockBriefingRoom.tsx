import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, BookOpen, CalendarDays, ChevronLeft, ChevronRight, Download, FileText, Headphones, Lock, Play, Search, Unlock, X } from "lucide-react";
import type { BrandConfig } from "@/lib/brand-config";
import type { BriefingFormat, BriefingItem, BriefingRoomBlockProps } from "@/lib/block-types";
import { usePageContext } from "@/lib/page-context";
import { useStaticRender } from "@/lib/reveal-fallback";
import { getAutoplayEmbedUrl, isNativeVideoUrl } from "@/lib/video-utils";
import { HUB_BODY, HUB_DISPLAY, resolveHubPalette } from "@/lib/hub-theme";
import { CtaButton } from "@/components/CtaButton";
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

const BRIEFING_FORMAT_PLURAL: Record<BriefingFormat, string> = { video: "Videos", podcast: "Episodes", report: "Reports", article: "Stories", guide: "Guides", event: "Events" };

/** Column spans for an editorial grid of n cards in 3 columns: no gaps, a lead card where the count allows. */
function gridSpans(n: number): number[] {
  if (n === 1) return [3];
  const spans = Array.from({ length: n }, () => 1);
  if (n % 3 === 2) spans[0] = 2;
  if (n % 3 === 1) {
    spans[0] = 2;
    spans[n - 1] = 2;
  }
  return spans;
}

const FORMAT_ICON: Record<BriefingFormat, typeof Play> = {
  video: Play,
  podcast: Headphones,
  report: FileText,
  article: BookOpen,
  guide: FileText,
  event: CalendarDays,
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
  const featured = featuredItem(props);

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
  const formatsPresent = Array.from(new Set(items.map((i) => i.format)));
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
            {props.brandLine ? <span className="brm-brandline">{props.brandLine}</span> : null}
          </div>
          {cta(props.navCtaLabel || "Book a briefing", "brm-btn brm-btn--ghost brm-btn--sm")}
        </div>
        <div className="brm-wrap brm-hero">
          <div className="brm-hero-copy">
            {props.eyebrow ? <p className="brm-eyebrow">{props.eyebrow}</p> : null}
            <h1 className="brm-h1">
              {headline.map((l, i) => (
                <span key={i} className={i === headline.length - 1 && headline.length > 1 ? "brm-hl" : undefined}>
                  {l}
                </span>
              ))}
            </h1>
            {props.intro ? <p className="brm-intro">{props.intro}</p> : null}
            <ul className="brm-ledger" aria-label="What's inside">
              {formatsPresent.map((f) => (
                <li key={f}>
                  <b>{items.filter((i) => i.format === f).length}</b>
                  {items.filter((i) => i.format === f).length === 1 ? BRIEFING_FORMAT_LABEL[f] : BRIEFING_FORMAT_PLURAL[f]}
                </li>
              ))}
            </ul>
          </div>
          {featured ? (
            <button type="button" className="brm-feature" onClick={() => open(featured)} aria-label={`${briefingVerb(featured)}: ${featured.title}`}>
              <div className="brm-feature-media">
                <Thumb item={featured} large />
              </div>
              <div className="brm-feature-body">
                <span className="brm-kicker">
                  <FormatChip item={featured} dark /> {featured.free && locked ? <span className="brm-free">Free</span> : null}
                </span>
                <span className="brm-feature-title">{featured.title}</span>
                {featured.summary ? <span className="brm-feature-sum">{featured.summary}</span> : null}
                <span className="brm-btn brm-btn--accent">
                  {briefingVerb(featured)} {featured.format === "report" ? "the report" : "now"} <ArrowUpRight size={16} aria-hidden />
                </span>
              </div>
            </button>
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
                <span className="brm-num">{String(collections.findIndex((c) => c.id === g.collection.id) + 1).padStart(2, "0")}</span>
                <div>
                  <p className="brm-coll-label">{g.collection.label}</p>
                  <h2 id={`brm-c-${g.collection.id}`} className="brm-h2">
                    {g.collection.title || g.collection.label}
                  </h2>
                </div>
                {g.collection.description ? <p className="brm-coll-desc">{g.collection.description}</p> : null}
              </div>
              <div className="brm-grid">
                {(() => {
                  const spans = gridSpans(g.items.length);
                  return g.items.map((it, i) => (
                    <Card key={it.key || `${gi}-${i}`} item={it} span={spans[i]} locked={locked && !it.free} free={locked && !!it.free} onOpen={() => open(it)} />
                  ));
                })()}
              </div>
            </section>
          ))}
        </div>
      </div>

      {/* Closing */}
      {props.closingHeadline ? (
        <div className="brm-close">
          <div className="brm-wrap brm-close-in">
            <h2 className="brm-close-h">{props.closingHeadline}</h2>
            <div>
              {props.closingBody ? <p>{props.closingBody}</p> : null}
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

function Thumb({ item, large }: { item: BriefingItem; large?: boolean }) {
  const Icon = FORMAT_ICON[item.format];
  const playable = item.format === "video" || item.format === "podcast";
  return (
    <div className={`brm-thumb brm-thumb--${item.format}${item.thumbnailUrl ? "" : " brm-thumb--art"}`}>
      {item.thumbnailUrl ? (
        <img src={item.thumbnailUrl} alt="" loading="lazy" />
      ) : (
        <div className="brm-art" aria-hidden>
          <Icon className="brm-art-icon" size={large ? 120 : 88} strokeWidth={1} />
          {item.stat ? (
            <span className="brm-art-stat">
              <b>{item.stat.value}</b>
              <span>{item.stat.label}</span>
            </span>
          ) : (
            <span className="brm-art-word">{item.format === "guide" || item.format === "report" ? item.title : item.org || BRIEFING_FORMAT_LABEL[item.format]}</span>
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

function Card({ item, span, locked, free, onOpen }: { item: BriefingItem; span: number; locked: boolean; free: boolean; onOpen: () => void }) {
  const lead = span > 1;
  return (
    <button type="button" className={`brm-card${lead ? " brm-card--lead" : ""}${span === 3 ? " brm-card--full" : ""}`} onClick={onOpen} data-briefing-item={item.key}>
      <div className="brm-card-media">
        <Thumb item={item} large={lead} />
        <span className="brm-card-chips">
          <FormatChip item={item} />
        </span>
        {free ? <span className="brm-free brm-card-flag">Free</span> : locked ? <span className="brm-lock brm-card-flag" aria-label="Unlock to open"><Lock size={13} /></span> : null}
      </div>
      <div className="brm-card-body">
        {item.org ? <span className="brm-org">{item.org}</span> : null}
        <span className="brm-card-title">{item.title}</span>
        {item.summary ? <span className="brm-card-sum">{item.summary}</span> : null}
        <span className="brm-card-foot">
          {item.stat && item.thumbnailUrl ? (
            <span className="brm-stat">
              <b>{item.stat.value}</b> {item.stat.label}
            </span>
          ) : (
            <span />
          )}
          <span className="brm-go">
            {briefingVerb(item)} <ArrowUpRight size={15} aria-hidden />
          </span>
        </span>
      </div>
    </button>
  );
}

function Viewer({
  item,
  items,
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
  const related = items.filter((i) => i !== item && i.collection === item.collection).slice(0, 3);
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
            <p className="brm-coll-label">More in this collection</p>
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

const BRM_CSS = `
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
.brm-feature-media .brm-thumb{aspect-ratio:16/8.4;border-radius:0}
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
`;
