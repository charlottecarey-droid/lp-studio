import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { ROOM_MODULES, roomMarketingNames } from "@/blocks/BlockRoomWorkspace";

/**
 * How a Partner Workspace is doing: who came, when, for how long, and which
 * sections they opened. The account team's own visits are never counted.
 * Section tracking starts the day it was switched on, so older visits only
 * show in the page-view total.
 */

interface PersonStat {
  email: string;
  name: string | null;
  visits: number;
  seconds: number;
  lastAt: string;
  modules: { module: string; opens: number; seconds: number }[];
}
interface Visit {
  email: string | null;
  name: string | null;
  startedAt: string;
  seconds: number;
  modules: string[];
}
export interface RoomPerformanceData {
  windowDays: number;
  visits: number;
  visitors: number;
  named: number;
  anonymous: number;
  seconds: number;
  lastAt: string | null;
  days: { date: string; visits: number; visitors: number }[];
  people: PersonStat[];
  modules: { module: string; opens: number; people: number; seconds: number }[];
  recent: Visit[];
  pageViews: number;
  pageVisitors: number;
  trackedSince: string | null;
}

const LABEL = new Map<string, string>([...ROOM_MODULES.map((m) => [m.key, m.label] as [string, string]), ["marketing", "Launch & marketing"]]);
/** A hub section by the name the customer sees. Past the rollout the launch sections are "Marketing". */
export const sectionLabel = (key: string, stage?: string) => (key === "marketing" || key === "kit" ? (key === "kit" ? roomMarketingNames(stage).kit : roomMarketingNames(stage).module) : (LABEL.get(key) ?? key));

/** "45 sec", "12 min", "1 hr 5 min". Under a few seconds reads as a glance. */
export function fmtDuration(seconds: number): string {
  if (seconds < 5) return "a glance";
  if (seconds < 60) return `${seconds} sec`;
  const min = Math.round(seconds / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} hr ${m} min` : `${h} hr`;
}

export function fmtWhen(iso: string | null, now: Date = new Date()): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  const mins = Math.round((now.getTime() - d.getTime()) / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} min ago`;
  if (mins < 24 * 60) return `${Math.round(mins / 60)} hr ago`;
  const days = Math.round(mins / (24 * 60));
  if (days < 7) return `${days} day${days === 1 ? "" : "s"} ago`;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0 px-4 py-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-0.5 truncate text-xl font-semibold tabular-nums">{value}</div>
      {note && <div className="truncate text-xs text-muted-foreground">{note}</div>}
    </div>
  );
}

/** The first letters of a name (or of an email's name part), for the round badge beside a visitor. */
export function initials(name: string | null, email: string | null): string {
  const from = (name ?? "").trim() || (email ?? "").split("@")[0].replace(/[._-]+/g, " ");
  const parts = from.split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}

function Avatar({ name, email }: { name: string | null; email: string | null }) {
  return <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold text-muted-foreground" aria-hidden>{email || name ? initials(name, email) : "?"}</span>;
}

/**
 * Visits per day. One series, so no legend. Bars keep a sensible width however
 * few days have visits (two visits used to draw two slabs), the busiest day is
 * labelled, and each bar's day and count are on its title.
 */
function DayBars({ days }: { days: RoomPerformanceData["days"] }) {
  const max = Math.max(1, ...days.map((d) => d.visits));
  const label = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const mid = days[Math.floor(days.length / 2)];
  return (
    <div className="rounded-md border px-4 pb-3 pt-4">
      <div className="relative">
        <div className="absolute inset-x-0 top-0 border-t border-dashed" aria-hidden />
        <span className="absolute -top-2 right-0 bg-background pl-1.5 text-[11px] tabular-nums text-muted-foreground">{max} {max === 1 ? "visit" : "visits"}</span>
        <div className="flex h-20 items-end gap-[3px] border-b" role="img" aria-label={`Visits per day over the last ${days.length} days`}>
          {days.map((d) => (
            <div key={d.date} className="flex h-full flex-1 items-end justify-center" title={`${label(d.date)}: ${d.visits} visit${d.visits === 1 ? "" : "s"}`}>
              {d.visits > 0 && <div className="w-full max-w-[14px] rounded-t-sm bg-indigo-500" style={{ height: `${Math.max(10, (d.visits / max) * 100)}%` }} />}
            </div>
          ))}
        </div>
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-muted-foreground">
        <span>{label(days[0].date)}</span>
        {days.length > 10 && <span>{label(mid.date)}</span>}
        <span>Today</span>
      </div>
    </div>
  );
}

function PersonRow({ p, stage }: { p: PersonStat; stage?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <li data-room-perf-person={p.email}>
      <button type="button" className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/40" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <Avatar name={p.name} email={p.email} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{p.name || p.email}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {p.visits} visit{p.visits === 1 ? "" : "s"} · {fmtDuration(p.seconds)} · last {fmtWhen(p.lastAt).toLowerCase()}
          </span>
        </span>
        {open ? <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />}
      </button>
      {open && (
        <ul className="space-y-1 border-t bg-muted/20 px-3 py-2.5 pl-[52px] text-sm">
          {p.name && <li className="text-xs text-muted-foreground">{p.email}</li>}
          {p.modules.map((m) => (
            <li key={m.module} className="flex justify-between gap-4">
              <span>{sectionLabel(m.module, stage)}</span>
              <span className="tabular-nums text-muted-foreground">
                {m.opens} time{m.opens === 1 ? "" : "s"} · {fmtDuration(m.seconds)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** The people with access who are not among the visitors: the ones to chase. */
export function notVisited(invited: string[], people: { email: string }[]): string[] {
  const came = new Set(people.map((p) => p.email.trim().toLowerCase()));
  return [...new Set(invited.map((e) => e.trim().toLowerCase()).filter(Boolean))].filter((e) => !came.has(e)).sort();
}

export function RoomPerformance({ pageId, stage, invited = [], onRemind }: { pageId: number; /** "expansion" once the hub is past its rollout: the launch sections are then called Marketing. */ stage?: string; /** Everyone who has been given access, so those who have not come can be named. */ invited?: string[]; /** Take the rep to the reminder. */ onRemind?: () => void }) {
  const [allVisits, setAllVisits] = useState(false);
  const { data, isLoading } = useQuery({
    queryKey: ["page-room-performance", pageId],
    queryFn: async () => {
      const r = await fetch(`/api/lp/partner-rooms/${pageId}/performance`);
      return r.ok ? ((await r.json()) as RoomPerformanceData) : null;
    },
  });
  if (isLoading) return <Skeleton className="h-40 w-full" />;
  if (!data) return <p className="text-sm text-muted-foreground">Could not load how this workspace is doing.</p>;
  const maxOpens = Math.max(1, ...data.modules.map((m) => m.opens));
  const recent = allVisits ? data.recent : data.recent.slice(0, 5);
  const missing = notVisited(invited, data.people);
  const quiet = missing.length > 0 && (
    <section className="space-y-2" data-room-perf-missing>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">
          Invited, but hasn’t visited <span className="font-normal text-muted-foreground">· {missing.length} in the last {data.windowDays} days</span>
        </h4>
        {onRemind && <button type="button" className="rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-muted/50" onClick={onRemind}>Send a reminder</button>}
      </div>
      <ul className="flex flex-wrap gap-1.5">
        {missing.slice(0, 30).map((e) => (
          <li key={e} className="rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground">{e}</li>
        ))}
        {missing.length > 30 && <li className="px-1 py-0.5 text-xs text-muted-foreground">and {missing.length - 30} more</li>}
      </ul>
    </section>
  );
  return (
    <div className="space-y-5" data-room-performance>
      <div className="grid grid-cols-2 divide-x divide-y rounded-md border sm:grid-cols-4 sm:divide-y-0 [&>*:nth-child(2n+1)]:border-l-0 sm:[&>*:nth-child(2n+1)]:border-l sm:[&>*:first-child]:border-l-0">
        <Stat label="Last visit" value={fmtWhen(data.lastAt)} />
        <Stat label={`Visits, last ${data.windowDays} days`} value={String(data.visits)} />
        <Stat label="People" value={String(data.named)} note={data.anonymous ? `plus ${data.anonymous} not signed in` : undefined} />
        <Stat label="Time in the workspace" value={data.seconds ? fmtDuration(data.seconds) : "None yet"} />
      </div>

      {data.visits === 0 ? (
        <p className="rounded-md border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          {data.trackedSince
            ? `Nobody from the customer has opened the workspace in the last ${data.windowDays} days.`
            : data.pageViews
              ? `The page was opened ${data.pageViews} time${data.pageViews === 1 ? "" : "s"} in the last ${data.windowDays} days, before visits were recorded by person and section. New visits will show here.`
              : "Nobody from the customer has opened the workspace yet. Visits show here as soon as they do. Your own team's visits are never counted."}
        </p>
      ) : null}
      {data.visits === 0 ? (
        quiet || null
      ) : (
        <>
          <section className="space-y-2">
            <h4 className="text-sm font-semibold">Visits per day</h4>
            <DayBars days={data.days} />
          </section>

          <div className="grid gap-5 lg:grid-cols-2">
            <section className="space-y-2">
              <h4 className="text-sm font-semibold">Who visited</h4>
              {data.people.length === 0 ? (
                <p className="rounded-md border border-dashed px-3 py-4 text-sm text-muted-foreground">Nobody has signed in with their email yet, so visitors can’t be named.</p>
              ) : (
                <ul className="divide-y rounded-md border">
                  {data.people.map((p) => (
                    <PersonRow key={p.email} p={p} stage={stage} />
                  ))}
                </ul>
              )}
            </section>

            <section className="space-y-2">
              <h4 className="text-sm font-semibold">What they looked at</h4>
              <ul className="rounded-md border px-3 py-1.5">
                {data.modules.map((m) => (
                  <li key={m.module} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 py-1.5 text-sm" data-room-perf-section={m.module}>
                    <span className="truncate">{sectionLabel(m.module, stage)}</span>
                    <span className="h-1.5 rounded-full bg-muted" aria-hidden>
                      <span className="block h-full rounded-full bg-indigo-500" style={{ width: `${Math.max(4, (m.opens / maxOpens) * 100)}%` }} />
                    </span>
                    <span className="whitespace-nowrap text-right text-xs tabular-nums text-muted-foreground">
                      {m.opens} {m.opens === 1 ? "open" : "opens"} · {fmtDuration(m.seconds)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          {quiet}

          <section className="space-y-2">
            <h4 className="text-sm font-semibold">Recent visits</h4>
            <ul className="divide-y rounded-md border text-sm">
              {recent.map((v, i) => (
                <li key={`${v.startedAt}-${i}`} className="flex items-start gap-3 px-3 py-2.5">
                  <Avatar name={v.name} email={v.email} />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-baseline justify-between gap-x-4">
                      <span className="font-medium">{v.name || v.email || "Someone not signed in"}</span>
                      <span className="text-xs text-muted-foreground">
                        {fmtWhen(v.startedAt)} · {fmtDuration(v.seconds)}
                      </span>
                    </span>
                    <span className="mt-1 flex flex-wrap gap-1">
                      {v.modules.map((k, j) => (
                        <span key={`${k}-${j}`} className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{sectionLabel(k, stage)}</span>
                      ))}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
            {data.recent.length > 5 && (
              <button type="button" className="text-xs font-medium text-muted-foreground underline-offset-2 hover:underline" onClick={() => setAllVisits((v) => !v)}>
                {allVisits ? "Show fewer" : `Show all ${data.recent.length}`}
              </button>
            )}
          </section>
        </>
      )}
      <p className="text-xs text-muted-foreground">
        Your own team’s visits are never counted.
        {data.trackedSince ? ` Visits by person and section have been recorded since ${new Date(data.trackedSince).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}.` : ""}
      </p>
    </div>
  );
}
