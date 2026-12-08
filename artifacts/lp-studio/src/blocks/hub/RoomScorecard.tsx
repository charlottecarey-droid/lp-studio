/**
 * The Scorecard module of a partner room: where the rollout stands, location
 * by location.
 *
 *   tiles     one number per stage, evenly spaced; click one to see only
 *             those locations (click again to clear)
 *   bar       the same split as one stacked bar
 *   trend     how the counts moved, one point per day the list refreshed
 *   goals     the room's location goals with a progress bar each
 *   regions   live share per region; click a region to filter
 *   table     search, filters, sortable columns, and a column chooser
 *
 * For the page owner's own team only: a call-out when what Salesforce lists
 * does not match the roster the customer uploaded (so the account hierarchy
 * can be fixed). A customer never sees it.
 *
 * Styles live in the room block's CSS string (`.prw-sc-*`).
 */
import { useRegionalsWord } from "./room-words";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, Check, CheckCircle2, Columns3, Download, List, Mail, Package, Map as MapIcon, Search, X } from "lucide-react";
import { RoomMap } from "./RoomMap";
import { timelineWaves, waveKey, type TimelineWaveDef } from "./RoomTimeline";
import type { RoomKitResult, RoomPractice, RoomPracticePage, RoomPracticeSort, RoomPracticeStageFilter, RoomScorecardCheck, RoomSnapshot, RoomStoreHandle } from "./room-client";

/**
 * A wide table with a scrollbar above it as well as below, kept in step: a
 * long list no longer has to be scrolled to its end to move sideways. The top
 * bar only appears when the table is wider than its frame.
 */
function TwoWayScroll({ children }: { children: React.ReactNode }) {
  const top = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const measure = () => setWidth(el.scrollWidth > el.clientWidth + 1 ? el.scrollWidth : 0);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  });
  const follow = (from: HTMLDivElement | null, to: HTMLDivElement | null) => {
    if (from && to && to.scrollLeft !== from.scrollLeft) to.scrollLeft = from.scrollLeft;
  };
  return (
    <>
      {width > 0 && (
        <div className="prw-topscroll" ref={top} onScroll={() => follow(top.current, body.current)} data-room-topscroll aria-hidden>
          <div style={{ width }} />
        </div>
      )}
      <div className="prw-scroll sync" ref={body} onScroll={() => follow(body.current, top.current)}>
        {children}
      </div>
    </>
  );
}

export const SCORECARD_STAGE_LABEL: Record<string, string> = { not_started: "Not started", scheduling: "Scheduling", training_booked: "Training booked", trained: "Trained", live: "Live" };
const STAGE_ORDER = ["not_started", "scheduling", "training_booked", "trained", "live"] as const;

type Trend = NonNullable<RoomSnapshot["practices"]["trend"]>;

/** What a tile counts, from the stage counts. "trained" includes live ones (a live location was trained). */
export function tileCount(byStage: Record<string, number>, total: number, tile: RoomPracticeStageFilter | "all"): number {
  const n = (k: string) => byStage[k] ?? 0;
  if (tile === "all") return total;
  if (tile === "trained") return n("trained") + n("live");
  if (tile === "open") return n("not_started") + n("scheduling") + n("training_booked");
  return n(tile);
}

/**
 * How a tile moved against the newest point at least `days` old (so "this
 * week" compares with a week ago, not with this morning). Null with no point
 * that old.
 */
export function trendDelta(trend: Trend, tile: RoomPracticeStageFilter | "all", days = 7, today: string = new Date().toISOString().slice(0, 10)): number | null {
  if (trend.length === 0) return null;
  const cutoff = new Date(`${today}T00:00:00Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() - days);
  const limit = cutoff.toISOString().slice(0, 10);
  const then = [...trend].reverse().find((p) => p.day <= limit);
  const now = trend[trend.length - 1];
  if (!then || then === now) return null;
  return tileCount(now.byStage, now.total, tile) - tileCount(then.byStage, then.total, tile);
}

/** "today, 9:14 PM" for the same day, otherwise "Nov 16, 9:14 PM", in the reader's own time. */
export function updatedLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return sameDay ? `today, ${time}` : `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${time}`;
}

/** Points for a small line chart: x across the days, y from 0 to the largest value. */
export function sparkPoints(values: number[], width: number, height: number, top?: number): string {
  if (values.length === 0) return "";
  const max = Math.max(1, top ?? 0, ...values);
  const step = values.length > 1 ? width / (values.length - 1) : 0;
  return values.map((v, i) => `${(i * step).toFixed(1)},${(height - (v / max) * height).toFixed(1)}`).join(" ");
}

export interface ScorecardGoal {
  key: string;
  title: string;
  value: number;
  target: number;
  targetText?: string;
}

interface ColumnDef {
  key: string;
  label: string;
  sort: RoomPracticeSort;
  /** Shown unless the viewer turns it off. */
  on: boolean;
  /** Only offered when the list has data for it. */
  has?: keyof NonNullable<RoomPracticePage["columns"]>;
  teamOnly?: boolean;
  cell: (p: RoomPractice) => React.ReactNode;
}

/**
 * A cell that may be a yes/no flag (Salesforce reports write true/false or
 * 1/0 for "scanner delivered"): a tick for yes, nothing for no, and any other
 * value (a date, a name) as written.
 */
export function flagOrText(value: string | null | undefined): { tick: boolean; text: string } {
  const v = (value ?? "").trim();
  if (/^(true|yes|y|1)$/i.test(v)) return { tick: true, text: "" };
  if (/^(false|no|n|0)$/i.test(v)) return { tick: false, text: "" };
  return { tick: false, text: v };
}
const Flag = ({ value }: { value: string | null | undefined }) => {
  const f = flagOrText(value);
  return f.tick ? <span className="prw-sc-yes" role="img" aria-label="Yes"><Check aria-hidden /></span> : <>{f.text}</>;
};

/** "today", "3 days ago", "6 weeks ago": how long since a day. Blank for no day. */
export function daysAgoLabel(day: string | null | undefined, now: Date = new Date()): { text: string; days: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day ?? "");
  if (!m) return null;
  const days = Math.max(0, Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(+m[1], +m[2] - 1, +m[3])) / 86_400_000));
  const text = days === 0 ? "today" : days === 1 ? "yesterday" : days < 14 ? `${days} days ago` : days < 70 ? `${Math.round(days / 7)} weeks ago` : `${Math.round(days / 30)} months ago`;
  return { text, days };
}
/** A practice that hasn't ordered in a month is marked: that is the one to call. */
const LastOrder = ({ day }: { day: string | null | undefined }) => {
  const a = daysAgoLabel(day);
  return a ? <span className={a.days >= 30 ? "prw-sc-late" : undefined}>{a.text}</span> : null;
};

const COLUMNS: ColumnDef[] = [
  { key: "region", label: "Region", sort: "region", on: true, cell: (p) => p.region },
  { key: "state", label: "State", sort: "state", on: false, cell: (p) => p.state },
  { key: "manager", label: "Regional manager", sort: "regionalManager", on: true, has: "manager", cell: (p) => p.regionalManager },
  { key: "wave", label: "Wave", sort: "wave", on: true, has: "wave", cell: (p) => p.wave },
  {
    key: "address",
    label: "Address",
    sort: "state",
    on: true,
    has: "address",
    cell: (p) => (
      <>
        {p.address}
        {(p.address || p.zip) && <div className="m">{[p.city, [p.state, p.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ")}</div>}
      </>
    ),
  },
  { key: "type", label: "Office type", sort: "officeType", on: true, has: "officeType", cell: (p) => p.officeType },
  { key: "office", label: "Office manager", sort: "officeManager", on: true, has: "office", cell: (p) => p.officeManager },
  {
    key: "doctors",
    label: "Doctors",
    sort: "doctors",
    on: true,
    has: "doctors",
    cell: (p) =>
      (p.doctors ?? []).length > 0 ? (
        <details className="prw-sc-docs" data-room-practice-doctors>
          <summary><span className="prw-num" style={{ color: "var(--ink)", fontWeight: 600, margin: 0, fontSize: "inherit" }}>{p.doctors!.length}</span><span>show</span></summary>
          <ul>{p.doctors!.map((d, i) => <li key={i}>{d.name}{d.role ? ` · ${d.role}` : ""}</li>)}</ul>
        </details>
      ) : null,
  },
  { key: "contract", label: "Contract signed", sort: "contractSigned", on: false, has: "contract", cell: (p) => <Flag value={p.contractSigned} /> },
  { key: "training", label: "Training", sort: "trainingDate", on: true, cell: (p) => p.trainingDate },
  { key: "live", label: "Live", sort: "liveDate", on: true, cell: (p) => p.liveDate },
  {
    key: "scanners",
    label: "Scanners",
    sort: "scannerCount",
    on: true,
    has: "scannerCount",
    cell: (p) => (
      <>
        {p.scannerCount != null && <span className="prw-num" style={{ color: "var(--ink)", fontWeight: 600 }}>{p.scannerCount}</span>}
        {p.scannerModels && <div className="m">{p.scannerModels}</div>}
      </>
    ),
  },
  { key: "brand", label: "Scanner brand", sort: "scannerBrand", on: false, has: "brand", cell: (p) => p.scannerBrand },
  { key: "sent", label: "Scanner sent", sort: "scannerSent", on: true, has: "scanner", cell: (p) => <Flag value={p.scannerSent} /> },
  { key: "activated", label: "Activated", sort: "scannerActivated", on: true, has: "scanner", cell: (p) => <Flag value={p.scannerActivated} /> },
  { key: "kit", label: "Welcome kit", sort: "kitSentAt", on: true, has: "kit", teamOnly: true, cell: (p) => (p.kitSentAt ? new Date(p.kitSentAt).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : null) },
  {
    key: "products",
    label: "Products",
    sort: "products",
    on: true,
    has: "products",
    teamOnly: true,
    cell: (p) =>
      // A practice with no product dates is left blank: the report often has orders for it but no first-order dates, so "none" would be wrong.
      !p.products || p.products.length === 0 ? null : (
        <details className="prw-sc-docs" data-room-practice-products>
          <summary><span className="prw-num" style={{ color: "var(--ink)", fontWeight: 600, margin: 0, fontSize: "inherit" }}>{p.products.length}</span><span>show</span></summary>
          <ul>{p.products.map((line) => <li key={line}>{line}</li>)}</ul>
        </details>
      ),
  },
  { key: "lastOrder", label: "Last order", sort: "lastOrderDay", on: true, has: "orders", teamOnly: true, cell: (p) => <LastOrder day={p.lastOrderDay} /> },
  { key: "owner", label: "Account owner", sort: "owner", on: false, has: "owner", teamOnly: true, cell: (p) => p.owner },
  { key: "activity", label: "Last activity", sort: "lastActivity", on: false, has: "activity", teamOnly: true, cell: (p) => p.lastActivity },
];

/**
 * Team only: which product lines the account's practices order. One bar per
 * line, longest first, out of the practices with any line on record (a
 * practice with no product dates in the report is left out rather than
 * counted as ordering nothing). Click a bar to list those practices; the
 * switch turns the list to the ones that don't order it yet.
 */
function ProductLines({ summary, noun, picked, mode, onPick, onMode }: { summary: NonNullable<RoomPracticePage["productSummary"]>; noun: string; picked: string; mode: "has" | "lacks"; onPick: (line: string) => void; onMode: (m: "has" | "lacks") => void }) {
  const lines = [...summary.lines].sort((a, b) => b.practices - a.practices || a.line.localeCompare(b.line));
  return (
    <div className="prw-card prw-sc-prod" data-room-products={summary.ordering}>
      <div className="hd">
        <h4>Product lines</h4>
        <span>{summary.ordering} {noun} with orders on record</span>
        {picked && (
          <span className="prw-seg" role="group" aria-label="Show">
            <button type="button" className={mode === "has" ? "on" : ""} aria-pressed={mode === "has"} onClick={() => onMode("has")}>Ordering</button>
            <button type="button" className={mode === "lacks" ? "on" : ""} aria-pressed={mode === "lacks"} onClick={() => onMode("lacks")} data-room-product-lacks>Not yet</button>
          </span>
        )}
      </div>
      {lines.map((l) => {
        const pct = Math.round((l.practices / summary.ordering) * 100);
        return (
          <button type="button" key={l.line} className={picked === l.line ? "on" : ""} aria-pressed={picked === l.line} onClick={() => onPick(l.line)} title={`${l.practices} of ${summary.ordering} order ${l.line.toLowerCase()}; ${summary.ordering - l.practices} don't yet`} data-room-product={l.line}>
            <span className="n">{l.line}</span>
            <span className="track"><span style={{ width: `${pct}%` }} /></span>
            <span className="v prw-num">{l.practices} <i>· {pct}%</i></span>
          </button>
        );
      })}
    </div>
  );
}

type RecencyKey = "week" | "month" | "quarter" | "lapsed";
const RECENCY_LABEL: Record<RecencyKey, string> = { week: "Last 7 days", month: "8 to 30 days ago", quarter: "31 to 90 days ago", lapsed: "Over 90 days ago" };

/**
 * Team only: how recently the account's practices last ordered. One bar per
 * group, most recent first, out of the practices whose last order is known.
 * The two groups past a month are coloured as the warning they are. Click a
 * bar to list those practices.
 */
function OrderRecencyChart({ summary, noun, picked, onPick }: { summary: NonNullable<RoomPracticePage["orderRecency"]>; noun: string; picked: string; onPick: (k: RecencyKey) => void }) {
  return (
    <div className="prw-card prw-sc-prod" data-room-recency={summary.known}>
      <div className="hd">
        <h4>Last order</h4>
        <span>{summary.known} {noun} with a last order on record</span>
      </div>
      {summary.buckets.map((b) => {
        const pct = Math.round((b.practices / summary.known) * 100);
        return (
          <button type="button" key={b.key} className={picked === b.key ? "on" : ""} aria-pressed={picked === b.key} onClick={() => onPick(b.key)} title={`${b.practices} of ${summary.known}: last order ${b.key === "week" ? "in the last 7 days" : RECENCY_LABEL[b.key].toLowerCase()}`} data-room-recency-bucket={b.key}>
            <span className="n">{RECENCY_LABEL[b.key]}</span>
            <span className="track"><span className={b.key} style={{ width: `${pct}%` }} /></span>
            <span className="v prw-num">{b.practices} <i>· {pct}%</i></span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Team only, on the Overview once the rollout is behind the account: the product-line and last-order charts from the
 * Scorecard. A click on any bar opens the Scorecard, where the list can be filtered. Nothing is drawn until there is
 * order data to show.
 */
export function OrdersAtAGlance({ store, viewerKey, noun, onOpen }: { store: RoomStoreHandle | null; viewerKey: string; noun: string; onOpen: () => void }) {
  const [data, setData] = useState<RoomPracticePage | null>(null);
  useEffect(() => {
    if (!store || !viewerKey) return;
    let cancelled = false;
    void store.loadPractices({ page: 0 }).then((r) => {
      if (!cancelled && r && r !== "identity") setData(r);
    });
    return () => {
      cancelled = true;
    };
  }, [store, viewerKey]);
  const products = data?.productSummary && data.productSummary.ordering > 0 ? data.productSummary : null;
  const recency = data?.orderRecency && data.orderRecency.known > 0 ? data.orderRecency : null;
  if (!products && !recency) return null;
  return (
    <div className="prw-sc-grid prw-sc-orders prw-sec" style={products && recency ? undefined : { gridTemplateColumns: "1fr" }} data-room-orders-glance>
      {products && <ProductLines summary={products} noun={noun} picked="" mode="has" onPick={onOpen} onMode={() => undefined} />}
      {recency && <OrderRecencyChart summary={recency} noun={noun} picked="" onPick={onOpen} />}
    </div>
  );
}

const COLS_KEY = "lp_room_scorecard_cols";
function savedColumns(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(COLS_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return v && typeof v === "object" ? (v as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

const TILES: { key: RoomPracticeStageFilter | "all"; label: string }[] = [
  { key: "all", label: "In the rollout" },
  { key: "not_started", label: "Not started" },
  { key: "scheduling", label: "Scheduling" },
  { key: "training_booked", label: "Training booked" },
  { key: "trained", label: "Trained" },
  { key: "live", label: "Live" },
];

/** The practices in no wave, as the wave filter names them (the server's NO_WAVE). */
export const NO_WAVE = "__none";

type PracticeCounts = Pick<RoomSnapshot["practices"], "total" | "byStage" | "byRegion" | "scanners">;

/**
 * What the Scorecard counts while a wave is picked: that wave's stages, regions and scanners (every list
 * spelling of it together, "Wave 1" and "1" alike), or the no-wave practices' for NO_WAVE. Null when nothing
 * is picked or the server sent no breakdown (an older server): the Scorecard then counts the whole rollout.
 */
export function waveCounts(pr: RoomSnapshot["practices"], wave: string): PracticeCounts | null {
  if (!wave) return null;
  const parts = wave === NO_WAVE ? (pr.noWaveDetail ? [pr.noWaveDetail] : []) : (pr.byWave ?? []).filter((w) => waveKey(w.wave) === waveKey(wave) && w.byStage);
  if (parts.length === 0) {
    // Nobody in it (a planned wave not filled yet): zeros, when the server sends breakdowns at all.
    const breakdowns = !!pr.noWaveDetail || (pr.byWave ?? []).some((w) => w.byStage);
    return breakdowns ? { total: 0, byStage: {}, byRegion: [] } : null;
  }
  const byStage: Record<string, number> = {};
  const regions = new Map<string, { region: string; total: number; live: number; trained: number }>();
  let scanners: { total: number; practices: number } | undefined;
  for (const w of parts) {
    for (const [k, n] of Object.entries(w.byStage ?? {})) byStage[k] = (byStage[k] ?? 0) + n;
    for (const r of w.byRegion ?? []) {
      const g = regions.get(r.region) ?? { region: r.region, total: 0, live: 0, trained: 0 };
      g.total += r.total;
      g.live += r.live;
      g.trained += r.trained;
      regions.set(r.region, g);
    }
    if (w.scanners) scanners = { total: (scanners?.total ?? 0) + w.scanners.total, practices: (scanners?.practices ?? 0) + w.scanners.practices };
  }
  return {
    total: Object.values(byStage).reduce((n, v) => n + v, 0),
    byStage,
    byRegion: [...regions.values()].sort((a, b) => b.total - a.total || a.region.localeCompare(b.region)),
    ...(scanners ? { scanners } : {}),
  };
}

const WAVE_STATE_LABEL = { done: "Complete", current: "In progress", upcoming: "Upcoming" } as const;
const pct = (n: number, of: number) => (of > 0 ? Math.max(0, Math.min(100, Math.round((n / of) * 100))) : 0);

/**
 * The top of the Scorecard for a hub that rolls out in waves: one card per wave in order (the waves the
 * team planned, even with no practices in them yet, then any other wave the list uses), each with where it
 * stands, its dates, and live / trained against its practices. A card filters the list below to its wave;
 * "not in a wave" does the same for the practices still to place.
 */
export function ScorecardWaves({
  waves,
  trained,
  noWave,
  noun,
  picked,
  onPick,
  fmtDate,
  canPlace,
}: {
  waves: ReturnType<typeof timelineWaves>;
  /** Trained-or-live practices per wave key. */
  trained: Map<string, number>;
  noWave: number;
  noun: string;
  /** The wave filter in force (a wave's key, NO_WAVE, or ""). */
  picked: string;
  onPick: (wave: string) => void;
  fmtDate: (iso: string) => string;
  /** The viewer can put practices into waves (shows how). */
  canPlace: boolean;
}) {
  const placed = waves.reduce((n, w) => n + w.total, 0);
  const all = Math.max(placed + noWave, placed);
  const pickedKey = picked && picked !== NO_WAVE ? waveKey(picked) : "";
  return (
    <section className="prw-sc-waves" data-room-scorecard-waves>
      <div className="hd">
        <h3>Waves</h3>
        <span className="m">
          {placed} of {all} {noun} in a wave
        </span>
      </div>
      <div className="rows" role="list">
        {waves.map((w) => {
          const t = Math.max(trained.get(waveKey(w.key)) ?? 0, w.live);
          const on = pickedKey === waveKey(w.key);
          const dates = [w.start ? `Starts ${fmtDate(w.start)}` : "", w.target ? `Target ${fmtDate(w.target)}` : ""].filter(Boolean).join(" · ");
          return (
            <button
              key={w.key}
              type="button"
              role="listitem"
              className={`prw-sc-wave ${w.state}${on ? " on" : ""}`}
              aria-pressed={on}
              onClick={() => onPick(on ? "" : w.key)}
              data-room-scorecard-wave={w.name}
            >
              <span className="name">
                <b>{w.name}</b>
                <span className={`state ${w.state}`}>{WAVE_STATE_LABEL[w.state]}</span>
              </span>
              <span className="when">{dates}</span>
              {w.total > 0 ? (
                <>
                  <span className="bar" aria-label={`${w.live} of ${w.total} live, ${t} trained`}>
                    <span className="tr" style={{ width: `${pct(t, w.total)}%` }} />
                    <span className="lv" style={{ width: `${pct(w.live, w.total)}%` }} />
                  </span>
                  <span className="nums">
                    <span className="live">
                      <b className="prw-num">{w.live}</b>
                      <i>/{w.total} live</i>
                    </span>
                    <em>{t} trained</em>
                  </span>
                </>
              ) : (
                <span className="empty">{canPlace ? `No ${noun} yet. Tick ${noun} below and use Add to wave.` : `No ${noun} in this wave yet.`}</span>
              )}
            </button>
          );
        })}
        {noWave > 0 && (
          <button type="button" role="listitem" className={`prw-sc-wave prw-sc-nowave${picked === NO_WAVE ? " on" : ""}`} aria-pressed={picked === NO_WAVE} onClick={() => onPick(picked === NO_WAVE ? "" : NO_WAVE)} data-room-wave-none>
            <span className="name">
              <b>{noWave} not in a wave</b>
            </span>
            <span className="when">{canPlace ? `Tick ${noun} below and use Add to wave` : `Still to be placed`}</span>
          </button>
        )}
      </div>
    </section>
  );
}

export function ScorecardView({ snapshot, store, isEditor, noun, display, goals, onNeedEmail, mapShared = false, waveDefs = [], initialWave = "", fmtDate = (d: string) => d }: { snapshot: RoomSnapshot; store: RoomStoreHandle | null; /** The hub shows its map to every visitor, not only the team. */ mapShared?: boolean; isEditor: boolean; noun: string; display: string; goals: ScorecardGoal[]; onNeedEmail: () => void; /** The waves the team planned (Stage and waves), in order. */ waveDefs?: TimelineWaveDef[]; /** Open on one wave (from a wave on the Overview's timeline). */ initialWave?: string; fmtDate?: (iso: string) => string }) {
  const pr = snapshot.practices;
  // The customer's word for its regional managers ("DBOs") in the column names.
  const rw = useRegionalsWord();
  const trend = pr.trend ?? [];
  // The hub's waves in order: planned ones (even empty), then any other the list uses.
  const waveList = useMemo(() => timelineWaves(waveDefs, pr.byWave), [waveDefs, pr.byWave]);
  const waveTrained = useMemo(() => {
    const m = new Map<string, number>();
    for (const w of pr.byWave ?? []) m.set(waveKey(w.wave), (m.get(waveKey(w.wave)) ?? 0) + (w.trained ?? w.live));
    return m;
  }, [pr.byWave]);
  // Practices in no wave: as the server counts them, or (from a server that doesn't send it) what the waves leave over.
  const noWave = pr.noWave ?? Math.max(0, pr.total - (pr.byWave ?? []).reduce((n, w) => n + w.total, 0));
  const isTeam = !!snapshot.viewer?.team;
  const one = noun.replace(/s$/, "");
  const Noun = noun.charAt(0).toUpperCase() + noun.slice(1);

  const [stage, setStage] = useState<RoomPracticeStageFilter | "">("");
  const [region, setRegion] = useState("");
  const [wave, setWave] = useState(initialWave);
  // A picked wave re-counts the tiles, the stage bar, the regions and the map for just that wave.
  const inWave = useMemo(() => waveCounts(pr, wave), [pr, wave]);
  const counts: PracticeCounts = inWave ?? pr;
  const byRegion = counts.byRegion ?? [];
  const waveLabel = !inWave ? "" : wave === NO_WAVE ? "Not in a wave" : `In ${waveList.find((w) => waveKey(w.key) === waveKey(wave))?.name ?? wave}`;
  // Opened again from another wave on the Overview: show that one.
  useEffect(() => {
    if (initialWave) {
      setWave(initialWave);
      setPageNo(0);
    }
  }, [initialWave]);
  const [scanner, setScanner] = useState<"" | "yes" | "no">("");
  const [q, setQ] = useState("");
  // Team only: one product line, and whether to list the practices that order it or the ones that don't.
  const [product, setProduct] = useState("");
  const [productMode, setProductMode] = useState<"has" | "lacks">("has");
  const [recency, setRecency] = useState<"" | RecencyKey>("");
  const [pageNo, setPageNo] = useState(0);
  const [sort, setSort] = useState<{ key: RoomPracticeSort; dir: "asc" | "desc" } | null>(null);
  const [data, setData] = useState<RoomPracticePage | null>(null);
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [colsOpen, setColsOpen] = useState(false);
  const [allRegions, setAllRegions] = useState(false);
  const [check, setCheck] = useState<RoomScorecardCheck | null>(null);
  const [checkOpen, setCheckOpen] = useState(false);
  // The map shows which offices are not ordering: it is for the team's own view unless the hub shares it.
  const [mode, setMode] = useState<"list" | "map">("list");
  // Team only: tick practices (the ticks last across pages and filters) and export them as a CSV.
  const [ticked, setTicked] = useState<Set<number>>(() => new Set());
  const [exporting, setExporting] = useState(false);
  const [exportNote, setExportNote] = useState("");
  const tick = (ids: number[], on: boolean) => {
    if (!on) setAllFor(null);
    setTicked((cur) => {
      const next = new Set(cur);
      for (const id of ids) on ? next.add(id) : next.delete(id);
      return next;
    });
  };
  // Select everything the list's filters match, across every page (after the header box has ticked the page).
  const [waveNote, setWaveNote] = useState("");
  const [selectingAll, setSelectingAll] = useState(false);
  // The filters "Select all" was last used with: everything they match is ticked (until the filters or ticks change).
  const [allFor, setAllFor] = useState<string | null>(null);
  const selectAllMatching = async () => {
    if (!store) return;
    setSelectingAll(true);
    setWaveNote("");
    const r = await store.matchingPracticeIds(listFilter);
    setSelectingAll(false);
    if (!r.ok) return setWaveNote(r.error ?? "Couldn't select them all.");
    tick(r.ids, true);
    setAllFor(JSON.stringify(listFilter));
    if (r.kitSent) setWaveNote(`${r.kitSent} of them already had a welcome kit; they are skipped when you send.`);
  };
  // Team only: put the ticked practices into a wave, or take them out of theirs.
  const [moving, setMoving] = useState(false);
  const moveToWave = async (target: string) => {
    if (!store || ticked.size === 0 || moving) return;
    setMoving(true);
    setWaveNote("");
    const r = await store.setPracticesWave([...ticked], target);
    setMoving(false);
    if (!r.ok) return setWaveNote(r.error ?? "Couldn't change the wave.");
    const name = waveList.find((x) => waveKey(x.key) === waveKey(target))?.name ?? target;
    setWaveNote(target ? `${r.moved} ${r.moved === 1 ? one : noun} added to ${name}.` : `${r.moved} ${r.moved === 1 ? one : noun} taken out of their wave.`);
    setTicked(new Set()); setAllFor(null);
    setReload((n) => n + 1);
  };
  const exportNow = async () => {
    if (!store || exporting) return;
    setExporting(true);
    setExportNote("");
    const file = await store.exportPractices(ticked.size ? [...ticked] : undefined);
    setExporting(false);
    if (!file) return setExportNote("Couldn't export.");
    const url = URL.createObjectURL(new Blob([file.csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = file.fileName;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  // Welcome kits: ask first what would be sent (it puts practices on the direct-mail list), then send.
  const [kit, setKit] = useState<{ state: "asking" | "confirm" | "sending" | "done" | "error"; result?: RoomKitResult } | null>(null);
  const [reload, setReload] = useState(0);
  const askKit = async () => {
    if (!store || ticked.size === 0) return;
    setKit({ state: "asking" });
    const r = await store.welcomeKit([...ticked], true);
    setKit(r.ok ? { state: "confirm", result: r } : { state: "error", result: r });
  };
  const sendKit = async () => {
    if (!store || !kit?.result) return;
    setKit({ state: "sending", result: kit.result });
    const r = await store.welcomeKit([...ticked], false);
    setKit({ state: r.ok ? "done" : "error", result: r });
    if (r.ok) {
      setTicked(new Set()); setAllFor(null);
      setReload((n) => n + 1);
    }
  };
  const canMap = isTeam || mapShared;
  const mapOn = canMap && mode === "map";

  // What the list is filtered by: the page of rows, and "Select all", ask for the same set.
  const listFilter = useMemo(
    () => ({ region, q, ...(stage ? { stage } : {}), ...(wave ? { wave } : {}), ...(scanner ? { scanner } : {}), ...(product ? { product, productMode } : {}), ...(recency ? { recency } : {}) }),
    [region, q, stage, wave, scanner, product, productMode, recency],
  );
  useEffect(() => setPicked(savedColumns()), []);
  const viewerKey = snapshot.viewer?.email ?? "";
  useEffect(() => {
    if (!store || !viewerKey) return;
    let cancelled = false;
    setLoading(true);
    const t = window.setTimeout(() => {
      void store.loadPractices({ ...listFilter, page: pageNo, ...(sort ? { sort: sort.key, dir: sort.dir } : {}) }).then((r) => {
        if (cancelled) return;
        setLoading(false);
        if (r && r !== "identity") setData(r);
      });
    }, q ? 250 : 0);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [store, viewerKey, region, q, pageNo, pr.total, sort, stage, wave, scanner, reload, product, productMode, recency]);

  // Team only: does Salesforce match the customer's rosters? Asked once per visit.
  useEffect(() => {
    if (!store || !isTeam || pr.total === 0) return;
    let cancelled = false;
    void store.checkScorecard().then((r) => !cancelled && setCheck(r));
    return () => {
      cancelled = true;
    };
  }, [store, isTeam, pr.total]);

  const sortBy = (key: RoomPracticeSort) => {
    setPageNo(0);
    setSort((s) => (s?.key !== key ? { key, dir: "asc" } : s.dir === "asc" ? { key, dir: "desc" } : null));
  };
  const pick = (tile: RoomPracticeStageFilter | "all") => {
    setPageNo(0);
    setStage((s) => (tile === "all" || s === tile ? "" : tile));
  };
  const has = data?.columns;
  const offered = useMemo(() => COLUMNS.filter((c) => (!c.teamOnly || isTeam) && (!c.has || !!has?.[c.has] || (!has && c.on && !c.teamOnly))), [has, isTeam]);
  const shown = offered.filter((c) => picked[c.key] ?? c.on);
  const toggleColumn = (key: string, on: boolean) => {
    const next = { ...picked, [key]: on };
    setPicked(next);
    try {
      window.localStorage.setItem(COLS_KEY, JSON.stringify(next));
    } catch {
      /* private window: the choice lasts for this visit */
    }
  };
  const colCount = shown.length + 2 + (isTeam ? 1 : 0);
  const pageIds = (data?.rows ?? []).map((p) => p.id);
  const pageAllTicked = pageIds.length > 0 && pageIds.every((id) => ticked.has(id));
  const filtered = !!(stage || region || wave || scanner || q || product || recency);
  const clear = () => {
    setProduct("");
    setRecency("");
    setStage("");
    setRegion("");
    setWave("");
    setScanner("");
    setQ("");
    setPageNo(0);
  };

  const Th = ({ k, children, width }: { k: RoomPracticeSort; children: React.ReactNode; width?: string }) => (
    <th style={width ? { width } : undefined} aria-sort={sort?.key === k ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" className={`prw-th${sort?.key === k ? " on" : ""}`} onClick={() => sortBy(k)} data-room-sort={k}>
        {children}
        {sort?.key === k ? sort.dir === "asc" ? <ArrowUp aria-hidden /> : <ArrowDown aria-hidden /> : <ArrowUpDown aria-hidden />}
      </button>
    </th>
  );

  const liveSeries = trend.map((p) => p.byStage.live ?? 0);
  const trainedSeries = trend.map((p) => (p.byStage.trained ?? 0) + (p.byStage.live ?? 0));
  const regionsShown = allRegions ? byRegion : byRegion.slice(0, 6);
  const mismatch = check?.checked ? (check.missingCount ?? 0) + (check.notOnRosterCount ?? 0) : 0;

  return (
    <>
      <div className="prw-hd">
        <div>
          <h2 style={{ fontFamily: display }}>Scorecard</h2>
        </div>
        <div className="prw-sc-hd">
          {(pr.regions.length > 0 || pr.syncedAt) && (
            <div className="prw-meta">
              {pr.regions.length > 0 && <><b>{pr.total}</b> {noun} · <b>{pr.regions.length}</b> regions</>}
              {pr.syncedAt && <span className="prw-sc-sync" data-room-scorecard-synced title="The list refreshes from Salesforce about every hour">Updated {updatedLabel(pr.syncedAt)}</span>}
            </div>
          )}
          {canMap && pr.total > 0 && (
            <span className="prw-seg" role="group" aria-label="View" data-room-scorecard-mode={mode}>
              <button type="button" className={mode === "list" ? "on" : ""} aria-pressed={mode === "list"} onClick={() => setMode("list")}><List aria-hidden /> List</button>
              <button type="button" className={mode === "map" ? "on" : ""} aria-pressed={mode === "map"} onClick={() => setMode("map")} data-room-scorecard-map><MapIcon aria-hidden /> Map</button>
            </span>
          )}
        </div>
      </div>

      {isTeam && check?.checked && (
        <div className={`prw-sc-check${mismatch ? " warn" : ""}`} data-room-scorecard-check={mismatch ? "mismatch" : "match"}>
          <div className="hd">
            {mismatch ? <AlertTriangle aria-hidden /> : <CheckCircle2 aria-hidden />}
            <div>
              <b>{mismatch ? "Salesforce doesn't match the customer's roster" : "Salesforce matches the customer's roster"}</b>
              <span>
                {mismatch
                  ? `${check.matched ?? 0} of the ${check.onRoster ?? 0} ${noun} on “${check.fileName}” are in Salesforce. Fix the account hierarchy so the scorecard counts every ${one}.`
                  : `All ${check.onRoster ?? 0} ${noun} on “${check.fileName}” are in Salesforce.`}
                {check.doctors ? ` Their roster lists ${check.doctors} doctors${check.doctorsUnmatched ? `, ${check.doctorsUnmatched} of them at a practice that isn't in Salesforce` : ""}.` : ""}
                {check.enriched ? rw(` It added regional managers, office managers or addresses to ${check.enriched} ${noun}.`) : ""}
                {check.added ? ` ${check.added} ${noun} from their roster were added to the workspace.` : ""}
              </span>
            </div>
            <em>Only your team sees this</em>
          </div>
          {((check.likely ?? []).length > 0 || (check.issues ?? []).length > 0) && (
            <ul className="extra">
              {(check.likely ?? []).length > 0 && <li><b>{check.likely!.length}</b> matched by a close name, worth a look: {check.likely!.slice(0, 4).map((l) => `“${l.roster}” → “${l.ours}”`).join("; ")}{check.likely!.length > 4 ? "…" : ""}</li>}
              {(check.issues ?? []).map((i) => <li key={i}>In the file: {i}</li>)}
            </ul>
          )}
          {mismatch > 0 && (
            <>
              <div className="rows">
                {(check.missingCount ?? 0) > 0 && <div><b className="prw-num">{check.missingCount}</b> on their roster, not in Salesforce (child accounts to add or re-parent)</div>}
                {(check.notOnRosterCount ?? 0) > 0 && <div><b className="prw-num">{check.notOnRosterCount}</b> in Salesforce, not on their roster (wrong parent, closed, or missing from their list)</div>}
              </div>
              <button type="button" className="prw-btn" onClick={() => setCheckOpen((o) => !o)} data-room-scorecard-names>{checkOpen ? "Hide names" : "Show names"}</button>
              {checkOpen && (
                <div className="names">
                  {(check.missingFromSalesforce ?? []).length > 0 && (
                    <div>
                      <h5>Not in Salesforce</h5>
                      <ul>{(check.missingFromSalesforce ?? []).map((n) => <li key={n}>{n}</li>)}</ul>
                    </div>
                  )}
                  {(check.notOnRoster ?? []).length > 0 && (
                    <div>
                      <h5>Not on their roster</h5>
                      <ul>{(check.notOnRoster ?? []).map((n) => <li key={n}>{n}</li>)}</ul>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {waveList.length > 0 && (
        <ScorecardWaves
          waves={waveList}
          trained={waveTrained}
          noWave={noWave}
          noun={noun}
          picked={wave}
          onPick={(w) => { setWave(w); setPageNo(0); }}
          fmtDate={fmtDate}
          canPlace={isTeam && !isEditor}
        />
      )}

      <div className="prw-sc-tiles" style={{ ["--n" as string]: TILES.length + (counts.scanners ? 1 : 0) + (pr.doctors && !inWave ? 1 : 0) }} data-room-practice-summary>
        {TILES.map((t) => {
          const n = tileCount(counts.byStage, counts.total, t.key);
          // The trend is kept for the whole rollout only, so a wave's tiles carry no weekly change.
          const delta = inWave ? null : trendDelta(trend, t.key);
          const active = t.key === "all" ? !stage : stage === t.key;
          return (
            <button key={t.key} type="button" className={`prw-sc-tile${active ? " on" : ""}`} aria-pressed={active} onClick={() => pick(t.key)} data-room-tile={t.key}>
              <b className="prw-num">{n}</b>
              <span>{t.key === "all" && waveLabel ? waveLabel : t.label}</span>
              <small>
                {t.key !== "all" && counts.total > 0 ? `${Math.round((n / counts.total) * 100)}%` : " "}
                {/* More trained or live is good news; the other tiles just move as locations progress, so they stay neutral. */}
                {delta ? <i className={t.key === "trained" || t.key === "live" ? (delta > 0 ? "up" : "down") : ""}>{delta > 0 ? "+" : ""}{delta} this week</i> : null}
              </small>
            </button>
          );
        })}
        {pr.doctors && !inWave && (
          <div className="prw-sc-tile" data-room-tile="doctors">
            <b className="prw-num">{pr.doctors.total}</b>
            <span>Doctors</span>
            <small>{pr.doctors.matched === pr.doctors.total ? "all at a listed practice" : `${pr.doctors.total - pr.doctors.matched} not placed yet`}</small>
          </div>
        )}
        {counts.scanners && (
          <button type="button" className={`prw-sc-tile${scanner === "yes" ? " on" : ""}`} aria-pressed={scanner === "yes"} onClick={() => { setPageNo(0); setScanner((s) => (s === "yes" ? "" : "yes")); }} data-room-tile="scanners">
            <b className="prw-num">{counts.scanners.practices}</b>
            <span>With scanners</span>
            <small>{counts.scanners.total} scanners</small>
          </button>
        )}
      </div>

      {mapOn && <RoomMap store={store} noun={noun} stage={stage} wave={wave} stageLabel={(s) => SCORECARD_STAGE_LABEL[s] ?? s} />}

      {!mapOn && counts.total > 0 && (
        <div className="prw-sc-bar" role="img" aria-label={STAGE_ORDER.map((s) => `${SCORECARD_STAGE_LABEL[s]}: ${counts.byStage[s] ?? 0}`).join(", ")}>
          {STAGE_ORDER.map((s) => ((counts.byStage[s] ?? 0) > 0 ? <span key={s} className={s} style={{ flexGrow: counts.byStage[s] }} title={`${SCORECARD_STAGE_LABEL[s]}: ${counts.byStage[s]}`} /> : null))}
        </div>
      )}

      {!mapOn && pr.total > 0 && (
        <div className="prw-sc-grid">
          <div className="prw-card prw-sc-panel" data-room-scorecard-trend>
            <h4>Trend{inWave && <span className="scope"> · all waves</span>}</h4>
            {trend.length >= 2 ? (
              <>
                <svg viewBox="0 0 300 70" preserveAspectRatio="none" aria-hidden>
                  <polyline className="trained" points={sparkPoints(trainedSeries, 300, 66)} transform="translate(0,2)" />
                  <polyline className="live" points={sparkPoints(liveSeries, 300, 66, Math.max(...trainedSeries))} transform="translate(0,2)" />
                </svg>
                <div className="key">
                  <span><i className="live" /> Live <b className="prw-num">{liveSeries[liveSeries.length - 1]}</b></span>
                  <span><i className="trained" /> Trained <b className="prw-num">{trainedSeries[trainedSeries.length - 1]}</b></span>
                  <span className="since">since {trend[0].day}</span>
                </div>
              </>
            ) : (
              <p className="none">Not enough history yet.</p>
            )}
          </div>
          <div className="prw-card prw-sc-panel" data-room-scorecard-goals>
            <h4>Goals{inWave && <span className="scope"> · all waves</span>}</h4>
            {goals.length > 0 ? (
              goals.map((g) => {
                const pct = Math.max(0, Math.min(100, Math.round((g.value / g.target) * 100)));
                return (
                  <div className="goal" key={g.key}>
                    <div className="top"><span>{g.title}</span><b className="prw-num">{g.value} of {g.target}</b></div>
                    <div className="track"><span style={{ width: `${pct}%` }} /></div>
                    <div className="foot">{pct}%{g.targetText ? ` · target ${g.targetText}` : ""}</div>
                  </div>
                );
              })
            ) : (
              <p className="none">No goals with a number yet.</p>
            )}
          </div>
        </div>
      )}

      {!mapOn && byRegion.length > 1 && (
        <div className="prw-card prw-sc-regions" data-room-scorecard-regions>
          <div className="hd"><h4>By region</h4><span>Click a region to see its {noun}</span></div>
          {regionsShown.map((r) => {
            const pct = r.total ? Math.round((r.live / r.total) * 100) : 0;
            return (
              <button type="button" key={r.region} className={region === r.region ? "on" : ""} onClick={() => { setPageNo(0); setRegion((cur) => (cur === r.region ? "" : r.region)); }} data-room-region={r.region}>
                <span className="n">{r.region}</span>
                <span className="track"><span style={{ width: `${pct}%` }} /></span>
                <span className="v prw-num">{r.live} of {r.total} live</span>
              </button>
            );
          })}
          {byRegion.length > 6 && <button type="button" className="more" onClick={() => setAllRegions((a) => !a)}>{allRegions ? "Show fewer" : `Show all ${byRegion.length} regions`}</button>}
        </div>
      )}

      {mapOn ? null : pr.total === 0 ? (
        <div className="prw-card"><div className="prw-empty">No {noun} loaded yet.</div></div>
      ) : !snapshot.viewer && !isEditor ? (
        <div className="prw-card">
          <div className="prw-li">
            <div>
              <div className="t">Confirm your email to see each {one}</div>
            </div>
            <div className="a"><button type="button" className="prw-btn pri" onClick={onNeedEmail}><Mail aria-hidden /> Confirm email</button></div>
          </div>
        </div>
      ) : (
        <>
          {isTeam && ((data?.productSummary?.ordering ?? 0) > 0 || (data?.orderRecency?.known ?? 0) > 0) && (
            <div className="prw-sc-grid prw-sc-orders" style={(data?.productSummary?.ordering ?? 0) > 0 && (data?.orderRecency?.known ?? 0) > 0 ? undefined : { gridTemplateColumns: "1fr" }}>
              {data?.productSummary && data.productSummary.ordering > 0 && (
                <ProductLines
                  summary={data.productSummary}
                  noun={noun}
                  picked={product}
                  mode={productMode}
                  onMode={(m) => { setProductMode(m); setPageNo(0); }}
                  onPick={(line) => { setPageNo(0); setProduct((cur) => (cur === line ? "" : line)); }}
                />
              )}
              {data?.orderRecency && data.orderRecency.known > 0 && (
                <OrderRecencyChart summary={data.orderRecency} noun={noun} picked={recency} onPick={(k) => { setPageNo(0); setRecency((cur) => (cur === k ? "" : k)); }} />
              )}
            </div>
          )}
          <div className="prw-tools prw-sc-tools">
            <label className="prw-sc-search">
              <Search aria-hidden />
              <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setPageNo(0); }} aria-label={`Search ${noun}`} />
            </label>
            <select value={region} onChange={(e) => { setRegion(e.target.value); setPageNo(0); }} aria-label="Region">
              <option value="">All regions</option>
              {pr.regions.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
            <select value={stage} onChange={(e) => { setStage(e.target.value as RoomPracticeStageFilter | ""); setPageNo(0); }} aria-label="Status">
              <option value="">Any status</option>
              {STAGE_ORDER.map((s) => <option key={s} value={s}>{s === "trained" ? "Trained (incl. live)" : SCORECARD_STAGE_LABEL[s]}</option>)}
              <option value="open">Not yet trained</option>
            </select>
            {waveList.length > 0 && (
              <select value={wave && wave !== NO_WAVE ? waveList.find((w) => waveKey(w.key) === waveKey(wave))?.key ?? wave : wave} onChange={(e) => { setWave(e.target.value); setPageNo(0); }} aria-label="Wave" data-room-wave-filter>
                <option value="">All waves</option>
                {waveList.map((w) => <option key={w.key} value={w.key}>{w.name}</option>)}
                {noWave > 0 && <option value={NO_WAVE}>Not in a wave</option>}
              </select>
            )}
            {pr.scanners && (
              <select value={scanner} onChange={(e) => { setScanner(e.target.value as "" | "yes" | "no"); setPageNo(0); }} aria-label="Scanners">
                <option value="">Scanner or not</option>
                <option value="yes">Has a scanner</option>
                <option value="no">No scanner yet</option>
              </select>
            )}
            <div className="prw-sc-cols">
              <button type="button" className="prw-btn" aria-expanded={colsOpen} onClick={() => setColsOpen((o) => !o)} data-room-columns><Columns3 aria-hidden /> Columns</button>
              {colsOpen && (
                <div className="menu" role="group" aria-label="Columns">
                  {offered.map((c) => (
                    <label key={c.key}>
                      <input type="checkbox" checked={picked[c.key] ?? c.on} onChange={(e) => toggleColumn(c.key, e.target.checked)} data-room-column={c.key} />
                      {rw(c.label)}
                      {c.teamOnly && <em>team only</em>}
                    </label>
                  ))}
                </div>
              )}
            </div>
            {filtered && <button type="button" className="prw-btn" onClick={clear} data-room-clear><X aria-hidden /> Clear</button>}
          </div>
          {isTeam && (
            <div className="prw-sc-picked" data-room-picked={ticked.size}>
              <span className="prw-num">{ticked.size ? `${ticked.size} selected` : ""}</span>
              {ticked.size > 0 && <button type="button" className="prw-btn" onClick={() => { setTicked(new Set()); setAllFor(null); setWaveNote(""); }} data-room-unpick><X aria-hidden /> Clear</button>}
              {ticked.size > 0 && waveList.length > 0 && (
                <select value="" disabled={moving} onChange={(e) => { const v = e.target.value; if (v) void moveToWave(v === NO_WAVE ? "" : v); }} aria-label="Add the selected practices to a wave" data-room-move-wave>
                  <option value="">{moving ? "Moving…" : "Add to wave…"}</option>
                  {waveList.map((w) => <option key={w.key} value={w.key}>{w.name}</option>)}
                  <option value={NO_WAVE}>Take out of their wave</option>
                </select>
              )}
              <button type="button" className="prw-btn" disabled={exporting} onClick={() => void exportNow()} data-room-export><Download aria-hidden /> {ticked.size ? "Export" : "Export all"}</button>
              {ticked.size > 0 && <button type="button" className="prw-btn pri" disabled={kit?.state === "asking" || kit?.state === "sending"} onClick={() => void askKit()} data-room-kit><Package aria-hidden /> Send welcome kit</button>}
              {waveNote && <span role="status" data-room-wave-note>{waveNote}</span>}
              {exportNote && <span role="status">{exportNote}</span>}
            </div>
          )}
          {isTeam && kit && kit.state !== "asking" && (
            <div className={`prw-sc-kit${kit.state === "error" ? " warn" : ""}`} role="status" data-room-kit-state={kit.state}>
              {kit.state === "error" && <p><b>{kit.result?.error ?? "That didn't work."}</b></p>}
              {(kit.state === "confirm" || kit.state === "sending") && (
                <p>
                  <b>{kit.result!.sent.length ? `Add ${kit.result!.sent.length} ${kit.result!.sent.length === 1 ? one : noun} to the welcome kit list?` : `None of these can be added.`}</b>
                </p>
              )}
              {kit.state === "done" && <p><b>{kit.result!.sent.length} added to the welcome kit list.</b>{kit.result!.sheetUrl ? <> <a href={kit.result!.sheetUrl} target="_blank" rel="noreferrer">Open the list</a></> : null}</p>}
              {kit.state !== "error" && (kit.result?.already.length ?? 0) > 0 && <p>{kit.result!.already.length} already on the list: {kit.result!.already.slice(0, 6).join(", ")}{kit.result!.already.length > 6 ? "…" : ""}</p>}
              {kit.state !== "error" && (kit.result?.noAddress.length ?? 0) > 0 && <p>{kit.result!.noAddress.length} with no full address: {kit.result!.noAddress.slice(0, 6).join(", ")}{kit.result!.noAddress.length > 6 ? "…" : ""}</p>}
              <div className="b">
                {(kit.state === "confirm" || kit.state === "sending") && kit.result!.sent.length > 0 && <button type="button" className="prw-btn pri" disabled={kit.state === "sending"} onClick={() => void sendKit()} data-room-kit-send><Package aria-hidden /> {kit.state === "sending" ? "Adding…" : "Add them"}</button>}
                <button type="button" className="prw-btn" onClick={() => setKit(null)} data-room-kit-close>{kit.state === "done" || kit.state === "error" ? "Close" : "Cancel"}</button>
              </div>
            </div>
          )}
          {isTeam && pageAllTicked && (data?.total ?? 0) > pageIds.length && (
            <div className="prw-sc-selectall" role="status" data-room-select-all-bar>
              {allFor === JSON.stringify(listFilter) ? (
                <>
                  All {data!.total} {noun}{filtered ? " matching these filters" : ""} are selected.{" "}
                  <button type="button" onClick={() => { setTicked(new Set()); setAllFor(null); setWaveNote(""); }} data-room-clear-selection>Clear selection</button>
                </>
              ) : (
                <>
                  All {pageIds.length} {noun} on this page are selected.{" "}
                  <button type="button" disabled={selectingAll} onClick={() => void selectAllMatching()} data-room-select-all>
                    {selectingAll ? "Selecting…" : `Select all ${data!.total} ${noun}${filtered ? " matching these filters" : ""}`}
                  </button>
                </>
              )}
            </div>
          )}
          <TwoWayScroll>
            <table className="prw-sc-table" style={{ minWidth: colCount > 6 ? 980 : undefined }}>
              <thead>
                <tr>
                  {isTeam && (
                    <th className="prw-sc-pick">
                      <input type="checkbox" checked={pageAllTicked} onChange={(e) => tick(pageIds, e.target.checked)} aria-label={`Select every ${one} on this page`} data-room-pick-page />
                    </th>
                  )}
                  <Th k="name" width={colCount > 6 ? "24%" : "34%"}>{Noun.replace(/s$/, "")}</Th>
                  {shown.map((c) => <Th key={c.key} k={c.sort}>{rw(c.label)}</Th>)}
                  <Th k="stage">Status</Th>
                </tr>
              </thead>
              <tbody>
                {(data?.rows ?? []).map((p) => (
                  <tr key={p.id} data-room-practice={p.stage} className={ticked.has(p.id) ? "picked" : undefined}>
                    {isTeam && (
                      <td className="prw-sc-pick">
                        <input type="checkbox" checked={ticked.has(p.id)} onChange={(e) => tick([p.id], e.target.checked)} aria-label={`Select ${p.name}`} data-room-pick={p.id} />
                      </td>
                    )}
                    <td>
                      <div className="t" title={p.name}>{p.name}</div>
                      {(p.city || p.state) && <div className="m">{[p.city, p.state].filter(Boolean).join(", ")}</div>}
                    </td>
                    {shown.map((c) => <td key={c.key} className="c">{c.cell(p)}</td>)}
                    <td><span className={`prw-chip ${p.stage}`}>{SCORECARD_STAGE_LABEL[p.stage] ?? p.stage}</span></td>
                  </tr>
                ))}
                {data && data.rows.length === 0 && <tr><td colSpan={colCount} className="c">Nothing matches.</td></tr>}
                {!data && <tr><td colSpan={colCount} className="c">{loading ? "Loading…" : ""}</td></tr>}
              </tbody>
            </table>
          </TwoWayScroll>
          {data && (
            <div className="prw-pager">
              <span className="prw-num">
                {data.total === 0 ? "0" : `${pageNo * data.pageSize + 1}–${Math.min(data.total, (pageNo + 1) * data.pageSize)}`} of {data.total}
                {filtered ? ` (filtered from ${pr.total})` : ""}
              </span>
              {data.total > data.pageSize && (
                <span style={{ display: "flex", gap: 6 }}>
                  <button type="button" className="prw-btn" disabled={pageNo === 0} onClick={() => setPageNo((n) => n - 1)}>Previous</button>
                  <button type="button" className="prw-btn" disabled={(pageNo + 1) * data.pageSize >= data.total} onClick={() => setPageNo((n) => n + 1)}>Next</button>
                </span>
              )}
            </div>
          )}
        </>
      )}
    </>
  );
}
