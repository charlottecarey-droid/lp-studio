import { createContext, useContext, useEffect, useRef, useState } from "react";
import { CheckSwitch } from "./CheckSwitch";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, Download, DoorOpen, RotateCcw, Search, Trash2, Upload, UserCheck, UserX, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/context/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { PdfUploadButton } from "@/components/PdfUploadButton";
import { GiftToggle, RoomInviteSection, ViewAsButton, type HubGifts } from "./RoomInvite";
import { RoomPerformance, fmtWhen, sectionLabel, type RoomPerformanceData } from "./RoomPerformance";
import { RoomGoalsSection, type HubGoals } from "./RoomGoals";
import { RoomPlanSection, type HubPlan, type PlanGroup } from "./RoomPlanSection";
import type { HubCover } from "./RoomCover";
import { rolloutPace } from "@/lib/room-pace";
import { RoomPractices } from "./RoomPractices";
import { RoomSetupChecklist, type HubSetupItem } from "./RoomSetup";
import { RoomAccountSettings, RoomTeamSettings, UnsavedSettings, accountHint, teamHint } from "./RoomAccountSettings";
import { RoomContentEditor, roomContentKey } from "./RoomContent";
import type { RoomContentPart } from "@/pages/builder/property-panels/RoomWorkspacePanel";
import type { RoomAccountGroup, RoomAccountProps, RoomTeamProps } from "./RoomAccountEditor";
import type { RoomTeamGroup } from "@/blocks/BlockRoomWorkspace";
import { RoomStagePrompt, RoomStageSection, STAGE_LABEL, type HubStage } from "./RoomStage";
import { OutreachSetting, RoomPlays } from "./RoomPlays";
import { RoomLinksSection, type HubLink } from "./RoomLinks";
import { RoomPlanQueueSection, planQueueHint, type PlanQueueItem } from "./RoomPlanQueue";
import { RoomReminderSection } from "./RoomReminder";
import { RoomSlackPreview } from "./RoomSlackPreview";
import { ROLLOUT_VIEWS, WIDE_VIEWS, hubNav, hubViewForSetup, hubViewFrom, isHubView, searchHub, type HubNavGroup, type HubView } from "./room-nav";
import { ROOM_OVERVIEW_SECTIONS, roomMarketingNames, type RoomOverviewSection } from "@/blocks/BlockRoomWorkspace";

/**
 * Partner room — the team's side of a room page (a page whose plan has tasks
 * visitors can complete): who is allowed to act, what the customer has done,
 * and the files they uploaded. Uploaded files are downloadable ONLY here.
 * Reads GET /api/lp/partner-rooms/:pageId and renders nothing for a page
 * that is not a room.
 */
interface RoomDetail {
  isRoom: boolean;
  /** The mutual action plan (Settings › Mutual action plan). */
  plan?: HubPlan | null;
  settings: { allowedDomains: string[]; slackChannelId: string | null; sfdcAccountId?: string | null; asanaProjectGid?: string | null };
  practices?: { total: number; byStage: Record<string, number>; regions: string[]; byWave?: { wave: string; total: number }[] };
  /** The waves the customer's hub is limited to; none = every practice. */
  customerWaves?: string[];
  digest?: { enabled: boolean; recipients: string[]; slackChannelId?: string | null; lastSentAt: string | null };
  sheet?: { id: string | null; tab: string | null; syncedAt: string | null; note: string | null; filterColumn?: string | null; filterValue?: string | null };
  revopsSlackMention?: string | null;
  /** Post to Slack when someone from the customer opens the hub. */
  visitAlert?: boolean;
  /** Welcome gifts: on for the hub or not, who they are off for, and who accepted theirs. */
  gifts?: HubGifts;
  /** How the hub tells the team about activity, and who an email goes to (null = no account owner we can match). */
  notify?: { via: "slack" | "email" | "both"; owner: string | null };
  /** Who a reminder can go to, and when the last one went. */
  reminder?: { lastAt: string | null; people: string[] };
  calendar?: { id: string | null; syncedAt: string | null; note: string | null; connection?: { googleEmail: string; status: string; mine: boolean } | null };
  events?: RoomEventRow[];
  /** The hub's goals as stored on the page (workspace hubs only). */
  goals?: HubGoals | null;
  /** The hub's cover text and style as stored on the page (workspace hubs only). */
  cover?: HubCover | null;
  /** The hub's account settings and team list, as stored on the page. */
  account?: Partial<RoomAccountProps> | null;
  team?: RoomTeamProps | null;
  /** Parts of the hub's Overview that are switched off (workspace hubs only). */
  overviewHidden?: RoomOverviewSection[] | null;
  /** The hub's Important links as stored on the page (workspace hubs only). */
  links?: HubLink[] | null;
  stage?: HubStage | null;
  kit?: { partnerName: string; partnerLogoUrl: string; heroImageUrl: string; partnerLogoScale?: number; brandLogoScale?: number; partnerLogoOriginal?: boolean; signupUrl: string; /** False while the sign-up page is one of our pages and still a draft. */ signupPublished?: boolean; assets: { key: string; title: string; kind: string; hasFile: boolean; hidden: boolean; url?: string; madeFrom?: string; own?: boolean }[]; texts?: { title: string; description: string; body: string }[]; links?: { title: string; url: string }[]; automatic?: boolean } | null;
  engagement?: {
    assets: { key: string; title: string; kind: string; views: number; downloads: number; seconds: number; maxProgress: number; people: string[]; anonymous: number; lastAt: string }[];
    recent: { title: string; action: string; value: number | null; who: string | null; at: string }[];
  };
  tasks: { key: string; title: string; action: "check" | "upload"; done: boolean; hidden?: boolean; completedBy: string | null; completedAt: string | null }[];
  members: { id: number; email: string; status: "allowed" | "requested" | "denied"; updatedAt: string }[];
  isWorkspace?: boolean;
  /** False while the hub is a draft (the customer's link does not work yet). */
  published?: boolean;
  /** What is left before the hub can go to the customer. */
  setup?: HubSetupItem[];
  /** What the account team did to the hub lately, newest first. */
  activity?: { actor: string; action: string; at: string }[];
  /** The last weekly digest that went out. */
  lastDigest?: { subject: string; html: string; sentAt: string | null } | null;
  /** The marketing plan as a queue: what the customer said yes to, and whether marketing has it yet. */
  planQueue?: PlanQueueItem[];
  choices?: { key: string; title: string; options: string[]; value: string | null; chosenBy: string | null; chosenAt: string | null }[];
  contacts?: { id: number; name: string; role: string | null; email: string | null; addedBy: string; createdAt: string }[];
  wins?: { id: number; body: string; headline: string | null; side: string; by: string; createdAt: string; likes: number; comments: { id: number; body: string; by: string }[] }[];
  requests: { reply?: string; replyBy?: string; replyAt?: string | null; id: number; kind: string; subject: string; details: string | null; status: string; owner: string | null; due: string | null; requestedBy: string; createdAt: string; asanaTaskGid?: string | null }[];
  uploads: { id: number; taskKey: string; taskTitle: string; fileName: string; sizeBytes: number; uploadedBy: string; uploadedByEmail: string; createdAt: string }[];
}

interface RoomMinutesDraft {
  summary: string;
  decisions: string[];
  actions: { text: string; owner?: string; due?: string; done?: boolean }[];
}
interface RoomEventRow {
  id: number;
  title: string;
  startsAt: string;
  allDay: boolean;
  hidden: boolean;
  attendees: string | null;
  hasNotes: boolean;
  minutesStatus: "draft" | "published" | "dismissed" | null;
  minutes: RoomMinutesDraft | null;
}

/** "Send the roster | Levi | Feb 2" per line ↔ action items. A leading "x " marks one done. */
const actionsToText = (a: RoomMinutesDraft["actions"]) => a.map((x) => `${x.done ? "x " : ""}${[x.text, x.owner ?? "", x.due ?? ""].join(" | ").replace(/( \| )+$/, "")}`).join("\n");
const textToActions = (t: string): RoomMinutesDraft["actions"] =>
  t.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const done = /^x\s+/i.test(l);
    const [text, owner, due] = l.replace(/^x\s+/i, "").split("|").map((p) => p.trim());
    return { text: text ?? "", ...(owner ? { owner } : {}), ...(due ? { due } : {}), ...(done ? { done: true } : {}) };
  });

type SlackChannelOption = { id: string; name: string; isMember?: boolean };
const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const fmtSize = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / (1024 * 1024)).toFixed(1)} MB`);

async function send(url: string, method: string, body?: unknown): Promise<string | null> {
  const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (r.ok) return null;
  try {
    const j = (await r.json()) as { error?: string };
    return j.error ?? "Something went wrong";
  } catch {
    return "Something went wrong";
  }
}

type PracticeSource = "sheet" | "salesforce" | "paste";
const PRACTICE_COLUMNS = "name, region, wave, stage, training date, live date";

/**
 * Settings as a page: the sections are listed down the left and one shows at a
 * time. `active` is the section in view; each section says it exists so the
 * list only offers what this hub has. Null inside the pop-up, where the same
 * sections are rows that open on click.
 */
const SettingsNav = createContext<{ active: string; seen: (key: string) => void } | null>(null);

export const SETTINGS_SECTIONS: { key: string; label: string }[] = [
  { key: "account", label: "Account" },
  { key: "team", label: "Team" },
  { key: "access", label: "Access and invites" },
  { key: "goals", label: "Goals" },
  { key: "plan", label: "Mutual action plan" },
  { key: "stage", label: "Stage and waves" },
  { key: "overview", label: "Overview sections" },
  { key: "digest", label: "Weekly digest" },
  { key: "notify", label: "Notifications" },
];

/**
 * On the hub's own page every tab is a stack of flat white cards with a plain
 * header, so sections read apart at a glance without heavy chrome. False in the
 * pop-up, and inside a card, so nothing nests a card in a card.
 */
const PageCards = createContext(false);

const PAGE_CARD = "overflow-hidden rounded-2xl border border-border/70 bg-card shadow-[0_1px_3px_rgba(16,24,40,0.05)]";
/** A card's body (tighter under a header); a section component's own first heading gets the card-title size. */
const PAGE_CARD_BODY = "space-y-5 px-6 pb-6 pt-6 [header+&]:pt-4 [&>section>h4:first-child]:text-base [&>section>div:first-child>h4]:text-base [&>section>div:first-child>div:first-child>h4]:text-base";

/** A short status beside a card's title ("2 hidden", "On", a domain). */
function StatusChip({ children }: { children: React.ReactNode }) {
  return (
    <span className="max-w-full truncate rounded-md bg-muted px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground" data-room-settings-hint>
      {children}
    </span>
  );
}

function PageCardHead({ title, about, hint, actions }: { title: React.ReactNode; about?: React.ReactNode; hint?: string; actions?: React.ReactNode }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-6 pt-6 last:pb-6">
      <div className="min-w-0">
        <h3 className="flex items-center gap-2 text-base font-semibold leading-6 tracking-tight">
          {title}
          {hint && <StatusChip>{hint}</StatusChip>}
        </h3>
        {about && <p className="mt-1 text-sm text-muted-foreground">{about}</p>}
      </div>
      {actions && (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {actions}
        </div>
      )}
    </header>
  );
}

/**
 * One section of a tab. On the hub's page: a card, with a header strip when it
 * has a `title` (otherwise the section's own heading leads). In the pop-up: the
 * section as it always was, a heading over its content.
 */
function Panel({ title, about, hint, actions, nav, children, ...rest }: { title?: React.ReactNode; about?: React.ReactNode; hint?: string; actions?: React.ReactNode; /** The section of the hub's page this belongs to: drawn only while that section is open. */ nav?: string; children: React.ReactNode } & Record<`data-${string}`, string | boolean | undefined>) {
  const page = useContext(PageCards);
  const at = useContext(SettingsNav);
  if (at && nav && at.active !== nav) return null;
  if (page) {
    return (
      <section className={PAGE_CARD} {...rest}>
        {title && <PageCardHead title={title} about={about} hint={hint} actions={actions} />}
        {children ? (
          <PageCards.Provider value={false}>
            <div className={PAGE_CARD_BODY}>{children}</div>
          </PageCards.Provider>
        ) : null}
      </section>
    );
  }
  if (!title) return <>{children}</>;
  return (
    <section className="space-y-2" {...rest}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold">{title}{hint && <span className="font-normal text-muted-foreground"> · {hint}</span>}</h4>
          {about && <p className="text-sm text-muted-foreground">{about}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

/**
 * One part of the hub's content on the hub's page (the builder's own fields for it). Its editor is drawn the first
 * time its section is opened and then stays, so a draft survives a look at another section.
 */
function ContentFold({ nav, part, title, pageId }: { nav: string; part: RoomContentPart; title: string; pageId: number }) {
  const page = useContext(SettingsNav);
  const active = page?.active === nav;
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (active) setOpened(true);
  }, [active]);
  return (
    <Fold nav={nav} title={title} data-room-content-card={part}>
      {(opened || active) && <RoomContentEditor pageId={pageId} part={part} name={`${nav}:${part}`} />}
    </Fold>
  );
}

/** A settings group. In the pop-up it opens on click, so Settings reads as a short list; on the hub's page it is one part of the section named by `nav`. */
function Fold({ title, hint, about, defaultOpen = false, nav, children, ...rest }: { title: string; hint?: string; /** What the section is for, in a sentence (the hub's page shows it under the heading; `hint` is where it stands). */ about?: string; defaultOpen?: boolean; /** The Settings section this belongs to on the hub's page. */ nav?: string; children: React.ReactNode } & Record<`data-${string}`, string | boolean | undefined>) {
  const page = useContext(SettingsNav);
  const cards = useContext(PageCards);
  const seen = page?.seen;
  useEffect(() => {
    if (nav) seen?.(nav);
  }, [nav, seen]);
  if (page && nav) {
    return (
      <section hidden={page.active !== nav} className={PAGE_CARD} data-room-settings-card {...rest}>
        {/* The pop-up's one-line summary becomes a status chip only when it is short; a sentence there just restates the card. */}
        <PageCardHead title={title} about={hint && hint.length >= 32 ? hint : undefined} hint={hint && hint.length < 32 ? hint : undefined} />
        <PageCards.Provider value={false}>
          <div className={PAGE_CARD_BODY}>{children}</div>
        </PageCards.Provider>
      </section>
    );
  }
  if (cards) {
    // On the hub's page, outside Settings: a card that opens on click.
    return (
      <details className={`group ${PAGE_CARD}`} open={defaultOpen || undefined} {...rest}>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-6 py-5 transition-colors hover:bg-muted/30 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0">
            <span className="block text-base font-semibold leading-6 tracking-tight">{title}</span>
            {hint && <span className="mt-0.5 block truncate text-sm text-muted-foreground">{hint}</span>}
          </span>
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors group-hover:bg-muted">
            <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
          </span>
        </summary>
        <PageCards.Provider value={false}>
          <div className={`${PAGE_CARD_BODY} border-t border-border/60`}>{children}</div>
        </PageCards.Provider>
      </details>
    );
  }
  return (
    <details className="group rounded-md border" open={defaultOpen || undefined} {...rest}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2.5 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="block text-sm font-semibold">{title}</span>
          {hint && <span className="block truncate text-xs text-muted-foreground">{hint}</span>}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-3 border-t p-3">{children}</div>
    </details>
  );
}

/**
 * The Settings tab's frame. In the pop-up: a stack of rows. On the hub's page:
 * the list of sections on the left (a menu on a narrow screen), the chosen
 * section on the right at full width. A dot marks a section with a setup step
 * still to do.
 */
function SettingsShell({ page, children }: { page: boolean; children: React.ReactNode }) {
  // On the hub's page each section shows by itself (picked from the page's one list), so this is only spacing.
  return <div className={page ? "space-y-6" : "space-y-2"} data-room-settings={page ? "page" : ""}>{children}</div>;
}

/** The page's frame around everything, or nothing at all in the pop-up. */
function HubFrame({ shell, children }: { shell: Omit<Parameters<typeof HubShell>[0], "children"> | null; children: React.ReactNode }) {
  return shell ? <HubShell {...shell}>{children}</HubShell> : <>{children}</>;
}

/** What the hub's page lets a rep do to the hub as a whole. */
export interface HubActions {
  live: boolean;
  url?: string | null;
  busy: boolean;
  onPublish: (publish: boolean) => void;
  onCopy?: () => void;
  onArchive?: () => void;
}

const foldText = (v: string) => v.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/**
 * The hub's page: one list of every section down the left, with a search over
 * every setting above it, and the chosen section on the right. Picking a search
 * result opens its section and brings the setting itself into view.
 */
function HubShell({ view, onPick, groups, available, counts, todo, unsaved, savedAt, children }: { view: HubView; onPick: (v: HubView) => void; groups: HubNavGroup[]; available: (v: HubView) => boolean; /** A number beside a section (things waiting there). */ counts: Partial<Record<HubView, number>>; /** Sections with a setup step still to do. */ todo: Set<string>; /** Sections with edits not saved yet. */ unsaved: Set<string>; savedAt: number; children: React.ReactNode }) {
  const [q, setQ] = useState("");
  const content = useRef<HTMLDivElement>(null);
  const shown = groups.map((g) => ({ ...g, items: g.items.filter((i) => available(i.key)) })).filter((g) => g.items.length > 0);
  const labelOf = (v: HubView) => groups.flatMap((g) => g.items).find((i) => i.key === v)?.label ?? v;
  const results = searchHub(q, available, labelOf);
  const go = (v: HubView, find?: string) => {
    onPick(v);
    setQ("");
    if (!find || find === labelOf(v)) return void window.scrollTo({ top: 0 });
    // The section is drawn on the next paint (some load first): look for the setting by its label, a few times.
    const want = foldText(find);
    const look = (tries: number) => {
      let best: HTMLElement | null = null;
      for (const el of content.current?.querySelectorAll<HTMLElement>("h3,h4,label,summary,button,span,div,p") ?? []) {
        const text = el.textContent ?? "";
        if (text.length > 160 || !foldText(text).startsWith(want) || el.closest("[hidden]")) continue;
        if (!best || text.length < (best.textContent ?? "").length) best = el;
      }
      if (!best) return void (tries > 0 && setTimeout(() => look(tries - 1), 150));
      const found = best;
      found.scrollIntoView({ block: "center", behavior: "smooth" });
      found.setAttribute("data-hub-found", "");
      setTimeout(() => found.removeAttribute("data-hub-found"), 2600);
    };
    setTimeout(() => look(6), 60);
  };
  return (
    <div className="grid gap-x-8 gap-y-5 md:grid-cols-[224px_minmax(0,1fr)]" data-hub-shell>
      <style>{`[data-hub-found]{outline:2px solid hsl(var(--ring));outline-offset:4px;border-radius:6px;transition:outline-color .2s}`}</style>
      <nav aria-label="Workspace sections" className="space-y-4 md:sticky md:top-[73px] md:max-h-[calc(100vh-89px)] md:self-start md:overflow-y-auto md:pb-4 md:pr-1 [scrollbar-width:thin]" data-hub-nav>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && results[0]) go(results[0].view, results[0].label);
              if (e.key === "Escape") setQ("");
            }}
            className="h-9 bg-card pl-8"
            aria-label="Search every setting in this workspace"
            data-hub-search
          />
        </div>
        {q.trim() ? (
          <div className="space-y-0.5" role="listbox" aria-label="Search results" data-hub-results>
            {results.length === 0 && <p className="px-3 py-2 text-sm text-muted-foreground">Nothing matches.</p>}
            {results.map((r) => (
              <button key={`${r.view}:${r.label}`} type="button" role="option" aria-selected={false} onClick={() => go(r.view, r.label)} className="block w-full rounded-lg px-3 py-2 text-left outline-none transition-colors hover:bg-card focus-visible:ring-2 focus-visible:ring-ring" data-hub-result={r.view}>
                <span className="block truncate text-sm font-medium">{r.label}</span>
                {r.section !== r.label && <span className="block truncate text-xs text-muted-foreground">{r.section}</span>}
              </button>
            ))}
          </div>
        ) : (
          <>
            <select className="h-9 w-full rounded-md border bg-background px-2 text-sm md:hidden" value={view} onChange={(e) => go(e.target.value as HubView)} aria-label="Workspace section">
              {shown.map((g) => (
                <optgroup key={g.title} label={g.title}>
                  {g.items.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                </optgroup>
              ))}
            </select>
            <div className="hidden md:block">
              {shown.map((g, gi) => (
                <div key={g.title} className={`space-y-0.5 ${gi > 0 ? "mt-5 border-t pt-4" : ""}`}>
                  <p className="px-3 pb-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-foreground/70" data-hub-nav-heading>{g.title}</p>
                  {g.items.map((x) => (
                    <button
                      key={x.key}
                      type="button"
                      onClick={() => go(x.key)}
                      aria-current={view === x.key ? "page" : undefined}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-1.5 text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${view === x.key ? "bg-card font-medium text-foreground shadow-[0_1px_3px_rgba(16,24,40,0.08)] ring-1 ring-border/70" : "text-muted-foreground hover:bg-card/60 hover:text-foreground"}`}
                      data-hub-nav-item={x.key}
                    >
                      <span className="min-w-0 truncate">{x.label}</span>
                      {unsaved.has(x.key) ? (
                        <span className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800" data-hub-unsaved={x.key}>Unsaved</span>
                      ) : (counts[x.key] ?? 0) > 0 ? (
                        <span className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-amber-800" data-hub-count={x.key}>{counts[x.key]}</span>
                      ) : (
                        todo.has(x.key) && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" title="A setup step is still to do here" aria-label="Setup step to do" />
                      )}
                    </button>
                  ))}
                </div>
              ))}
              <a href="/settings/partnerships" className="mt-5 block border-t px-3 pt-3 text-sm text-muted-foreground hover:text-foreground" data-hub-all-settings>Settings for all workspaces</a>
            </div>
          </>
        )}
        {savedAt > 0 && (
          <p className="flex items-center gap-1 px-3 text-xs font-medium text-emerald-700" role="status" data-room-saved>
            <Check className="h-3.5 w-3.5" /> Saved
          </p>
        )}
      </nav>
      <div ref={content} className={`min-w-0 space-y-6 ${WIDE_VIEWS.has(view) ? "" : "max-w-3xl"}`} data-hub-content={view}>
        {children}
      </div>
    </div>
  );
}

export type RoomPanelTab = "performance" | "plays" | "goals" | "activity" | "kit" | "practices" | "calendar" | "settings";
/** A file the Room panel just put in the launch kit. The builder applies it to its own copy of the page too, so its next save keeps it. */
/** A link added to the launch kit from the Room panel (the practice microsite). */
export interface RoomKitLinkChange {
  key: string;
  title: string;
  description: string;
  url: string;
}

export interface RoomKitAssetChange { key: string; kind: "pdf" | "image"; title: string; description?: string; fileUrl: string; /** What a generated file was made from; absent for an upload. */ madeFrom?: string; /** The team's own file, which nothing generated replaces. */ own?: boolean; /** The team's own file was taken out again. */ removed?: boolean }

export function PageRoomPanel({ pageId, onKitAssets, onKitLink, onGoals, onPlan, onProps, onOverview, onLinks, onStage, initialTab = "activity", embedded = false, only = false, layout, initialSection, initialView, onView, hub, onNavigate, onArchive }: { /** Pop-up: show just the opening tab, with no way to the others (the builder keeps only the kit's files; the rest is on the hub's page). */ only?: boolean; /** The section to open on (page layout); otherwise worked out from the old tab and section. */ initialView?: HubView; /** The section in view changed (page layout): lets the page keep its address in step. */ onView?: (view: HubView) => void; /** Publishing, sharing and archiving, done by the page that holds this (page layout). */ hub?: HubActions; /** "page": the hub's own full page (header buttons live in the page, Settings gets a left-hand list). */ layout?: "page"; /** Retire the hub (page layout): shown at the foot of the Settings list. */ onArchive?: () => void; /** The Settings section to open on (page layout). */ initialSection?: string; /** The tab (and Settings section) in view changed: lets the page keep its address in step. */ onNavigate?: (tab: RoomPanelTab, section: string) => void; pageId: number; onKitAssets?: (assets: RoomKitAssetChange[]) => void; /** Goals were saved on the page: lets an open builder update its own copy. */ onGoals?: (goals: HubGoals) => void; /** The action plan was saved on the page: lets an open builder update its own copy. */ onPlan?: (groups: PlanGroup[]) => void; /** The cover was saved on the page: the builder keeps its copy the same. */ onProps?: (patch: Record<string, unknown>) => void; /** Overview sections were shown or hidden on the page: the builder keeps its copy the same. */ onOverview?: (hidden: RoomOverviewSection[]) => void; /** Important links were changed on the page: the builder keeps its copy the same. */ onLinks?: (links: HubLink[]) => void; /** The stage, waves or timeline were saved on the page: lets an open builder update its own copy. */ onStage?: (stage: HubStage) => void; /** The practice microsite was linked in the launch kit: lets an open builder add it to its own copy. */ onKitLink?: (link: RoomKitLinkChange) => void; initialTab?: RoomPanelTab; /** Inside a pop-up that already names the hub: no card frame, title or intro. */ embedded?: boolean }) {
  // Plays used to be a tab of their own; they are part of To do now, so an old link to them lands there.
  // Goals are set once and rarely touched: they live in Settings now, so an old link to them lands there with Goals open.
  const [tab, setTab] = useState<RoomPanelTab>(initialTab === "plays" ? "activity" : initialTab === "goals" ? "settings" : initialTab);
  const qc = useQueryClient();
  const { hasPerm, user } = useAuth();
  const canOpenHub = hasPerm("sales_accounts") || !!user?.isAdmin;
  // One place that says a change took: beside the tabs, whether it was a switch that saves as you flip it or a form's button.
  const [savedAt, setSavedAt] = useState(0);
  const flashSaved = useRef(() => {
    const at = Date.now();
    setSavedAt(at);
    setTimeout(() => setSavedAt((cur) => (cur === at ? 0 : cur)), 2500);
  }).current;
  const [summaryBusy, setSummaryBusy] = useState(false);
  /** The setup step being worked on (publishing from the checklist). */
  const [setupBusy, setSetupBusy] = useState<string | null>(null);
  // The hub's page: Settings shows one section at a time, picked from a list.
  const isPage = layout === "page";
  const [section, setSection] = useState(initialSection && SETTINGS_SECTIONS.some((x) => x.key === initialSection) ? initialSection : initialTab === "goals" ? "goals" : "account");
  const sawSection = useRef((_key: string) => {}).current;
  // The hub's page: one list of sections, one in view at a time.
  const [viewState, setViewState] = useState<HubView>(initialView && isHubView(initialView) ? initialView : hubViewFrom(initialTab, initialSection));
  const setView = (v: HubView) => {
    setViewState(v);
    if (isPage) window.scrollTo({ top: 0 });
  };
  /** A change that failed, said beside the form it came from. */
  const [errAt, setErrAt] = useState<Record<string, string>>({});
  const [showHiddenSteps, setShowHiddenSteps] = useState(false);
  const [unsaved, setUnsaved] = useState<string[]>([]);
  const reportUnsaved = useRef((key: string, on: boolean) => setUnsaved((prev) => (on ? (prev.includes(key) ? prev : [...prev, key]) : prev.includes(key) ? prev.filter((k) => k !== key) : prev))).current;
  // The tabs stay in view while a long tab scrolls; picking another starts it from its top.
  const tabsTop = useRef<HTMLDivElement>(null);
  const pickTab = (t: RoomPanelTab) => {
    setTab(t);
    if (isPage && tabsTop.current && tabsTop.current.getBoundingClientRect().top < 57) window.scrollTo({ top: window.scrollY + tabsTop.current.getBoundingClientRect().top - 57 });
  };
  useEffect(() => {
    onNavigate?.(tab, section);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, section]);
  useEffect(() => {
    if (isPage) onView?.(viewState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewState]);
  const { data, isLoading } = useQuery({
    queryKey: ["page-room", pageId],
    queryFn: async () => {
      const r = await fetch(`/api/lp/partner-rooms/${pageId}`);
      if (!r.ok) return null;
      return (await r.json()) as RoomDetail;
    },
  });
  const [domains, setDomains] = useState("");
  const [channel, setChannel] = useState("");
  const [sfdcId, setSfdcId] = useState("");
  const [asanaProject, setAsanaProject] = useState("");
  const [csv, setCsv] = useState("");
  const [fromCustomer, setFromCustomer] = useState(false);
  const [source, setSource] = useState<PracticeSource>("sheet");
  const [note, setNote] = useState("");
  const [sheetUrl, setSheetUrl] = useState("");
  const [sheetTab, setSheetTab] = useState("");
  const [filterCol, setFilterCol] = useState("");
  const [filterVal, setFilterVal] = useState("");
  const [revopsMention, setRevopsMention] = useState("");
  const [notifyVia, setNotifyVia] = useState<"slack" | "email" | "both">("slack");
  // The workspace's Slack channels, so a rep picks one by name instead of pasting an ID. Empty = Slack isn't connected.
  const loadSlackChannels = async (fresh = false) => {
    const r = await fetch(`/api/sales/slack/channels${fresh ? "?refresh=1" : ""}`);
    if (!r.ok) return [] as SlackChannelOption[];
    const j = (await r.json().catch(() => ({}))) as { channels?: SlackChannelOption[] };
    return Array.isArray(j.channels) ? j.channels : [];
  };
  const { data: slackChannels } = useQuery({ queryKey: ["slack-channels"], staleTime: 5 * 60_000, queryFn: () => loadSlackChannels() });
  const [slackChecking, setSlackChecking] = useState(false);
  // After the rep invites the app in Slack: read the channels again, past the server's hour-long cache.
  const recheckSlack = async () => {
    setSlackChecking(true);
    try {
      qc.setQueryData(["slack-channels"], await loadSlackChannels(true));
    } finally {
      setSlackChecking(false);
    }
  };
  const [digestOn, setDigestOn] = useState(false);
  const [digestTo, setDigestTo] = useState("");
  // A Slack channel shared with the customer: it gets the customer's version of the digest, apart from the team's channel.
  const [digestChannel, setDigestChannel] = useState("");
  const [lastShown, setLastShown] = useState(false);
  const [preview, setPreview] = useState<{ subject: string; html: string; recipients: string[]; slackText: string; slackHeader?: string; slackContext?: string; customerSlackChannelId?: string | null; customerSlackText?: string; customerSlackHeader?: string; customerSlackContext?: string; empty: boolean } | null>(null);
  const [digestNote, setDigestNote] = useState("");
  const [compare, setCompare] = useState<{ uploadId: number; fileName: string; practices: { uploaded: number; inRoom: number; matched: number; missingFromRoom: string[]; notOnUpload: string[]; sheet: string } | null; doctors: { count: number; sheet: string } | null } | null>(null);
  const [revops, setRevops] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<"" | "access" | "notify" | "connections">("");
  const [openNote, setOpenNote] = useState("");

  // What each form field last took from the server. When the hub is read again (after any save on the page), a
  // field the rep has not touched follows the server; one they are part-way through typing is left alone.
  const synced = useRef<Record<string, unknown>>({});
  /** The form just saved these fields: the next read replaces what was typed with what was stored. */
  const adopt = (fields: Record<string, unknown>) => Object.assign(synced.current, fields);
  useEffect(() => {
    if (!data) return;
    const take = <T,>(key: string, next: T, set: React.Dispatch<React.SetStateAction<T>>) => {
      const first = !(key in synced.current);
      const prev = synced.current[key];
      synced.current[key] = next;
      set((cur) => (first || cur === prev ? next : cur));
    };
    take("domains", data.settings.allowedDomains.join(", "), setDomains);
    take("channel", data.settings.slackChannelId ?? "", setChannel);
    take("sfdcId", data.settings.sfdcAccountId ?? "", setSfdcId);
    take("asanaProject", data.settings.asanaProjectGid ?? "", setAsanaProject);
    take("sheetUrl", data.sheet?.id ? `https://docs.google.com/spreadsheets/d/${data.sheet.id}` : "", setSheetUrl);
    take("sheetTab", data.sheet?.tab ?? "", setSheetTab);
    take("filterCol", data.sheet?.filterColumn ?? "", setFilterCol);
    take("filterVal", data.sheet?.filterValue ?? "", setFilterVal);
    take("revopsMention", data.revopsSlackMention ?? "", setRevopsMention);
    take<"slack" | "email" | "both">("notifyVia", data.notify?.via ?? "slack", setNotifyVia);
    take("digestOn", !!data.digest?.enabled, setDigestOn);
    take("digestTo", (data.digest?.recipients ?? []).join(", "), setDigestTo);
    take("digestChannel", data.digest?.slackChannelId ?? "", setDigestChannel);
  }, [data]);

  if (isLoading) return <Skeleton className="h-24 w-full" />;
  if (!data || !data.isRoom) return null;

  const base = `/api/lp/partner-rooms/${pageId}`;
  // The hub page's content editors read the same page, so they are told too.
  const refresh = async () => {
    await Promise.all([qc.invalidateQueries({ queryKey: ["page-room", pageId] }), qc.invalidateQueries({ queryKey: roomContentKey(pageId) })]);
  };
  const run = async (p: Promise<string | null>) => {
    setSaved("");
    const err = await p;
    setError(err ?? "");
    if (!err) {
      await refresh();
      flashSaved();
    }
    return !err;
  };

  // Each form saves only its own fields, and says so (or says what went wrong) beside its own button.
  const SETTINGS_BODY = {
    access: () => ({ allowedDomains: domains.split(/[\s,]+/).map((d) => d.trim()).filter(Boolean) }),
    notify: () => ({ slackChannelId: channel.trim(), notifyVia }),
    connections: () => ({ sfdcAccountId: sfdcId.trim(), asanaProjectGid: asanaProject.trim(), revopsSlackMention: revopsMention.trim() }),
  };
  const saveSettings = async (...from: ("access" | "notify" | "connections")[]) => {
    setSaved("");
    const err = await send(`${base}/settings`, "PATCH", Object.assign({}, ...from.map((k) => SETTINGS_BODY[k]())));
    setErrAt((cur) => ({ ...cur, ...Object.fromEntries(from.map((k) => [k, err ?? ""])) }));
    if (err) return;
    if (from.includes("access")) adopt({ domains });
    if (from.includes("notify")) adopt({ channel, notifyVia });
    if (from.includes("connections")) adopt({ sfdcId, asanaProject, revopsMention });
    await refresh();
    flashSaved();
    setSaved(from[from.length - 1]);
  };
  const failed = (key: string) => errAt[key] && <span className="text-sm text-destructive" role="alert" data-room-error={key}>{errAt[key]}</span>;
  const post = async (url: string, body?: unknown): Promise<{ ok: boolean; json: Record<string, unknown> }> => {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
    const json = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    setError(r.ok ? "" : String(json.error ?? "Something went wrong"));
    return { ok: r.ok, json };
  };
  /** Save which sheet the practice list comes from ("" disconnects it), then read it. */
  const saveSheet = async (url: string) => {
    setNote("");
    const err = await send(`${base}/settings`, "PATCH", { practicesSheet: url, practicesSheetTab: sheetTab.trim(), practicesSheetFilterColumn: filterCol.trim(), practicesSheetFilterValue: filterVal.trim() });
    setError(err ?? "");
    if (err) return;
    adopt({ sheetUrl, sheetTab, filterCol, filterVal });
    if (url) {
      const r = await post(`${base}/practices/sync-sheet`);
      if (r.ok) setNote(String(r.json.note ?? "Sheet read."));
    } else setNote("Sheet disconnected. The practices already loaded stay.");
    await refresh();
  };
  const setMember = (email: string, status: "allowed" | "denied" | null) => run(send(`${base}/members`, "POST", { email, status }));

  const requests = data.members.filter((m) => m.status === "requested");
  const others = data.members.filter((m) => m.status !== "requested");
  // Welcome gifts: the whole hub ({ enabled }) or one person ({ email, off }).
  const setGifts = (body: { enabled?: boolean; email?: string; off?: boolean }) => run(send(`${base}/gifts`, "PUT", body));
  const onGift = (email: string, on: boolean) => void setGifts({ email, off: !on });
  // "View as": the hub as one of the customer's people sees it, opened from the team's own signed-in link (read only).
  const viewAs = async (email: string) => {
    setOpenNote("");
    setError("");
    const r = await fetch(`${base}/my-link?as=${encodeURIComponent(email)}`);
    const j = (await r.json().catch(() => ({}))) as { url?: string; error?: string };
    if (r.ok && j.url) window.open(j.url, "_blank", "noopener");
    else setError(j.error ?? "Could not open the workspace as them");
  };
  const openRequests = (data.requests ?? []).filter((q) => q.status !== "done");
  const doneRequests = (data.requests ?? []).filter((q) => q.status === "done");
  // What the To do tab is for: people asking to get in, programs to send to marketing, and requests nobody has picked up.
  const planToSend = (data.planQueue ?? []).filter((i) => i.state === "queued").length;
  const setupLeft = (data.setup ?? []).filter((i) => !i.done).length;
  // Everything open on To do, so the number on the tab matches what the tab shows: setup steps, people asking to get in,
  // programs to send to marketing, and requests nobody has picked up.
  const newRequests = openRequests.filter((q) => q.status === "new").length;
  const needsYou = setupLeft + requests.length + planToSend + newRequests;
  // "Launch kit" during the rollout, "Marketing" once the hub is past it.
  const kitNames = roomMarketingNames(data.stage?.stage);
  const goalAgreed = !!data.tasks.find((x) => x.key === "goals-agreed")?.done;
  const allowedPeople = others.filter((m) => m.status === "allowed").length;
  const noAccessYet = data.settings.allowedDomains.length === 0 && !data.members.some((m) => m.status === "allowed");

  // The hub's page: which sections this hub has, and the one in view.
  const ws = !!data.isWorkspace;
  const available = (v: HubView): boolean =>
    ({
      todo: true,
      requests: true,
      engagement: ws,
      cover: ws && !!data.account,
      sections: ws,
      overview: ws && !!data.overviewHidden,
      goals: ws && !!data.goals,
      plan: ws && !!data.plan,
      marketing: ws,
      kit: ws && !!(data.kit || data.links),
      practices: ws,
      calendar: ws,
      feed: ws,
      team: (ws && !!data.team) || (data.contacts ?? []).length > 0,
      access: true,
      invites: ws,
      gifts: ws && !!data.gifts?.hasStep,
      stage: ws && !!data.stage,
      digest: ws,
      notify: true,
      connections: ws,
      hub: !!hub,
    })[v];
  const view: HubView = available(viewState) ? viewState : "todo";
  // The blocks below were tabs once; on the page a section draws the ones it needs. Settings stay mounted so a
  // half-typed form survives a look at another section.
  const VIEW_TABS: Partial<Record<HubView, RoomPanelTab[]>> = { todo: ["activity"], marketing: ["activity"], engagement: ["performance"], kit: ["kit"], feed: ["kit"], practices: ["practices"], calendar: ["calendar"] };
  const on = (t: RoomPanelTab) => (isPage ? t === "settings" || (VIEW_TABS[view] ?? []).includes(t) : tab === t);
  // Forms typed into but not saved, so the list can say so beside their section.
  const dirty = [
    domains !== data.settings.allowedDomains.join(", ") && "access",
    (channel !== (data.settings.slackChannelId ?? "") || notifyVia !== (data.notify?.via ?? "slack")) && "notify",
    (sfdcId !== (data.settings.sfdcAccountId ?? "") || asanaProject !== (data.settings.asanaProjectGid ?? "") || revopsMention !== (data.revopsSlackMention ?? "")) && "connections",
    (digestOn !== !!data.digest?.enabled || digestTo !== (data.digest?.recipients ?? []).join(", ") || digestChannel !== (data.digest?.slackChannelId ?? "")) && "digest",
  ].filter(Boolean) as string[];

  // A setup step's button goes to where it is done: a tab, with the right Settings section opened and in view.
  const goSetup = async (item: HubSetupItem) => {
    if (item.where === "publish") {
      setSetupBusy(item.key);
      const r = await fetch(`/api/lp/partner-rooms/${pageId}/publish`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ publish: true }) });
      const j = (await r.json().catch(() => ({}))) as { error?: string; code?: string };
      setSetupBusy(null);
      if (!r.ok) return setError(j.code === "fact_flags_pending" ? "Some facts on the page need a review first. Open Edit content to check them." : (j.error ?? "Couldn't publish the workspace"));
      await Promise.all([refresh(), qc.invalidateQueries({ queryKey: ["partner-hub-setup", pageId] }), qc.invalidateQueries({ queryKey: ["partner-hubs"] })]);
      return;
    }
    // The sign-up page is its own page: open its editor, where it is published.
    if (item.href) return void window.open(item.href, "_blank", "noopener");
    if (isPage) return setView(hubViewForSetup(item.where));
    if (item.where === "kit" || item.where === "signup") return setTab("kit");
    setTab("settings");
    const fold = { account: "account", team: "team", notify: "notify", invite: "invite" }[item.where];
    // The section is drawn on the next paint; open it and bring it into view.
    setTimeout(() => {
      const el = document.querySelector<HTMLDetailsElement>(`[data-room-${fold}-fold]`);
      if (!el) return;
      el.open = true;
      el.scrollIntoView({ block: "start", behavior: "smooth" });
    }, 60);
  };

  // Files the customer sent. New ones (the last week) are work for To do; the whole list lives under Engagement.
  const recentUploads = data.uploads.filter((u) => Date.now() - new Date(u.createdAt).getTime() < 7 * 24 * 60 * 60 * 1000);
  const filesSection = (list: RoomDetail["uploads"], title: string) => (
        <section className="space-y-2" data-room-files>
          {title && <h4 className="text-sm font-semibold">{title} <span className="font-normal text-muted-foreground">· {list.length}</span></h4>}
          {(
            <div className="divide-y rounded-md border">
              {list.map((u) => (
                <div key={u.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{u.fileName}</p>
                    <p className="text-xs text-muted-foreground">{u.taskTitle} · {u.uploadedBy} · {fmtDate(u.createdAt)} · {fmtSize(u.sizeBytes)}</p>
                  </div>
                  <span className="flex gap-2">
                    {data.isWorkspace && /\.(xlsx|csv|tsv|txt)$/i.test(u.fileName) && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8"
                        onClick={async () => {
                          setRevops("");
                          const r = await post(`${base}/uploads/${u.id}/compare`);
                          if (r.ok) setCompare({ uploadId: u.id, ...(r.json as unknown as Omit<NonNullable<typeof compare>, "uploadId">) });
                        }}
                      >
                        Compare with practices
                      </Button>
                    )}
                    <Button asChild size="sm" variant="outline" className="h-8 gap-1">
                      <a href={`/api/lp/partner-rooms/uploads/${u.id}/download`}><Download className="h-3.5 w-3.5" /> Download</a>
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                      aria-label={`Delete ${u.fileName}`}
                      title="Delete this file"
                      data-room-upload-delete={u.id}
                      onClick={async () => {
                        const last = data.uploads.filter((x) => x.taskKey === u.taskKey).length === 1;
                        if (!window.confirm(`Delete “${u.fileName}”? This can’t be undone.${last ? ` “${u.taskTitle}” will be open again for the customer.` : ""}`)) return;
                        if (compare?.uploadId === u.id) setCompare(null);
                        await run(send(`${base}/uploads/${u.id}`, "DELETE"));
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
  );
  const comparePanel = compare && (
<section className={isPage ? "space-y-2" : "space-y-2 rounded-md border p-3"} data-testid="room-compare">
            <div className="flex items-start justify-between gap-2">
              <h4 className="text-sm font-semibold">Comparison: {compare.fileName}</h4>
              <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-muted-foreground" aria-label="Close comparison" onClick={() => setCompare(null)}><X className="h-4 w-4" /></Button>
            </div>
            {compare.practices ? (
              <>
                <p className="text-sm text-muted-foreground">
                  Their list ({compare.practices.sheet}) has {compare.practices.uploaded} practices; we hold {compare.practices.inRoom}. {compare.practices.matched} match.
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <p className="text-sm font-medium">On their list, not in ours ({compare.practices.missingFromRoom.length})</p>
                    <p className="text-xs text-muted-foreground">Salesforce is missing these.</p>
                    <ul className="mt-1 max-h-40 overflow-auto text-xs">{compare.practices.missingFromRoom.slice(0, 200).map((n) => <li key={n}>{n}</li>)}</ul>
                  </div>
                  <div>
                    <p className="text-sm font-medium">In ours, not on their list ({compare.practices.notOnUpload.length})</p>
                    <p className="text-xs text-muted-foreground">Closed, renamed, or not in the rollout.</p>
                    <ul className="mt-1 max-h-40 overflow-auto text-xs">{compare.practices.notOnUpload.slice(0, 200).map((n) => <li key={n}>{n}</li>)}</ul>
                  </div>
                </div>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">No practice column found in this file.</p>
            )}
            {compare.doctors && <p className="text-sm text-muted-foreground">The roster ({compare.doctors.sheet}) lists {compare.doctors.count} doctors. Doctors can't be compared yet: LP Studio has no doctor records to compare against.</p>}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="brand"
                disabled={!(compare.practices?.missingFromRoom.length || compare.doctors?.count)}
                onClick={async () => {
                  const r = await post(`${base}/revops-task`, { missing: compare.practices?.missingFromRoom ?? [], doctors: compare.practices ? 0 : compare.doctors?.count ?? 0, fileName: compare.fileName });
                  if (r.ok) setRevops(r.json.mentioned ? "Posted to the workspace’s Slack channel, with RevOps mentioned. It also rides in the weekly Slack digest until the gap closes." : "Posted to the workspace’s Slack channel. Nobody was mentioned: add who to mention for RevOps under Connections.");
                }}
              >
                Post to Slack for RevOps
              </Button>
              {!!compare.practices?.missingFromRoom.length && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const blob = new Blob([["practice name", ...compare.practices!.missingFromRoom.map((n) => `"${n.replace(/"/g, '""')}"`)].join("\n")], { type: "text/csv" });
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(blob);
                    a.download = "missing-from-salesforce.csv";
                    a.click();
                    URL.revokeObjectURL(a.href);
                  }}
                >
                  Download the missing list
                </Button>
              )}
              {revops && <span className="text-sm text-muted-foreground">{revops}</span>}
            </div>
          </section>
  );

  // A one-page summary of the hub to hand to a manager, made from what this page already shows.
  const downloadSummary = async () => {
    setSummaryBusy(true);
    try {
      const [{ buildHubSummaryPdf }, perf] = await Promise.all([
        import("@/lib/room-summary"),
        qc.fetchQuery({ queryKey: ["page-room-performance", pageId], queryFn: async () => { const r = await fetch(`/api/lp/partner-rooms/${pageId}/performance`); return r.ok ? ((await r.json()) as RoomPerformanceData) : null; } }).catch(() => null),
      ]);
      const by = data.practices?.byStage ?? {};
      const stageNow = data.stage?.stage ?? "rollout";
      const blob = await buildHubSummaryPdf({
        name: data.account?.partnerName || data.kit?.partnerName || "Partner Workspace",
        status: data.published === false ? "Draft" : "Live",
        stage: stageNow,
        day: data.stage?.day ?? null,
        rolloutDays: data.stage?.rolloutDays ?? 90,
        pace: pace?.line ?? null,
        practices: { total: data.practices?.total ?? 0, live: by.live ?? 0, trained: (by.trained ?? 0) + (by.live ?? 0), scheduling: (by.training_booked ?? 0) + (by.scheduling ?? 0), notStarted: by.not_started ?? 0 },
        goals: (data.goals?.items ?? []).filter((g) => !g.hidden).map((g) => ({ title: g.title, status: g.status, target: g.target, current: g.current })),
        engagement: perf ? { visits: perf.visits, people: perf.named, seconds: perf.seconds, lastAt: perf.lastAt, windowDays: perf.windowDays, top: perf.modules.map((m) => ({ label: sectionLabel(m.module, stageNow), opens: m.opens })) } : null,
        openRequests: openRequests.map((q) => ({ subject: q.subject, status: REQUEST_STATUS.find(([v]) => v === q.status)?.[1] ?? q.status })),
        waitingOnCustomer: [...data.tasks.filter((t) => !t.done).map((t) => t.title), ...(data.planQueue ?? []).filter((i) => i.state === "undecided").map((i) => `A decision on ${i.title}`)],
        today: new Date(),
      });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${(data.account?.partnerName || "partner-hub").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "")}-summary.pdf`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch {
      setError("Couldn’t make the summary. Try again.");
    } finally {
      setSummaryBusy(false);
    }
  };
  const summaryButton = (
    <Button size="sm" variant="outline" className="gap-1.5 bg-background" disabled={summaryBusy} onClick={() => void downloadSummary()} title="A one-page PDF for a manager or a business review: the rollout, goals, engagement and what is open">
      <Download className="h-3.5 w-3.5" /> {summaryBusy ? "Making it…" : "Download summary"}
    </Button>
  );
  // On the hub's page the rollout numbers sit where they inform (what to do, how it is going, the practices), not above Settings.
  const showRollout = !isPage || ROLLOUT_VIEWS.has(view);
  // Whether the rollout is where it should be today (during the rollout only).
  const pace =
    data.isWorkspace && data.stage?.stage === "rollout" && data.practices?.total
      ? rolloutPace({ live: data.practices.byStage.live ?? 0, total: data.practices.total, day: data.stage.day, rolloutDays: data.stage.rolloutDays, target: (data.goals?.items ?? []).find((g) => !g.hidden && g.metric === "practices_live")?.targetValue })
      : null;
  const rollout = (
    <>
        {pace && showRollout && (
          <p className={`flex items-center gap-2 text-sm font-medium ${pace.state === "behind" ? "text-amber-700" : pace.state === "on-track" ? "text-foreground" : "text-emerald-700"}`} data-room-pace={pace.state}>
            <span className={`h-2 w-2 rounded-full ${pace.state === "behind" ? "bg-amber-500" : "bg-emerald-500"}`} aria-hidden />
            {pace.line}
            <span className="font-normal text-muted-foreground">· target {pace.target} by day {data.stage!.rolloutDays}</span>
          </p>
        )}
        {/* How the partnership is going, on every tab: these numbers used to be a trip to the customer's Scorecard. */}
        {data.isWorkspace && !!data.practices?.total && showRollout && (
          <div className={`grid grid-cols-2 sm:grid-cols-4 ${isPage ? "gap-3" : "gap-2"}`} data-room-rollout-strip>
            {(
              [
                ["Live", data.practices.byStage.live ?? 0, `of ${data.practices.total} practices`],
                ["Trained", (data.practices.byStage.trained ?? 0) + (data.practices.byStage.live ?? 0), "trained or live"],
                ["Being scheduled", (data.practices.byStage.training_booked ?? 0) + (data.practices.byStage.scheduling ?? 0), "training booked or in progress"],
                ["Not started", data.practices.byStage.not_started ?? 0, data.stage?.day ? `Day ${data.stage.day} of ${data.stage.rolloutDays}` : ""],
              ] as [string, number, string][]
            ).map(([label, n, note]) => (
              <div key={label} className={isPage ? "rounded-2xl border border-border/70 bg-card px-5 py-4 shadow-[0_1px_3px_rgba(16,24,40,0.05)]" : "rounded-md border px-3 py-2"}>
                <div className={isPage ? "text-[13px] font-medium text-muted-foreground" : "text-xs text-muted-foreground"}>{label}</div>
                <div className={isPage ? "mt-1 text-[28px] font-semibold leading-8 tracking-tight tabular-nums" : "text-xl font-semibold tabular-nums"}>{n}</div>
                {note && <div className="truncate text-xs text-muted-foreground">{note}</div>}
              </div>
            ))}
          </div>
        )}
        {data.isWorkspace && showRollout && (data.goals?.items ?? []).filter((g) => !g.hidden).length > 0 && (
          <p className="-mt-3 text-xs text-muted-foreground" data-room-goal-line>
            Goals:{" "}
            {(["on-track", "pending", "done"] as const)
              .map((st) => [st, data.goals!.items.filter((g) => !g.hidden && g.status === st)] as const)
              .filter(([, list]) => list.length > 0)
              .map(([st, list]) => (st === "pending" ? `${list.length === 1 ? "needs attention" : `${list.length} need attention`}: ${list.map((g) => g.title).join(", ")}` : `${list.length} ${st === "on-track" ? "on track" : "achieved"}`))
              .join(" · ")}
            {" · "}
            <button type="button" className="underline" onClick={() => { if (isPage) return setView("goals"); setTab("settings"); setSection("goals"); }}>Edit goals</button>
          </p>
        )}
    </>
  );
  // The account form. The pop-up shows it whole; the page shows each part under the section it belongs to.
  const accountPart = (groups: RoomAccountGroup[] | undefined, name: string) => (
    <RoomAccountSettings
      pageId={pageId}
      account={data.account!}
      team={(data.team?.team ?? []) as RoomTeamGroup[]}
      groups={groups}
      name={name}
      onSaved={async (patch) => {
        onProps?.(patch);
        await refresh();
        flashSaved();
      }}
    />
  );
  // On a page's analytics screen a hub is one card that leads to the hub's own page, where everything about it is done.
  if (!isPage && !embedded && ws && canOpenHub) {
    return (
      <Card data-testid="page-room-panel" data-room-compact>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-base font-semibold">
              <DoorOpen className="h-4 w-4 text-muted-foreground" />
              Partner Workspace
              <Badge variant="outline" className="font-normal">{data.published === false ? "Draft" : "Live"}</Badge>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              {[needsYou > 0 ? `${needsYou} to do` : "Nothing waiting on you", data.practices?.total ? `${data.practices.total} practices` : null, allowedPeople > 0 ? `${allowedPeople} ${allowedPeople === 1 ? "person has" : "people have"} access` : null].filter(Boolean).join(" · ")}
            </p>
          </div>
          <Button asChild size="sm" variant="brand">
            <a href={`/sales/partnerships/${pageId}`} data-room-open-page>Open workspace page</a>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card data-testid="page-room-panel" className={embedded || isPage ? "border-0 bg-transparent shadow-none" : undefined}>
      <CardHeader className={isPage ? "hidden" : embedded ? "space-y-1 p-0 pb-4" : "space-y-1"}>
        {!embedded && (
          <>
            <CardTitle className="text-base flex items-center gap-2">
              <DoorOpen className="w-4 h-4 text-muted-foreground" />
              Workspace
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              What the customer has done and sent, and who has access.
            </p>
          </>
        )}
        {data.isWorkspace && !isPage && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-room-open-as-me
              onClick={async () => {
                setOpenNote("");
                const r = await fetch(`${base}/my-link`);
                const j = (await r.json().catch(() => ({}))) as { url?: string; error?: string };
                if (r.ok && j.url) window.open(j.url, "_blank", "noopener");
                else setOpenNote(j.error ?? "Could not make your link");
              }}
            >
              Open the workspace as me
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              title="Opens the workspace without anything that is your team's only"
              data-room-open-as-customer
              onClick={async () => {
                setOpenNote("");
                const r = await fetch(`${base}/my-link?as=customer`);
                const j = (await r.json().catch(() => ({}))) as { url?: string; error?: string };
                if (r.ok && j.url) window.open(j.url, "_blank", "noopener");
                else setOpenNote(j.error ?? "Could not make the link");
              }}
            >
              View as the customer
            </Button>
            {openNote && <span className="text-xs text-muted-foreground">{openNote}</span>}
          </div>
        )}
      </CardHeader>
      <CardContent className={embedded || isPage ? "space-y-6 p-0" : "space-y-6"}>
        <PageCards.Provider value={isPage}>
        <SettingsNav.Provider value={isPage ? { active: view, seen: sawSection } : null}>
        <HubFrame
          shell={
            isPage
              ? {
                  view,
                  onPick: setView,
                  groups: hubNav(kitNames.kit === "Marketing" ? "Marketing files" : "Launch kit"),
                  available,
                  counts: { todo: needsYou, calendar: (data.events ?? []).filter((e) => e.minutesStatus === "draft").length },
                  todo: new Set((data.setup ?? []).filter((i) => !i.done).map((i) => hubViewForSetup(i.where))),
                  unsaved: new Set([...unsaved.map((k) => (k.includes(":") ? k.split(":")[0] : ({ "access-rules": "access", "stage-dates": "stage" })[k] ?? k)), ...dirty]),
                  savedAt,
                }
              : null
          }
        >
        {data.isWorkspace && data.stage && (!isPage || ROLLOUT_VIEWS.has(view)) && (
          <RoomStagePrompt
            pageId={pageId}
            stage={data.stage}
            onSaved={async (st) => {
              onStage?.(st);
              await refresh();
            }}
          />
        )}
        {!isPage && rollout}
        <div ref={tabsTop} aria-hidden />
        {!isPage && !only && (
        <div
          className={`flex gap-1 border-b ${isPage ? "sticky top-[57px] z-20 -mx-1 flex-nowrap overflow-x-auto bg-background px-1 pt-2 [scrollbar-width:none]" : "flex-wrap"}`}
          role="tablist"
          aria-label="Workspace sections"
          onKeyDown={(e) => {
            // Left and right move between tabs, as tabs do everywhere else.
            if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
            const tabs = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
            const at = tabs.findIndex((t) => t === document.activeElement);
            const next = tabs[(at + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
            if (at < 0 || !next) return;
            e.preventDefault();
            next.focus();
            next.click();
          }}
        >
          {(
            [
              { id: "activity", label: "To do", count: needsYou },
              ...(data.isWorkspace ? [{ id: "performance", label: "Engagement", count: 0 }] : []),
              ...(data.isWorkspace ? [{ id: "kit", label: kitNames.module, count: 0 }] : []),
              ...(data.isWorkspace ? [{ id: "practices" as const, label: "Practices", count: 0 }] : []),
              ...(data.isWorkspace ? [{ id: "calendar", label: "Calendar", count: (data.events ?? []).filter((e) => e.minutesStatus === "draft").length }] : []),
              { id: "settings", label: "Settings", count: 0 },
            ] as { id: RoomPanelTab; label: string; count: number }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => pickTab(t.id)}
              className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2 text-sm ${tab === t.id ? "border-foreground font-semibold" : "border-transparent text-muted-foreground hover:text-foreground"}`}
              data-room-tab={t.id}
            >
              {t.label}
              {t.count > 0 && <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">{t.count}</span>}
            </button>
          ))}
          {savedAt > 0 && (
            <span className="ml-auto flex items-center gap-1 self-center pr-1 text-xs font-medium text-emerald-700" role="status" data-room-saved>
              <Check className="h-3.5 w-3.5" /> Saved
            </span>
          )}
        </div>
        )}
        {error && (
          <p role="alert" className={`text-sm text-destructive ${isPage ? "sticky top-[65px] z-20 flex items-start justify-between gap-3 rounded-lg border border-destructive/30 bg-background px-3 py-2 shadow-sm" : ""}`} data-room-error>
            <span>{error}</span>
            {isPage && <button type="button" className="shrink-0 text-muted-foreground hover:text-foreground" aria-label="Dismiss" onClick={() => setError("")}><X className="h-4 w-4" /></button>}
          </p>
        )}
        {/* On the hub's page the numbers sit under the tabs, so the tabs never move as you switch. */}
        {isPage && rollout}
        {on("performance") && data.isWorkspace && !isPage && (
          <div className="flex flex-wrap items-center justify-between gap-2" data-room-summary>
            <p className="text-sm text-muted-foreground">How the customer is using the workspace, and what both sides have done.</p>
            {summaryButton}
          </div>
        )}
        {on("performance") && data.isWorkspace && (
          <Panel title={isPage ? "How they’re using the workspace" : undefined} about="Visits, people and the sections they open." actions={isPage ? summaryButton : undefined} data-room-summary={isPage || undefined}>
          <RoomPerformance
            pageId={pageId}
            stage={data.stage?.stage}
            invited={data.members.filter((m) => m.status === "allowed").map((m) => m.email)}
            onRemind={() => {
              if (isPage) setView("todo");
              else pickTab("activity");
              setTimeout(() => document.querySelector("[data-room-reminder]")?.scrollIntoView({ block: "center", behavior: "smooth" }), 80);
            }}
          />
          </Panel>
        )}
        {/* Everything the customer has done, in one place: what they opened, ticked off, sent and asked for. */}
        {on("performance") && (
          <div className={isPage ? "space-y-3" : "space-y-2"} data-room-engagement-history>
            {data.isWorkspace && (
              <Fold nav="engagement" title="Files and links they opened" hint={(data.engagement?.assets ?? []).length ? `${(data.engagement?.assets ?? []).length} opened in the last 90 days` : "Nothing opened yet"}>
                <EngagementSection engagement={data.engagement} kitName={kitNames.kit === "Marketing" ? "Marketing" : "the launch kit"} />
              </Fold>
            )}
              {data.tasks.length > 0 && (
                <Fold nav="engagement" title="Steps they have completed" hint={`${data.tasks.filter((t) => t.done).length} of ${data.tasks.length} steps`}>
                  {(() => {
                    const hide = (key: string, hidden: boolean) => run(send(`${base}/tasks/${encodeURIComponent(key)}/hidden`, "PUT", { hidden }));
                    const shown = data.tasks.filter((t) => !t.hidden);
                    const hidden = data.tasks.filter((t) => t.hidden);
                    const row = (t: (typeof data.tasks)[number]) => (
                      <div key={t.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2" data-room-step={t.key}>
                        <div className="min-w-0">
                          <p className={`text-sm font-medium ${t.hidden ? "text-muted-foreground" : ""}`}>{t.title}</p>
                          {t.done && <p className="text-xs text-muted-foreground">{[t.completedBy, fmtDate(t.completedAt)].filter(Boolean).join(" · ")}</p>}
                        </div>
                        <span className="flex items-center gap-2">
                          {t.done ? (
                            <>
                              <Badge variant="secondary" className="gap-1"><Check className="h-3 w-3" /> Done</Badge>
                              {!t.hidden && <Button size="sm" variant="ghost" className="h-8 gap-1 text-muted-foreground" onClick={() => run(send(`${base}/tasks/${encodeURIComponent(t.key)}`, "DELETE"))}><RotateCcw className="h-3.5 w-3.5" /> Reopen</Button>}
                            </>
                          ) : (
                            <span className="text-xs text-muted-foreground">{t.action === "upload" ? "Needs a file" : "Open"}</span>
                          )}
                          {t.hidden ? (
                            <Button size="sm" variant="ghost" className="h-8 text-muted-foreground" onClick={() => hide(t.key, false)}>Show</Button>
                          ) : (
                            t.done && <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground" aria-label={`Hide ${t.title}`} title="Hide from this list" onClick={() => hide(t.key, true)}><X className="h-4 w-4" /></Button>
                          )}
                        </span>
                      </div>
                    );
                    return (
                      <div className="space-y-2">
                        {shown.length > 0 && <div className="divide-y rounded-md border">{shown.map(row)}</div>}
                        {hidden.length > 0 && (
                          <>
                            <Button size="sm" variant="ghost" className="h-8 gap-1 px-2 text-muted-foreground" aria-expanded={showHiddenSteps} onClick={() => setShowHiddenSteps((v) => !v)}>
                              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showHiddenSteps ? "rotate-180" : ""}`} /> Hidden steps ({hidden.length})
                            </Button>
                            {showHiddenSteps && <div className="divide-y rounded-md border">{hidden.map(row)}</div>}
                          </>
                        )}
                      </div>
                    );
                  })()}
                </Fold>
              )}
            {data.uploads.length > 0 && !isPage && (
              <Fold title="Files they sent" hint={`${data.uploads.length}${recentUploads.length ? ` · ${recentUploads.length} new this week` : ""}`} data-room-files-fold>
                {filesSection(data.uploads, "")}
                {comparePanel}
              </Fold>
            )}
              {doneRequests.length > 0 && !isPage && (
                <Fold title="Finished requests" hint={String(doneRequests.length)}>
                  <div className="divide-y rounded-md border">
                    {doneRequests.map((q) => (
                      <RequestRow key={q.id} q={q} onSave={(patch) => run(send(`${base}/requests/${q.id}`, "PATCH", patch))} />
                    ))}
                  </div>
                </Fold>
              )}
            {data.isWorkspace && (
              <Fold nav="engagement" title="What your team has done" hint={(data.activity ?? []).length ? `${data.activity![0].actor}: ${data.activity![0].action.toLowerCase()} · ${fmtWhen(data.activity![0].at).toLowerCase()}` : "Nothing recorded yet"} data-room-activity-fold>
                {(data.activity ?? []).length === 0 ? (
                  <p className="text-sm text-muted-foreground">Publishing, reminders, replies and settings changes are listed here from now on, with who did them.</p>
                ) : (
                  <ul className="divide-y rounded-md border text-sm">
                    {data.activity!.map((a, i) => (
                      <li key={`${a.at}-${i}`} className="flex flex-wrap items-baseline justify-between gap-x-4 px-3 py-2">
                        <span><span className="font-medium">{a.actor}</span> <span className="text-muted-foreground">{a.action.charAt(0).toLowerCase() + a.action.slice(1)}</span></span>
                        <span className="text-xs text-muted-foreground">{fmtWhen(a.at)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Fold>
            )}
          </div>
        )}
        {on("activity") && (
          <div className="space-y-6" data-room-todo>
            {data.isWorkspace && (!isPage || view === "todo") && <RoomSetupChecklist items={data.setup ?? []} marketingName={isPage ? (kitNames.kit === "Marketing" ? "Marketing files" : "Launch kit") : kitNames.module} onGo={goSetup} busy={setupBusy} />}
            {needsYou === 0 && (!isPage || view === "todo") && <p className="rounded-md border bg-muted/30 px-3 py-2.5 text-sm text-muted-foreground">Nothing needs you right now.</p>}
            {/* On the page, requests, files and the marketing plan each have a section of their own: To do says how many wait there. */}
            {isPage && view === "todo" && (() => {
              const rows = (
                [
                  [newRequests, `${newRequests} new ${newRequests === 1 ? "request" : "requests"} from the customer`, "requests", "Open requests"],
                  [recentUploads.length, `${recentUploads.length} new ${recentUploads.length === 1 ? "file" : "files"} from the customer`, "requests", "Open files"],
                  [planToSend, `${planToSend} ${planToSend === 1 ? "program" : "programs"} to send to marketing`, "marketing", "Open the plan"],
                ] as [number, string, HubView, string][]
              ).filter(([n]) => n > 0);
              return rows.length === 0 ? null : (
                <Panel title="Waiting on you" data-room-waiting>
                  <div className="divide-y rounded-md border">
                    {rows.map(([, text, to, label]) => (
                      <div key={text} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                        <span className="text-sm">{text}</span>
                        <Button size="sm" variant="outline" className="h-8" onClick={() => setView(to)} data-room-waiting-go={to}>{label}</Button>
                      </div>
                    ))}
                  </div>
                </Panel>
              );
            })()}

            {/* Most pressing first: someone locked out, then what the customer asked us for, then what we owe marketing,
                then what they sent, then what we are waiting on them for. Reference and ideas come last. */}
            {requests.length > 0 && (
              <Panel nav="todo" title="Asking for access" hint={String(requests.length)}>
                <div className="space-y-2">
            {requests.map((m) => (
              <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2">
                <span className="text-sm">{m.email} <span className="text-muted-foreground">· asked {fmtWhen(m.updatedAt).toLowerCase()}</span></span>
                <span className="flex gap-2">
                  <Button size="sm" variant="brand" className="h-8 gap-1" onClick={() => setMember(m.email, "allowed")}><UserCheck className="h-3.5 w-3.5" /> Allow</Button>
                  <Button size="sm" variant="outline" className="h-8 gap-1" onClick={() => setMember(m.email, "denied")}><UserX className="h-3.5 w-3.5" /> Decline</Button>
                </span>
              </div>
            ))}
                </div>
              </Panel>
            )}

            {openRequests.length > 0 && !isPage && (
              <Panel title="Requests from the customer" about="They see the status, owner and due date you set." hint={String(openRequests.length)}>
                <div className="divide-y rounded-md border">
                  {openRequests.map((q) => (
                    <RequestRow key={q.id} q={q} onSave={(patch) => run(send(`${base}/requests/${q.id}`, "PATCH", patch))} />
                  ))}
                </div>
              </Panel>
            )}

            {recentUploads.length > 0 && !isPage && filesSection(recentUploads, "New files from the customer")}
            {comparePanel && !isPage && <Panel>{comparePanel}</Panel>}

            {data.isWorkspace && (
              <Panel nav="todo">
              <RoomReminderSection
                pageId={pageId}
                waiting={[...data.tasks.filter((t) => !t.done).map((t) => t.title), ...(data.planQueue ?? []).filter((i) => i.state === "undecided").map((i) => `Decide: ${i.title}`)]}
                people={data.reminder?.people ?? []}
                lastAt={data.reminder?.lastAt ?? null}
                published={data.published !== false}
                onSent={refresh}
              />
              </Panel>
            )}

            {/* Reference, not work: closed until someone wants it. */}
            <div className={isPage ? "space-y-3" : "space-y-2"}>
              {/* First of the closed rows: what to do next, then the marketing plan. */}
              {data.isWorkspace && (
                <Fold nav="todo" title="Suggested next moves" hint="Ideas worked out from this workspace’s practices and what has already been sent" data-room-plays-fold>
                  <RoomPlays pageId={pageId} />
                </Fold>
              )}
              {data.isWorkspace && (data.planQueue ?? []).length > 0 && (
                <Fold nav="marketing" title="Marketing plan" about="The programs the customer chose, to send to marketing." hint={planQueueHint(data.planQueue!)} defaultOpen={planToSend > 0} data-room-plan-fold>
                  <RoomPlanQueueSection pageId={pageId} queue={data.planQueue!} onSent={refresh} bare />
                </Fold>
              )}
            </div>
          </div>
        )}

        {isPage && view === "requests" && (
          <div className="space-y-6" data-room-requests>
            <Panel title="Requests from the customer" about="They see the status, owner and due date you set." hint={openRequests.length ? String(openRequests.length) : undefined}>
              {openRequests.length === 0 ? (
                <p className="text-sm text-muted-foreground">No open requests.</p>
              ) : (
                <div className="divide-y rounded-md border">
                  {openRequests.map((q) => (
                    <RequestRow key={q.id} q={q} onSave={(patch) => run(send(`${base}/requests/${q.id}`, "PATCH", patch))} />
                  ))}
                </div>
              )}
            </Panel>
            <Panel title="Files from the customer" hint={data.uploads.length ? `${data.uploads.length}${recentUploads.length ? ` · ${recentUploads.length} new this week` : ""}` : undefined} data-room-files-fold>
              {data.uploads.length === 0 ? <p className="text-sm text-muted-foreground">Nothing sent yet.</p> : filesSection(data.uploads, "")}
              {comparePanel}
            </Panel>
            {doneRequests.length > 0 && (
              <Panel title="Finished requests" hint={String(doneRequests.length)}>
                <div className="divide-y rounded-md border">
                  {doneRequests.map((q) => (
                    <RequestRow key={q.id} q={q} onSave={(patch) => run(send(`${base}/requests/${q.id}`, "PATCH", patch))} />
                  ))}
                </div>
              </Panel>
            )}
          </div>
        )}

        {on("practices") && data.isWorkspace && (
          <section className="space-y-3 data-[page=true]:space-y-6" data-page={isPage}>
            {/* The practices themselves: find one, move it along, send welcome kits to a wave. */}
            <Panel
              title="Practices"
              about={
                data.practices?.total
                  ? `${data.practices.total} in the workspace · ${data.practices.byStage.live ?? 0} live · ${(data.practices.byStage.trained ?? 0) + (data.practices.byStage.live ?? 0)} trained · ${data.practices.regions.length} regions`
                  : "The customer’s locations and where each stands in the rollout. None yet: pick one way to add them."
              }
            >
              {!!data.practices?.total && <RoomPractices pageId={pageId} onChanged={refresh} hubWaves={(data.stage?.waves ?? []).map((w) => ({ key: w.key, name: w.name }))} />}
            </Panel>
            <Panel title={data.practices?.total ? "Where this list comes from" : undefined} about="Keep it in step with a sheet or Salesforce, or paste a list.">
            {/* One way of loading the list at a time, instead of all three stacked. */}
            <div className="flex w-fit gap-1 rounded-lg bg-muted p-1" role="tablist" aria-label="How to add practices">
              {([["sheet", data.sheet?.id ? "Google Sheet · connected" : "Google Sheet"], ["salesforce", "Salesforce"], ["paste", "Paste or upload"]] as [PracticeSource, string][]).map(([id, label]) => (
                <button key={id} type="button" role="tab" aria-selected={source === id} onClick={() => { setSource(id); setNote(""); }} className={`rounded-md px-3 py-1.5 text-sm font-medium ${source === id ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"}`} data-room-practice-source={id}>
                  {label}
                </button>
              ))}
            </div>
            {source === "sheet" && (
              <div className="space-y-3 rounded-md border p-3">
                <p className="text-xs text-muted-foreground">Kept up to date from a sheet, checked about every hour. Columns: {PRACTICE_COLUMNS}.</p>
                <div className="grid gap-2 sm:grid-cols-[1fr_160px]">
                  <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Sheet link</span><Input value={sheetUrl} onChange={(e) => setSheetUrl(e.target.value)} /></label>
                  <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Tab name</span><Input value={sheetTab} onChange={(e) => setSheetTab(e.target.value)} /></label>
                </div>
                <details className="text-xs" open={!!(data.sheet?.filterColumn || data.sheet?.filterValue) || undefined}>
                  <summary className="cursor-pointer text-muted-foreground">The sheet lists other customers too</summary>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Column to check</span><Input value={filterCol} onChange={(e) => setFilterCol(e.target.value)} aria-label="Filter column" /></label>
                    <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Keep rows containing</span><Input value={filterVal} onChange={(e) => setFilterVal(e.target.value)} aria-label="Filter value" /></label>
                  </div>
                </details>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="brand" disabled={!sheetUrl.trim()} onClick={() => saveSheet(sheetUrl.trim())}>
                    {data.sheet?.id ? "Save and read again" : "Connect the sheet"}
                  </Button>
                  {data.sheet?.id && <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => { setSheetUrl(""); void saveSheet(""); }}>Disconnect</Button>}
                  {data.sheet?.id && (
                    <span className="text-xs text-muted-foreground">
                      Last read {fmtDate(data.sheet.syncedAt) || "never"}{data.sheet.note ? ` · ${data.sheet.note}` : ""}
                    </span>
                  )}
                </div>
              </div>
            )}
            {source === "salesforce" && (
              <div className="space-y-3 rounded-md border p-3">
                <p className="text-xs text-muted-foreground">Adds this account’s practices from Salesforce and updates the ones already here.</p>
                <Button
                  size="sm"
                  variant="brand"
                  onClick={async () => {
                    setNote("");
                    const r = await fetch(`${base}/practices/sync-salesforce`, { method: "POST", headers: { "Content-Type": "application/json" } });
                    const j = (await r.json().catch(() => ({}))) as { error?: string; added?: number; updated?: number; note?: string };
                    setError(r.ok ? "" : j.error ?? "Sync failed");
                    if (r.ok) {
                      setNote(j.note ?? `${j.added ?? 0} added, ${j.updated ?? 0} updated from Salesforce.`);
                      await refresh();
                    }
                  }}
                >
                  Pull practices from Salesforce
                </Button>
              </div>
            )}
            {source === "paste" && (
              <div className="space-y-3 rounded-md border p-3">
                <p className="text-xs text-muted-foreground">Updates practices by name and leaves the rest alone. First line: {PRACTICE_COLUMNS}.</p>
                <textarea
                  className="min-h-[88px] w-full rounded-md border bg-background p-2 font-mono text-xs"
                  value={csv}
                  onChange={(e) => setCsv(e.target.value)}
                  placeholder={"name, region, wave, stage, training date, live date\nMain Street Clinic, West, 1, trained, 2026-01-12, 2026-01-20"}
                  aria-label="Paste a practice list"
                />
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={fromCustomer} onChange={(e) => setFromCustomer(e.target.checked)} data-room-import-from-customer />
                  The customer sent this list <span className="text-xs text-muted-foreground">(it then wins over the Google Sheet)</span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="brand"
                    disabled={!csv.trim()}
                    onClick={async () => {
                      setNote("");
                      const r = await fetch(`${base}/practices/import`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ csv, fromCustomer }) });
                      const j = (await r.json().catch(() => ({}))) as { error?: string; added?: number; updated?: number };
                      setError(r.ok ? "" : j.error ?? "Import failed");
                      if (r.ok) {
                        setNote(`${j.added ?? 0} added, ${j.updated ?? 0} updated.`);
                        setCsv("");
                        await refresh();
                      }
                    }}
                  >
                    Import pasted list
                  </Button>
                  <span className="text-xs text-muted-foreground">or</span>
                  <label className="inline-flex h-8 cursor-pointer items-center whitespace-nowrap rounded-md border px-3 text-sm hover:bg-muted/50">
                    Upload .xlsx or .csv
                    <input
                      type="file"
                      accept=".xlsx,.csv"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (!file) return;
                        setNote("");
                        if (file.size > 7 * 1024 * 1024) return setError("That file is over 7 MB.");
                        const bytes = new Uint8Array(await file.arrayBuffer());
                        let bin = "";
                        for (let k = 0; k < bytes.length; k += 0x8000) bin += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
                        const r = await fetch(`${base}/practices/import`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fileName: file.name, fileBase64: btoa(bin), fromCustomer }) });
                        const j = (await r.json().catch(() => ({}))) as { error?: string; added?: number; updated?: number; sheet?: string };
                        setError(r.ok ? "" : j.error ?? "Import failed");
                        if (r.ok) {
                          setNote(`${j.added ?? 0} added, ${j.updated ?? 0} updated${j.sheet ? ` from “${j.sheet}”` : ""}.`);
                          await refresh();
                        }
                      }}
                    />
                  </label>
                </div>
                <p className="text-xs text-muted-foreground">Stages: not started, scheduling, training booked, trained, live. A scanner tracker export also adds scanner counts and models.</p>
              </div>
            )}
            {note && <p className="text-sm text-muted-foreground" role="status">{note}</p>}
            {/* Kept away from the everyday buttons: it clears the whole list. */}
            {!!data.practices?.total && (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-3 border-t pt-4" data-room-practices-clear>
                <span className="text-sm font-medium">Remove all practices</span>
                <Button size="sm" variant="outline" className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => window.confirm(`Remove all ${data.practices!.total} practices from this workspace? Their stages, waves and welcome kit records go with them. If the list comes from a sheet or Salesforce it will be read in again; otherwise this can’t be undone.`) && run(send(`${base}/practices`, "DELETE"))}>Remove all {data.practices.total}…</Button>
              </div>
            )}
            </Panel>
          </section>
        )}

        {on("kit") && data.isWorkspace && data.links && (
          <Panel nav="kit">
          <RoomLinksSection
            pageId={pageId}
            links={data.links}
            moduleName={kitNames.module}
            views={data.engagement?.assets}
            onSaved={async (l) => {
              onLinks?.(l);
              await refresh();
            }}
          />
          </Panel>
        )}

        {on("kit") && data.isWorkspace && data.kit && <Panel nav="kit"><LaunchAssetsSection expansion={data.stage?.stage === "expansion"} pageId={pageId} kit={data.kit} refresh={refresh} onKitAssets={onKitAssets} onKitLink={onKitLink} /></Panel>}

        {on("kit") && data.isWorkspace && (
          <>
                <Fold nav="feed" title="News Feed posts" hint={(data.wins ?? []).length ? `${(data.wins ?? []).length} posted` : "Post a win or an update to the workspace’s News Feed"} data-room-wins-fold>
                  <WinsSection base={base} wins={data.wins ?? []} run={run} />
                </Fold>
          </>
        )}


        {on("calendar") && data.isWorkspace && <Panel><CalendarSection onAccess={isPage ? () => setView("access") : undefined} base={base} calendar={data.calendar} events={data.events ?? []} hasDomain={data.settings.allowedDomains.length > 0} refresh={refresh} /></Panel>}

        {on("settings") && (
          <>
          <SettingsShell page={isPage}>
          <UnsavedSettings.Provider value={reportUnsaved}>
            {data.isWorkspace && data.account && !isPage && (
              <Fold nav="account" title="Account" about="Who the hub is for, who can open it, and how its cover looks." hint={accountHint(data.account)} data-room-account-fold>
                {accountPart(undefined, "account")}
              </Fold>
            )}
            {data.isWorkspace && data.account && isPage && (
              <Fold nav="cover" title="Cover and branding" hint={accountHint(data.account)} data-room-account-fold>
                {accountPart(["customer", "cover", "button"], "cover")}
              </Fold>
            )}
            {data.isWorkspace && data.team && (
              <Fold nav="team" title="Team" about="The named people the customer sees, on your side and theirs." hint={teamHint(data.team.team ?? [])} data-room-team-fold>
                <RoomTeamSettings
                  pageId={pageId}
                  team={data.team}
                  onSaved={async (patch) => {
                    onProps?.(patch);
                    await refresh();
                    flashSaved();
                  }}
                />
              </Fold>
            )}
              {(data.contacts ?? []).length > 0 && (
                <Fold nav="team" title="People the customer added" about="People the customer added themselves, from their side of the hub." hint={`${data.contacts!.length} · added from their side of the workspace`}>
                  <div className="divide-y rounded-md border">
                    {data.contacts!.map((c) => (
                      <div key={c.id} className="flex items-center justify-between gap-2 px-3 py-2">
                        <span className="text-sm">{c.name}{c.role ? ` · ${c.role}` : ""}{c.email ? ` · ${c.email}` : ""} <span className="text-xs text-muted-foreground">added by {c.addedBy}</span></span>
                        {c.email && data.gifts?.hasStep && <GiftToggle email={c.email} gifts={data.gifts} onChange={onGift} />}
                        {c.email && <ViewAsButton email={c.email} name={c.name} onViewAs={(e) => void viewAs(e)} />}
                        <Button size="sm" variant="ghost" className="h-8 w-8 p-0 text-muted-foreground" aria-label={`Remove ${c.name}`} onClick={() => run(send(`${base}/contacts/${c.id}`, "DELETE"))}><X className="h-4 w-4" /></Button>
                      </div>
                    ))}
                  </div>
                </Fold>
              )}

            <Fold nav="access" title="Who has access" about="Anyone with the link can view. These people can also upload, comment and mark tasks done." hint={noAccessYet ? "No one yet" : [data.settings.allowedDomains.join(", "), allowedPeople ? `${allowedPeople} ${allowedPeople === 1 ? "person" : "people"}` : ""].filter(Boolean).join(" · ")} defaultOpen>
              {!isPage && <p className="text-xs text-muted-foreground">Anyone with the link can view. These people can also upload, comment and mark tasks done.</p>}
              {noAccessYet && (
                <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  No one is allowed yet. Add the customer’s email domain, or people one by one.
                </p>
              )}
              <div className="flex flex-wrap items-end gap-2">
                <label className="block min-w-[240px] flex-1 space-y-1 text-xs">
                  <span className="font-medium text-muted-foreground">Everyone at these email domains</span>
                  <Input value={domains} onChange={(e) => setDomains(e.target.value)} />
                </label>
                <Button size="sm" variant="brand" onClick={() => saveSettings("access")}>Save changes</Button>
                {saved === "access" && !errAt.access && <span className="pb-2 text-sm text-muted-foreground">Saved</span>}
                <span className="pb-2">{failed("access")}</span>
              </div>
            <form
              className="flex items-end gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (newEmail.trim() && (await setMember(newEmail.trim(), "allowed"))) setNewEmail("");
              }}
            >
              <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Or allow one person</span><Input type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} className="w-64" /></label>
              <Button type="submit" size="sm" variant="outline">Allow</Button>
            </form>
            {others.length > 0 && (
              <div className="divide-y rounded-md border">
                {others.map((m) => (
                  <div key={m.id} className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="text-sm">{m.email}</span>
                    <span className="flex items-center gap-3">
                      {data.gifts?.hasStep && m.status === "allowed" && <GiftToggle email={m.email} gifts={data.gifts} onChange={onGift} />}
                      {data.isWorkspace && m.status === "allowed" && <ViewAsButton email={m.email} onViewAs={(e) => void viewAs(e)} />}
                      <Badge variant={m.status === "allowed" ? "secondary" : "outline"}>{m.status === "allowed" ? "Allowed" : "Declined"}</Badge>
                      <Button size="sm" variant="ghost" className="h-8 w-8 p-0 text-muted-foreground" aria-label={`Remove ${m.email}`} onClick={() => setMember(m.email, null)}><X className="h-4 w-4" /></Button>
                    </span>
                  </div>
                ))}
              </div>
            )}
            </Fold>
            {data.isWorkspace && data.account && isPage && (
              <Fold nav="access" title="Before they get in" data-room-open-rules>
                {accountPart(["open"], "access-rules")}
              </Fold>
            )}

            {data.isWorkspace && (
              <Fold nav={isPage ? "invites" : "access"} title="Invite the customer’s team" about="Each person gets an email with their own link. The hub must be published first." hint="Email each person their own link" data-room-invite-fold>
                <RoomInviteSection pageId={pageId} onInvited={refresh} hideIntro={isPage} gifts={data.gifts} onGift={onGift} onViewAs={(e) => void viewAs(e)} />
              </Fold>
            )}

            {data.isWorkspace && data.gifts?.hasStep && (
              <Fold
                nav={isPage ? "gifts" : "access"}
                title="Welcome gifts"
                about="Everyone on the customer’s side gets “Accept your welcome gift” when they sign in, and accepts it by telling us where to ship it."
                hint={data.gifts.enabled ? `On · ${data.gifts.accepted.length} accepted` : "Off"}
                data-room-gifts-fold
              >
                <label className="flex items-start gap-3 text-sm">
                  <CheckSwitch checked={data.gifts.enabled} onChange={(e) => void setGifts({ enabled: e.target.checked })} aria-label="Offer welcome gifts on this workspace" data-room-gifts-enabled />
                  <span>
                    <span className="font-medium">Offer welcome gifts on this workspace</span>
                    <span className="block text-xs text-muted-foreground">Turn off for a customer that doesn’t accept gifts. To skip one person, untick Gift on their row under Access or Invites.</span>
                  </span>
                </label>
                {(data.gifts.off.length > 0 || data.gifts.accepted.length > 0) && (
                  <p className="text-xs text-muted-foreground">
                    {[data.gifts.accepted.length ? `${data.gifts.accepted.length} accepted` : "", data.gifts.off.length ? `turned off for ${data.gifts.off.length} ${data.gifts.off.length === 1 ? "person" : "people"}` : ""].filter(Boolean).join(" · ")}
                  </p>
                )}
              </Fold>
            )}

            {data.isWorkspace && data.goals && (
              <Fold nav="goals" title="Goals" about="What success looks like. The customer sees these in the hub." hint={data.goals.items.length ? `${data.goals.items.length} set${goalAgreed ? " · agreed by the customer" : ""}` : "None set yet"} defaultOpen={initialTab === "goals"} data-room-goals-fold>
              <RoomGoalsSection
                pageId={pageId}
                goals={data.goals}
                byStage={data.practices?.total ? data.practices.byStage : undefined}
                agreement={(() => {
                  const t = data.tasks.find((x) => x.key === "goals-agreed");
                  return t ? { done: t.done, by: t.completedBy, at: t.completedAt } : null;
                })()}
                onSaved={async (g) => {
                  onGoals?.(g);
                  await refresh();
                }}
              />
              </Fold>
            )}

            {data.isWorkspace && data.plan && (
              <Fold nav="plan" title={isPage ? "Action plan" : "Mutual action plan"} about="The phases and steps the customer sees on the Action plan tab. Edit them here, or upload your own MAP." hint={(() => { const n = data.plan.groups.reduce((t, g) => t + g.rows.length, 0); return n ? `${n} ${n === 1 ? "step" : "steps"}` : "No steps yet"; })()} data-room-plan-fold>
                <RoomPlanSection
                  pageId={pageId}
                  plan={data.plan}
                  people={(() => {
                    const groups = (data.team?.team ?? []) as RoomTeamGroup[];
                    const names = (g?: RoomTeamGroup) => (g?.members ?? []).map((m) => (m.name ?? "").trim()).filter((n) => n && !/^\[.*\]$/.test(n));
                    return { ours: names(groups[0]), theirs: groups.slice(1).flatMap((g) => names(g)) };
                  })()}
                  onSaved={async (groups) => {
                    onPlan?.(groups);
                    await refresh();
                  }}
                />
              </Fold>
            )}

            {data.isWorkspace && data.stage && (
              <Fold nav="stage" title="Stage and waves" about="Where the partnership stands, and the waves the practices roll out in." hint={`${STAGE_LABEL[data.stage.stage]} · ${data.stage.waves.length} wave${data.stage.waves.length === 1 ? "" : "s"}`}>
                <RoomStageSection
                  pageId={pageId}
                  stage={data.stage}
                  onSaved={async (st) => {
                    onStage?.(st);
                    await refresh();
                  }}
                />
              </Fold>
            )}
            {data.isWorkspace && data.account && isPage && (
              <>
                <Fold nav="stage" title="Rollout dates" data-room-dates>
                  {accountPart(["dates"], "stage-dates")}
                </Fold>
                <Fold nav="feed" title="News Feed photo" data-room-feed-photo-card>
                  {accountPart(["feed"], "feed")}
                </Fold>
              </>
            )}

            {data.isWorkspace && data.overviewHidden && (
              <Fold nav="overview" title="Overview sections" about="Which parts of the hub’s Overview the customer sees. Changes save straight away." hint={data.overviewHidden.length ? `${data.overviewHidden.length} hidden` : "All shown"} data-room-overview-settings>
                {!isPage && <p className="text-xs text-muted-foreground">What the customer sees on the workspace’s Overview. Changes save straight away.</p>}
                <div className="divide-y rounded-md border">
                  {ROOM_OVERVIEW_SECTIONS.map((sec) => {
                    const hidden = data.overviewHidden!.includes(sec.key);
                    return (
                      <label key={sec.key} className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm">
                        <span className="min-w-0">
                          <span className="font-medium">{sec.label}</span>
                          <span className="block text-xs text-muted-foreground">{sec.hint}</span>
                        </span>
                        <CheckSwitch
                          className="h-4 w-4"
                          checked={!hidden}
                          aria-label={`Show ${sec.label} on the Overview`}
                          data-room-overview-toggle={sec.key}
                          onChange={async (e) => {
                            const next = ROOM_OVERVIEW_SECTIONS.map((x) => x.key).filter((k) => (k === sec.key ? !e.target.checked : data.overviewHidden!.includes(k)));
                            const r = await fetch(`${base}/overview`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hidden: next }) });
                            const j = (await r.json().catch(() => ({}))) as { hidden?: RoomOverviewSection[]; error?: string };
                            setError(r.ok ? "" : j.error ?? "Could not save the Overview");
                            if (r.ok) {
                              onOverview?.(j.hidden ?? next);
                              await refresh();
                            }
                          }}
                        />
                      </label>
                    );
                  })}
                </div>
              </Fold>
            )}

            {data.isWorkspace && data.customerWaves && (
              <Fold nav="practices" title="Practices the customer sees" about="Limit the customer’s Scorecard, map, calendar and practice list to some waves, such as a pilot. Your team always sees every practice. Changes save straight away." hint={data.customerWaves.length ? `${data.customerWaves.length} wave${data.customerWaves.length === 1 ? "" : "s"} only` : "All practices"} data-room-customer-waves>
                {(() => {
                  const chosen = data.customerWaves!;
                  const known = (data.practices?.byWave ?? []).map((w) => ({ key: w.wave, label: `${w.wave} (${w.total})` }));
                  const options = [...known, { key: "__none", label: "Practices in no wave" }, ...chosen.filter((c) => c !== "__none" && !known.some((k) => k.key.toLowerCase() === c.toLowerCase())).map((c) => ({ key: c, label: `${c} (no practices yet)` }))];
                  const save = async (waves: string[]) => {
                    const r = await fetch(`${base}/customer-waves`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ waves }) });
                    const j = (await r.json().catch(() => ({}))) as { error?: string };
                    setError(r.ok ? "" : j.error ?? "Could not save what the customer sees");
                    if (r.ok) await refresh();
                  };
                  return (
                    <div className="space-y-2">
                      <label className="flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm">
                        <input type="radio" name="customer-waves" checked={chosen.length === 0} onChange={() => void save([])} data-room-customer-waves-all />
                        <span className="font-medium">Every practice</span>
                      </label>
                      <div className="divide-y rounded-md border">
                        <p className="px-3 py-2 text-xs text-muted-foreground">Or only these waves. Give a pilot’s practices a wave (for example “Pilot”) on the Practices tab, then tick it here.</p>
                        {options.map((o) => (
                          <label key={o.key} className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm">
                            <input
                              type="checkbox"
                              checked={chosen.some((c) => c.toLowerCase() === o.key.toLowerCase())}
                              onChange={(e) => void save(e.target.checked ? [...chosen, o.key] : chosen.filter((c) => c.toLowerCase() !== o.key.toLowerCase()))}
                              data-room-customer-wave={o.key}
                            />
                            <span>{o.label}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                })()}
              </Fold>
            )}

            {isPage && data.isWorkspace && (
              <>
                <ContentFold nav="sections" part="sections" title="Sections and order" pageId={pageId} />
                <ContentFold nav="overview" part="extras" title="Your own sections" pageId={pageId} />
                <ContentFold nav="overview" part="checklist" title="Onboarding checklist" pageId={pageId} />
                <ContentFold nav="overview" part="phases" title="Rollout phases" pageId={pageId} />
                <ContentFold nav="marketing" part="marketing" title="Programs" pageId={pageId} />
                <ContentFold nav="kit" part="assets" title="Kit items" pageId={pageId} />
                <ContentFold nav="calendar" part="calendar" title="Events you add" pageId={pageId} />
                <ContentFold nav="calendar" part="meetings" title="Meeting notes" pageId={pageId} />
              </>
            )}

            {data.isWorkspace && (
              <Fold nav="digest" title="Weekly digest" about="Every Monday: an email to the customer and a Slack post for your team. The customer can get their own Slack post too." hint={data.digest?.enabled ? `On${data.digest.lastSentAt ? ` · last sent ${fmtDate(data.digest.lastSentAt)}` : ""}` : "Off"}>
                {!isPage && <p className="text-xs text-muted-foreground">Every Monday: an email to the customer and a Slack post.</p>}
            <label className="flex items-center gap-2 text-sm">
              <CheckSwitch checked={digestOn} onChange={(e) => setDigestOn(e.target.checked)} />
              Send it for this workspace
            </label>
            <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Customer emails</span><Input value={digestTo} onChange={(e) => setDigestTo(e.target.value)} /></label>
            <label className="block max-w-sm space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">Customer Slack channel</span>
              {slackChannels && slackChannels.length > 0 ? (
                <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={digestChannel} onChange={(e) => setDigestChannel(e.target.value)} data-room-digest-channel>
                  <option value="">None</option>
                  {digestChannel && !slackChannels.some((c) => c.id === digestChannel) && <option value={digestChannel}>{digestChannel}</option>}
                  {slackChannels.filter((c) => c.id !== channel).map((c) => <option key={c.id} value={c.id}>#{c.name}</option>)}
                </select>
              ) : (
                <Input value={digestChannel} onChange={(e) => setDigestChannel(e.target.value)} data-room-digest-channel />
              )}
            </label>
            {digestChannel && slackChannels?.find((c) => c.id === digestChannel)?.isMember === false && (
              <p className="max-w-xl text-xs text-amber-900" role="alert">LP Studio isn’t in #{slackChannels.find((c) => c.id === digestChannel)?.name} yet. In Slack, open the channel and send <code className="rounded bg-muted px-1 py-0.5 font-mono">/invite @LP Studio</code>.</p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="brand"
                onClick={async () => {
                  setDigestNote("");
                  const err = await send(`${base}/settings`, "PATCH", { digestEnabled: digestOn, digestRecipients: digestTo.split(/[\s,;]+/).map((e) => e.trim()).filter(Boolean), digestSlackChannelId: digestChannel.trim() });
                  setErrAt((cur) => ({ ...cur, digest: err ?? "" }));
                  if (!err) {
                    setDigestNote("Saved.");
                    adopt({ digestOn, digestTo, digestChannel });
                    await refresh();
                    flashSaved();
                  }
                }}
              >
                Save changes
              </Button>
              <Button size="sm" variant="outline" onClick={async () => { setLastShown(false); const r = await post(`${base}/digest/preview`); if (r.ok) setPreview(r.json as never); }}>Preview next</Button>
              {data.lastDigest && (
                <Button size="sm" variant="outline" onClick={() => { setPreview(null); setLastShown((v) => !v); }} aria-expanded={lastShown} data-room-digest-last>
                  {lastShown ? "Hide last sent" : "See last sent"}
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  if (!window.confirm(data.digest?.slackChannelId ? "Send the digest now to the saved recipients, your team’s Slack channel and the customer’s Slack channel?" : "Send the digest now to the saved recipients and the Slack channel?")) return;
                  const r = await post(`${base}/digest/send`);
                  if (r.ok) setDigestNote(`Sent: ${String(r.json.emails ?? 0)} email${r.json.emails === 1 ? "" : "s"}${r.json.slack ? ", Slack posted" : ", Slack not posted"}${r.json.customerSlack === undefined ? "" : r.json.customerSlack ? ", customer channel posted" : ", customer channel not posted"}.`);
                  await refresh();
                }}
              >
                Send now
              </Button>
              {digestNote && <span className="text-sm text-muted-foreground">{digestNote}</span>}
              {failed("digest")}
            </div>
            {lastShown && data.lastDigest && (
              <div className="space-y-2 rounded-md border p-3" data-room-digest-last-view>
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm"><strong>{data.lastDigest.subject}</strong><br /><span className="text-xs text-muted-foreground">What the customer was sent{data.lastDigest.sentAt ? ` on ${fmtDate(data.lastDigest.sentAt)}` : ""}</span></p>
                  <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-muted-foreground" aria-label="Close" onClick={() => setLastShown(false)}><X className="h-4 w-4" /></Button>
                </div>
                <iframe title="Last digest email" sandbox="" srcDoc={data.lastDigest.html} className="h-[420px] w-full rounded border bg-white" />
              </div>
            )}
            {preview && (
              <div className="space-y-2 rounded-md border p-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm"><strong>{preview.subject}</strong><br /><span className="text-xs text-muted-foreground">To: {preview.recipients.length ? preview.recipients.join(", ") : "no recipients saved yet"}{preview.empty ? " · nothing to report this week, so the scheduled send would skip it" : ""}</span></p>
                  <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-muted-foreground" aria-label="Close preview" onClick={() => setPreview(null)}><X className="h-4 w-4" /></Button>
                </div>
                <iframe title="Digest email preview" sandbox="" srcDoc={preview.html} className="h-[420px] w-full rounded border bg-white" />
                <p className="text-xs font-medium">Slack post, as your team will see it</p>
                <RoomSlackPreview header={preview.slackHeader || "Weekly digest"} text={preview.slackText} context={preview.slackContext} channel={slackChannels?.find((c) => c.id === channel)?.name} />
                {preview.customerSlackChannelId && (
                  <div className="space-y-2" data-room-digest-customer-slack>
                    <p className="text-xs font-medium">Slack post, as the customer will see it</p>
                    <RoomSlackPreview header={preview.customerSlackHeader || "Weekly update"} text={preview.customerSlackText ?? ""} context={preview.customerSlackContext} channel={slackChannels?.find((c) => c.id === preview.customerSlackChannelId)?.name} />
                  </div>
                )}
              </div>
            )}
              </Fold>
            )}

            {(() => {
              const notifyFields = (
                <>
              <div className="space-y-1" data-room-notify>
                <label className="block max-w-sm space-y-1 text-xs">
                  <span className="font-medium text-muted-foreground">Tell us about activity in this workspace by</span>
                  <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={notifyVia} onChange={(e) => setNotifyVia(e.target.value as "slack" | "email" | "both")} data-room-notify-via>
                    <option value="slack">Slack</option>
                    <option value="email">Email to the account owner</option>
                    <option value="both">Both</option>
                  </select>
                </label>
                {notifyVia !== "slack" && (
                  <p className={`text-xs ${data.notify?.owner ? "text-muted-foreground" : "text-amber-700"}`}>
                    {data.notify?.owner ? `Emails go to ${data.notify.owner}.` : "No account owner could be matched to someone on your team, so no email would be sent. Set the owner on the account, or keep Slack on."}
                  </p>
                )}
                {notifyVia !== "email" && !channel.trim() && <p className="text-xs text-muted-foreground">With no channel ID below, posts go to your workspace’s default Slack channel.</p>}
              </div>
              <label className="block max-w-sm space-y-1 text-xs">
                <span className="font-medium text-muted-foreground">Slack channel</span>
                {slackChannels && slackChannels.length > 0 ? (
                  <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={channel} onChange={(e) => setChannel(e.target.value)} data-room-slack-channel>
                    <option value="">The workspace’s default channel</option>
                    {/* A channel saved before, that the list no longer shows (archived, or the app was removed from it). */}
                    {channel && !slackChannels.some((c) => c.id === channel) && <option value={channel}>{channel}</option>}
                    {slackChannels.map((c) => <option key={c.id} value={c.id}>#{c.name}</option>)}
                  </select>
                ) : (
                  <Input value={channel} onChange={(e) => setChannel(e.target.value)} />
                )}
              </label>
              {(() => {
                // No channels to list means Slack isn't connected: the line below says to connect it first.
                if (!channel.trim() || !slackChannels?.length) return null;
                const picked = slackChannels?.find((c) => c.id === channel);
                if (picked?.isMember === true) return <p className="text-xs text-muted-foreground" data-room-slack-member="yes">LP Studio is in #{picked.name}.</p>;
                const how = <>In Slack, open {picked ? `#${picked.name}` : "the channel"} and send <code className="rounded bg-muted px-1 py-0.5 font-mono">/invite @LP Studio</code>.</>;
                if (picked?.isMember === false)
                  return (
                    <div className="max-w-xl space-y-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900" role="alert" data-room-slack-member="no">
                      <p><span className="font-medium">LP Studio isn’t in #{picked.name} yet, so nothing can post there.</span> {how}</p>
                      <Button size="sm" variant="outline" className="h-7" disabled={slackChecking} onClick={recheckSlack}>{slackChecking ? "Checking…" : "Check again"}</Button>
                    </div>
                  );
                return <p className="max-w-xl text-xs text-muted-foreground" data-room-slack-member="unknown">LP Studio can only post in channels it has been invited to. {how}</p>;
              })()}
              {slackChannels && slackChannels.length === 0 && <p className="text-xs text-muted-foreground">Slack isn’t connected, or it has no channels to list. <a href="/sales/slack" className="underline">Connect Slack</a>, or paste a channel ID.</p>}
                </>
              );
              const connectionFields = (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block space-y-1 text-xs">
                      <span className="font-medium text-muted-foreground">Salesforce account ID</span>
                      <Input value={sfdcId} onChange={(e) => setSfdcId(e.target.value)} />
                    </label>
                    <label className="block space-y-1 text-xs">
                      <span className="font-medium text-muted-foreground">Asana project ID, if not the workspace’s</span>
                      <Input value={asanaProject} onChange={(e) => setAsanaProject(e.target.value)} />
                    </label>
                    <label className="block space-y-1 text-xs">
                      <span className="font-medium text-muted-foreground">Who to mention for RevOps</span>
                      <Input value={revopsMention} onChange={(e) => setRevopsMention(e.target.value)} />
                    </label>
                  </div>
              );
              const visitAlert = (
                <>
              {data.isWorkspace && (
                <label className="flex items-start gap-2 text-sm" data-room-visit-alert>
                  <CheckSwitch
                    className="mt-0.5 h-4 w-4"
                    checked={!!data.visitAlert}
                    onChange={async (e) => {
                      await run(send(`${base}/settings`, "PATCH", { visitAlert: e.target.checked }));
                    }}
                  />
                  <span>
                    <span className="font-medium">Post in Slack when the customer visits</span>
                    <span className="block text-xs text-muted-foreground">At most once per person every six hours. Your own team never triggers it.</span>
                  </span>
                </label>
              )}
                </>
              );
              const savedNote = (key: "notify" | "connections") => (
                <>
                  {saved === key && !errAt[key] && <span className="text-sm text-muted-foreground">Saved</span>}
                  {failed(key)}
                </>
              );
              if (!isPage)
                return (
                  <Fold nav="notify" data-room-notify-fold title="Notifications and connections" about="How your team hears about activity here, and what this hub is connected to." hint={[notifyVia === "slack" ? "Slack" : notifyVia === "email" ? "Email to the account owner" : "Slack and email", ...(data.isWorkspace ? ["Salesforce, Asana"] : [])].join(" · ")}>
                    {notifyFields}
                    {data.isWorkspace && (
                      <details className="text-xs" open={!!(revopsMention || asanaProject || sfdcId) || undefined}>
                        <summary className="cursor-pointer font-medium text-muted-foreground">Salesforce, Asana and RevOps</summary>
                        <div className="mt-3">{connectionFields}</div>
                      </details>
                    )}
                    <div className="flex items-center gap-3">
                      <Button size="sm" variant="brand" onClick={() => saveSettings("notify", "connections")}>Save changes</Button>
                      {savedNote("connections")}
                    </div>
                    {data.isWorkspace && <OutreachSetting pageId={pageId} />}
                    {visitAlert}
                  </Fold>
                );
              return (
                <>
                  <Fold nav="notify" data-room-notify-fold title="Notifications" hint={notifyVia === "slack" ? "Slack" : notifyVia === "email" ? "Email" : "Slack and email"}>
                    {notifyFields}
                    <div className="flex items-center gap-3">
                      <Button size="sm" variant="brand" onClick={() => saveSettings("notify")}>Save changes</Button>
                      {savedNote("notify")}
                    </div>
                    {visitAlert}
                  </Fold>
                  {data.isWorkspace && (
                    <Fold nav="connections" data-room-connections-fold title="Connections">
                      {connectionFields}
                      <div className="flex items-center gap-3">
                        <Button size="sm" variant="brand" onClick={() => saveSettings("connections")}>Save changes</Button>
                        {savedNote("connections")}
                      </div>
                      <OutreachSetting pageId={pageId} />
                    </Fold>
                  )}
                  {hub && (
                    <Fold nav="hub" title="Publish and archive" hint={hub.live ? "Live" : "Draft"} data-room-hub-fold>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium">{hub.live ? "The customer can open this workspace" : "Only your team can see this workspace"}</p>
                          {hub.live && hub.url && <p className="truncate text-xs text-muted-foreground">{hub.url.replace(/^https?:\/\//, "")}</p>}
                        </div>
                        <span className="flex flex-wrap items-center gap-2">
                          {hub.live && hub.onCopy && <Button size="sm" variant="outline" onClick={hub.onCopy}>Copy link</Button>}
                          <Button size="sm" variant={hub.live ? "outline" : "brand"} disabled={hub.busy} onClick={() => hub.onPublish(!hub.live)} data-room-hub-publish>
                            {hub.busy ? "Working…" : hub.live ? "Unpublish" : "Publish"}
                          </Button>
                        </span>
                      </div>
                      {hub.onArchive && (
                        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-5">
                          <p className="text-sm font-medium">Archive this workspace</p>
                          <Button size="sm" variant="outline" className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={hub.onArchive} data-room-archive>Archive…</Button>
                        </div>
                      )}
                    </Fold>
                  )}
                </>
              );
            })()}
          </UnsavedSettings.Provider>
          </SettingsShell>
          </>
        )}
        </HubFrame>
        </SettingsNav.Provider>
        </PageCards.Provider>
      </CardContent>
    </Card>
  );
}

const REQUEST_STATUS: [string, string][] = [["new", "Received"], ["in_progress", "In progress"], ["review", "Ready for their review"], ["done", "Done"]];
const REQUEST_KIND: Record<string, string> = { asset_change: "Asset change", marketing: "Marketing", training: "Training", event: "Event", reporting: "Reporting", other: "Other" };

function RequestRow({ q, onSave }: { q: RoomDetail["requests"][number]; onSave: (patch: { status?: string; owner?: string; due?: string; reply?: string }) => void }) {
  const [owner, setOwner] = useState(q.owner ?? "");
  const [due, setDue] = useState(q.due ?? "");
  const [reply, setReply] = useState(q.reply ?? "");
  // Replying, owner and due date stay out of the way until someone wants them. A new request opens ready to answer.
  const [editing, setEditing] = useState(false);
  useEffect(() => setReply(q.reply ?? ""), [q.reply]);
  const meta = [REQUEST_KIND[q.kind] ?? "Other", q.requestedBy, fmtDate(q.createdAt), q.owner ? `Owner: ${q.owner}` : "", q.due ? `Due: ${q.due}` : ""].filter(Boolean).join(" · ");
  return (
    <div className="px-3 py-2.5" data-room-request-row={q.status}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{q.subject}</p>
          <p className="truncate text-xs text-muted-foreground">
            {meta}
            {q.asanaTaskGid && !q.asanaTaskGid.startsWith("fake-") && (
              <>
                {" · "}
                <a className="underline" href={`https://app.asana.com/0/0/${q.asanaTaskGid}`} target="_blank" rel="noreferrer">In Asana</a>
              </>
            )}
          </p>
        </div>
        <select className="h-8 rounded-md border bg-background px-2 text-sm" value={q.status} onChange={(e) => onSave({ status: e.target.value })} aria-label={`Status of ${q.subject}`}>
          {REQUEST_STATUS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <Button size="sm" variant={editing || q.reply ? "ghost" : "outline"} className={`h-8 ${editing || q.reply ? "text-muted-foreground" : ""}`} aria-expanded={editing} onClick={() => setEditing((v) => !v)} data-room-request-edit>
          {editing ? "Close" : q.reply ? "Replied · edit" : "Reply"}
        </Button>
      </div>
      {q.details && <p className={`mt-1 whitespace-pre-wrap text-sm text-muted-foreground ${editing ? "" : "line-clamp-2"}`}>{q.details}</p>}
      {q.reply && !editing && <p className="mt-1.5 line-clamp-2 whitespace-pre-wrap rounded-md bg-muted/60 px-2.5 py-1.5 text-sm" data-room-request-reply><span className="text-xs text-muted-foreground">{q.replyBy || "You"} replied: </span>{q.reply}</p>}
      {editing && (
        <div className="mt-2 space-y-2">
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Reply to {q.requestedBy} (they see it on this request in their workspace)</span>
            <textarea className="min-h-[72px] w-full rounded-md border bg-background px-3 py-2 text-sm" value={reply} onChange={(e) => setReply(e.target.value)} maxLength={2000} data-room-request-reply-input />
          </label>
          <div className="flex flex-wrap items-end gap-2">
            <Button size="sm" variant="brand" disabled={reply.trim() === (q.reply ?? "").trim()} onClick={() => onSave({ reply: reply.trim() })} data-room-request-reply-send>{q.reply ? "Update reply" : "Send reply"}</Button>
            <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Owner</span><Input value={owner} onChange={(e) => setOwner(e.target.value)} onBlur={() => owner !== (q.owner ?? "") && onSave({ owner })} className="h-8 w-44" /></label>
            <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Due</span><Input value={due} onChange={(e) => setDue(e.target.value)} onBlur={() => due !== (q.due ?? "") && onSave({ due })} className="h-8 w-32" /></label>
          </div>
        </div>
      )}
    </div>
  );
}

function WinsSection({ base, wins, run }: { base: string; wins: NonNullable<RoomDetail["wins"]>; run: (p: Promise<string | null>) => Promise<boolean> }) {
  const [headline, setHeadline] = useState("");
  const [body, setBody] = useState("");
  return (
    <section className="space-y-2">
      <form
        className="space-y-2 rounded-md border p-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (body.trim() && (await run(send(`${base}/wins`, "POST", { headline: headline.trim(), body: body.trim() })))) {
            setHeadline("");
            setBody("");
          }
        }}
      >
        <label className="block space-y-1 text-xs flex-1"><span className="font-medium text-muted-foreground">Headline (optional)</span><Input value={headline} onChange={(e) => setHeadline(e.target.value)} className="h-8 text-sm" /></label>
        <label className="block space-y-1 text-xs flex-1"><span className="font-medium text-muted-foreground">Win</span><Input value={body} onChange={(e) => setBody(e.target.value)} className="h-8 text-sm" /></label>
        <Button type="submit" size="sm" variant="brand" disabled={!body.trim()}>Post to the workspace</Button>
      </form>
      {wins.length > 0 && (
        <div className="divide-y rounded-md border">
          {wins.map((w) => (
            <div key={w.id} className="flex items-start justify-between gap-2 px-3 py-2">
              <div className="min-w-0">
                <p className="text-sm">{w.headline ? <strong>{w.headline}. </strong> : null}{w.body}</p>
                <p className="text-xs text-muted-foreground">{w.by} · {fmtDate(w.createdAt)} · {w.likes} likes · {w.comments.length} comments</p>
              </div>
              <Button size="sm" variant="ghost" className="h-8 w-8 shrink-0 p-0 text-muted-foreground" aria-label="Remove this win" onClick={() => run(send(`${base}/wins/${w.id}`, "DELETE"))}><X className="h-4 w-4" /></Button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * Calendar and minutes: connect a Google Calendar, hide a meeting from the
 * customer, and review the minutes drafted from a meeting's notes. A draft is
 * the team's only; Publish is what shows it to the customer.
 */
function CalendarSection({ base, calendar, events, hasDomain, refresh, onAccess }: { /** On the hub's page the customer's domain is set under Access: go there instead of asking for it again here. */ onAccess?: () => void; base: string; calendar: RoomDetail["calendar"]; events: RoomEventRow[]; hasDomain: boolean; refresh: () => Promise<void> }) {
  const [calId, setCalId] = useState(calendar?.id ?? "");
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [domain, setDomain] = useState("");
  /** The "add the domain first" message is already shown once, as a form; don't repeat it. */
  const domainFirst = (m: string | null | undefined) => !hasDomain && !!m && /email domain/i.test(m);
  useEffect(() => setCalId(calendar?.id ?? ""), [calendar?.id]);

  const { data: google, refetch: refetchGoogle } = useQuery({
    queryKey: ["google-connection"],
    queryFn: async () => {
      const r = await fetch("/api/lp/google/status");
      if (!r.ok) throw new Error("status");
      return (await r.json()) as {
        configured: boolean;
        setup?: { source: "workspace" | "signin"; redirectUri: string; clientIdTail: string; problem: string | null } | null;
        connection: { googleEmail: string; status: string; lastError: string | null } | null;
      };
    },
  });
  // Back from Google's consent screen: say how it went, then tidy the address bar.
  useEffect(() => {
    const u = new URL(window.location.href);
    const outcome = u.searchParams.get("google");
    if (!outcome) return;
    const msg: Record<string, string> = {
      connected: "Google is connected. Choose “Use my calendar for this workspace” to start.",
      declined: "Google wasn’t connected: the request was cancelled.",
      missing_access: "Google wasn’t connected: both permissions (calendar and docs, read-only) need to stay ticked.",
      failed: "Google couldn’t be connected. Try again.",
    };
    if (outcome === "connected") setNote(msg.connected);
    else setErr(msg[outcome] ?? msg.failed);
    u.searchParams.delete("google");
    window.history.replaceState(null, "", u.toString());
  }, []);

  const connectGoogle = async () => {
    setBusy(true);
    const r = await fetch(`/api/lp/google/auth-url?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    const j = (await r.json().catch(() => ({}))) as { url?: string; error?: string };
    if (r.ok && j.url) window.location.href = j.url;
    else {
      setErr(j.error ?? "Could not start the Google connection");
      setBusy(false);
    }
  };
  const disconnectGoogle = async () => {
    // The connection is the rep's own, shared by every hub (and by sending from Gmail), not this hub's.
    if (!window.confirm("Disconnect your Google account from every workspace?\n\nThis is not just for this workspace: every workspace that reads your calendar stops, and sending from your Gmail stops too. Meetings already in the workspaces stay.")) return;
    setBusy(true);
    setErr((await send("/api/lp/google/connection", "DELETE")) ?? "");
    setNote("Google disconnected. Workspaces that were reading your calendar have stopped; meetings already in them stay.");
    setBusy(false);
    await Promise.all([refetchGoogle(), refresh()]);
  };

  /** Save which calendar the room reads (through `via`), then read it. */
  const connect = async (via?: "mine" | null) => {
    setBusy(true);
    setNote("");
    const id = via === null ? "" : calId.trim() || (via === "mine" ? "primary" : "");
    let e = await send(`${base}/settings`, "PATCH", { calendarId: id, ...(via !== undefined ? { calendarConnection: via } : {}) });
    if (!e && id) {
      const r = await fetch(`${base}/calendar/sync`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const j = (await r.json().catch(() => ({}))) as { note?: string; error?: string };
      if (r.ok) setNote(j.note ?? "Calendar read.");
      else e = j.error ?? "Could not read the calendar";
    } else if (!e) setNote("This workspace stopped reading the calendar. Meetings already in the workspace stay.");
    setErr(e ?? "");
    setBusy(false);
    await refresh();
  };
  const patch = async (id: number, body: unknown) => {
    const e = await send(`${base}/events/${id}`, "PATCH", body);
    setErr(e ?? "");
    await refresh();
    return !e;
  };

  const drafts = events.filter((e) => e.minutesStatus === "draft");
  const now = Date.now();
  const upcoming = events.filter((e) => new Date(e.startsAt).getTime() >= now).reverse();
  const past = events.filter((e) => new Date(e.startsAt).getTime() < now);

  return (
    <section className="space-y-2">
      <h4 className="text-sm font-semibold">Calendar and minutes{drafts.length > 0 ? ` · ${drafts.length} draft${drafts.length === 1 ? "" : "s"} to review` : ""}</h4>
      <p className="text-sm text-muted-foreground">Connect your Google Calendar and meetings with this customer appear in their workspace. After each one you get draft minutes to check, and nothing reaches the customer until you publish it.</p>
      {!hasDomain && onAccess && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 p-3" data-room-calendar-domain>
          <p className="text-sm text-amber-900">Meetings are matched by the customer’s email domain, and none is set yet.</p>
          <Button size="sm" variant="outline" className="bg-white" onClick={onAccess}>Set it under Access</Button>
        </div>
      )}
      {!hasDomain && !onAccess && (
        <form
          className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3"
          data-room-calendar-domain
          onSubmit={async (e) => {
            e.preventDefault();
            const list = domain.split(/[\s,]+/).map((d) => d.trim()).filter(Boolean);
            if (list.length === 0) return;
            setBusy(true);
            const error = await send(`${base}/settings`, "PATCH", { allowedDomains: list });
            setErr(error ?? "");
            setNote(error ? "" : "Saved. Now read the calendar.");
            setBusy(false);
            if (!error) {
              setDomain("");
              await refresh();
            }
          }}
        >
          <p className="text-sm text-amber-900">Customer’s email domain</p>
          <div className="flex flex-wrap items-center gap-2">
            <Input value={domain} onChange={(e) => setDomain(e.target.value)} className="h-8 max-w-xs bg-white text-sm" aria-label="Customer email domain" />
            <Button type="submit" size="sm" variant="brand" disabled={busy || !domain.trim()}>Save domain</Button>
          </div>
        </form>
      )}
      <div className="space-y-2 rounded-md border p-3">
        {google?.connection ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm">
              Your Google account: <span className="font-medium">{google.connection.googleEmail}</span>
              {google.connection.status !== "connected" && <span className="text-amber-700"> · needs reconnecting</span>}
            </span>
            {google.connection.status === "connected" ? (
              <Button size="sm" variant="brand" disabled={busy} onClick={() => connect("mine")}>{calendar?.connection?.mine ? "Read my calendar now" : "Use my calendar for this workspace"}</Button>
            ) : (
              <Button size="sm" variant="brand" disabled={busy} onClick={connectGoogle}>Reconnect Google</Button>
            )}
            <Button size="sm" variant="ghost" disabled={busy} onClick={disconnectGoogle} data-room-google-disconnect>Disconnect Google from all workspaces…</Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="brand" disabled={busy || google?.configured === false} onClick={connectGoogle}>Connect Google</Button>
            {google?.configured === false && <span className="text-xs text-muted-foreground">Google isn’t set up on this server yet.</span>}
          </div>
        )}
        {google?.setup?.problem && (
          <p className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-900" data-room-google-setup>Setup problem: {google.setup.problem}</p>
        )}
        {calendar?.connection && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>
              This workspace reads {calendar.connection.mine ? "your" : `${calendar.connection.googleEmail}’s`} calendar{calendar.id && calendar.id !== "primary" ? ` (${calendar.id})` : ""}. Last read {fmtDate(calendar.syncedAt) || "never"}{calendar.note && !domainFirst(calendar.note) ? ` · ${calendar.note}` : ""}
            </span>
            <button type="button" className="underline" disabled={busy} onClick={() => connect(null)}>Stop reading</button>
          </div>
        )}
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">Use a shared calendar instead of the main one</summary>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Calendar ID</span><Input className="max-w-sm" value={calId} onChange={(e) => setCalId(e.target.value)} aria-label="Google Calendar ID" /></label>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => connect()}>Save and read</Button>
          </div>
        </details>
      </div>
      {note && !domainFirst(note) && <p className="text-sm text-muted-foreground">{note}</p>}
      {err && !domainFirst(err) && <p className="text-sm text-destructive">{err}</p>}

      {events.length > 0 && (
        <div className="divide-y rounded-md border">
          {[...upcoming, ...past].map((e) => (
            <div key={e.id} className="px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{e.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {e.allDay ? new Date(e.startsAt).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" }) : fmtDate(e.startsAt)}
                    {e.attendees ? ` · ${e.attendees}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {e.hidden && <Badge variant="outline">Hidden from customer</Badge>}
                  {e.minutesStatus === "draft" && <Badge variant="secondary">Minutes draft</Badge>}
                  {e.minutesStatus === "published" && <Badge>Minutes published</Badge>}
                  {new Date(e.startsAt).getTime() < now && e.minutesStatus !== "dismissed" && (
                    <Button size="sm" variant="outline" onClick={() => setOpenId(openId === e.id ? null : e.id)}>
                      {e.minutesStatus === "draft" ? "Review" : e.minutesStatus === "published" ? "Edit minutes" : "Write minutes"}
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => patch(e.id, { hidden: !e.hidden })}>{e.hidden ? "Show" : "Hide"}</Button>
                </div>
              </div>
              {openId === e.id && <MinutesEditor event={e} onSave={(body) => patch(e.id, body)} onClose={() => setOpenId(null)} />}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function MinutesEditor({ event, onSave, onClose }: { event: RoomEventRow; onSave: (body: unknown) => Promise<boolean>; onClose: () => void }) {
  const [summary, setSummary] = useState(event.minutes?.summary ?? "");
  const [decisions, setDecisions] = useState((event.minutes?.decisions ?? []).join("\n"));
  const [actions, setActions] = useState(actionsToText(event.minutes?.actions ?? []));
  const minutes = () => ({ summary, decisions: decisions.split("\n").map((d) => d.trim()).filter(Boolean), actions: textToActions(actions) });
  const area = "w-full rounded-md border bg-background px-2 py-1.5 text-sm";
  return (
    <div className="mt-2 space-y-2 rounded-md bg-muted/40 p-3">
      <p className="text-xs text-muted-foreground">
        {event.minutesStatus === "draft" && event.hasNotes ? "Drafted from the meeting’s notes. Read it before publishing: remove anything internal." : "Everything here is shown to the customer once published."}
      </p>
      <label className="block space-y-1 text-xs font-medium">Summary<textarea className={area} rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} /></label>
      <label className="block space-y-1 text-xs font-medium">Decisions, one per line<textarea className={area} rows={3} value={decisions} onChange={(e) => setDecisions(e.target.value)} /></label>
      <label className="block space-y-1 text-xs font-medium">Action items, one per line: action | owner | due. Start a line with “x ” when it is done.<textarea className={area} rows={4} value={actions} onChange={(e) => setActions(e.target.value)} /></label>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="brand" onClick={async () => { if (await onSave({ minutes: minutes(), minutesStatus: "published" })) onClose(); }}>
          {event.minutesStatus === "published" ? "Save" : "Publish to the customer"}
        </Button>
        {event.minutesStatus !== "published" && <Button size="sm" variant="outline" onClick={async () => { if (await onSave({ minutes: minutes(), minutesStatus: "draft" })) onClose(); }}>Save draft</Button>}
        {event.minutesStatus === "published" && <Button size="sm" variant="outline" onClick={async () => { if (await onSave({ minutesStatus: "draft" })) onClose(); }}>Unpublish</Button>}
        {event.minutesStatus === "draft" && <Button size="sm" variant="ghost" onClick={async () => { if (await onSave({ minutesStatus: "dismissed" })) onClose(); }}>Discard</Button>}
        <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
      </div>
    </div>
  );
}

const fmtDuration = (seconds: number) => (seconds < 60 ? `${seconds}s` : seconds < 3600 ? `${Math.round(seconds / 60)} min` : `${(seconds / 3600).toFixed(1)} hr`);
const ACTION_LABEL: Record<string, string> = { view: "viewed", open: "opened", download: "downloaded", time: "spent time on" };

/** Who opened which launch-kit item, for how long, and when. Last 90 days. */
function EngagementSection({ engagement, kitName = "the launch kit" }: { engagement: RoomDetail["engagement"]; kitName?: string }) {
  const [showAll, setShowAll] = useState(false);
  const assets = engagement?.assets ?? [];
  const recent = engagement?.recent ?? [];
  return (
    <section className="space-y-2">
      <p className="text-sm text-muted-foreground">Who opened what in {kitName}, and for how long. Last 90 days.</p>
      {assets.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing has been opened yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="px-3 py-2 font-medium">Asset</th>
                <th className="px-3 py-2 font-medium">Opened</th>
                <th className="px-3 py-2 font-medium">Downloads</th>
                <th className="px-3 py-2 font-medium">Time</th>
                <th className="px-3 py-2 font-medium">Who</th>
                <th className="px-3 py-2 font-medium">Last</th>
              </tr>
            </thead>
            <tbody>
              {(showAll ? assets : assets.slice(0, 8)).map((a) => (
                <tr key={a.key} className="border-b last:border-0">
                  <td className="px-3 py-2 font-medium">{a.title}</td>
                  <td className="px-3 py-2 tabular-nums">{a.views}</td>
                  <td className="px-3 py-2 tabular-nums">{a.downloads}</td>
                  <td className="px-3 py-2 tabular-nums">
                    {a.seconds > 0 ? fmtDuration(a.seconds) : "—"}
                    {a.maxProgress > 0 ? ` · watched ${a.maxProgress}%` : ""}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">{[...a.people, ...(a.anonymous > 0 ? [`${a.anonymous} not identified`] : [])].join(", ") || "—"}</td>
                  <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">{fmtDate(a.lastAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {assets.length > 8 && <button type="button" className="text-xs underline" onClick={() => setShowAll((v) => !v)}>{showAll ? "Show fewer" : `Show all ${assets.length}`}</button>}
      {recent.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-xs text-muted-foreground">Latest activity</summary>
          <ul className="mt-2 space-y-1 text-muted-foreground">
            {recent.map((r, i) => (
              <li key={i}>
                <span className="text-foreground">{r.who ?? "Someone not identified"}</span> {ACTION_LABEL[r.action] ?? r.action} <span className="text-foreground">{r.title}</span>
                {r.action === "time" && r.value ? ` (${fmtDuration(r.value)})` : ""} · {fmtDate(r.at)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/**
 * Launch assets made from what the room already knows (both names, both logos,
 * the cover photo): the partnership one-pager and two social graphics. Each is
 * generated here, uploaded, and filed into the room's launch kit.
 */
function LaunchAssetsSection({ pageId, kit, refresh, onKitAssets, onKitLink, expansion = false }: { /** Past the rollout: these are marketing assets, not a launch. */ expansion?: boolean; pageId: number; kit: NonNullable<RoomDetail["kit"]>; refresh: () => Promise<void>; onKitAssets?: (assets: RoomKitAssetChange[]) => void; onKitLink?: (link: RoomKitLinkChange) => void }) {
  const [state, setState] = useState<Record<string, "working" | "done" | string>>({});
  const [busy, setBusy] = useState(false);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const SPECS = [
    { key: "partnership-one-pager", kind: "pdf", title: "Partnership one-pager", note: "PDF, from the New partner one-pager template" },
    { key: "social-image-1", kind: "image", title: "Social graphic, link preview", note: "1200 × 627, with the cover photo" },
    { key: "social-image-2", kind: "image", title: "Social graphic, square", note: "1080 × 1080" },
    { key: "media-kit", kind: "pdf", title: "Media kit", note: "PDF: the announcement copy, social posts and links in one document" },
  ] as const;
  /** Which asset the file picker was opened for, and the ones replaced with a rep's own file in this sitting. */
  const replaceRef = useRef<HTMLInputElement>(null);
  const [replacing, setReplacing] = useState<(typeof SPECS)[number] | null>(null);
  const [own, setOwn] = useState<Record<string, true>>({});
  /** Put the rep's own file in the kit in place of the one we make. Same key, so the customer sees one asset, not two. */
  const replaceWith = async (spec: (typeof SPECS)[number], file: File) => {
    const image = file.type.startsWith("image/");
    const pdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    if (spec.kind === "image" ? !image : !pdf) return setState((s) => ({ ...s, [spec.key]: spec.kind === "image" ? "Upload an image (PNG or JPG)" : "Upload a PDF" }));
    if (file.size > (image ? 10 : 50) * 1024 * 1024) return setState((s) => ({ ...s, [spec.key]: image ? "That image is over 10 MB" : "That file is over 50 MB" }));
    setBusy(true);
    setState((s) => ({ ...s, [spec.key]: "working" }));
    try {
      const [{ uploadPdf }, { uploadImage }, { LAUNCH_ASSETS }] = await Promise.all([import("@/components/PdfUploadButton"), import("@/components/ImagePicker"), import("@/lib/room-launch-assets")]);
      const fileUrl = image ? await uploadImage(file) : (await uploadPdf(file)).url;
      const meta = LAUNCH_ASSETS.find((x) => x.key === spec.key);
      const asset = { key: spec.key, kind: spec.kind, title: meta?.title ?? spec.title, description: meta?.description, fileUrl, own: true };
      const r = await fetch(`/api/lp/partner-rooms/${pageId}/kit-asset`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(asset) });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(j.error ?? "Could not add it to the workspace");
      onKitAssets?.([asset]);
      setPreviews((p) => ({ ...p, [spec.key]: fileUrl }));
      setOwn((o) => ({ ...o, [spec.key]: true }));
      setState((s) => ({ ...s, [spec.key]: "done" }));
    } catch (e) {
      setState((s) => ({ ...s, [spec.key]: e instanceof Error ? e.message : "Upload failed" }));
    } finally {
      setBusy(false);
      await refresh();
    }
  };
  const has = (key: string) => kit.assets.some((a) => a.key === key && a.hasFile);
  /** The team's own file sits here: it is never made again, by a button or by itself, until it is removed. */
  const isOwn = (key: string) => !!own[key] || kit.assets.some((a) => a.key === key && a.hasFile && a.own);
  const removeOwn = async (spec: (typeof SPECS)[number]) => {
    if (!window.confirm(`Remove your ${spec.title.toLowerCase()} from the workspace? You can then create ours in its place, or upload another.`)) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/lp/partner-rooms/${pageId}/kit-asset/${spec.key}`, { method: "DELETE" });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) return setState((s) => ({ ...s, [spec.key]: j.error ?? "Could not remove it" }));
      onKitAssets?.([{ key: spec.key, kind: spec.kind, title: spec.title, fileUrl: "", removed: true }]);
      setOwn((o) => { const next = { ...o }; delete next[spec.key]; return next; });
      setPreviews((p) => { const next = { ...p }; delete next[spec.key]; return next; });
      setState((s) => { const next = { ...s }; delete next[spec.key]; return next; });
    } finally {
      setBusy(false);
      await refresh();
    }
  };
  // Files that are the same for every customer: uploaded once for the workspace, added to each room.
  const { data: standard, refetch: refetchStandard } = useQuery({
    queryKey: ["room-standard-assets"],
    queryFn: async () => {
      const r = await fetch("/api/lp/room-standard-assets");
      if (!r.ok) throw new Error("standard");
      return ((await r.json()) as { assets: { key: string; title: string; description: string; fileUrl: string | null; updatedAt: string | null }[] }).assets;
    },
  });
  const [stdNote, setStdNote] = useState("");
  const addStandard = async (replace: boolean) => {
    const r = await fetch(`/api/lp/partner-rooms/${pageId}/standard-assets`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ replace }) });
    const j = (await r.json().catch(() => ({}))) as { added?: string[]; kept?: string[]; missing?: string[]; error?: string };
    setStdNote(
      !r.ok
        ? (j.error ?? "Could not add the standard files")
        : [j.added?.length ? `Added: ${j.added.join(", ")}.` : "", j.kept?.length ? `Kept this workspace’s own file: ${j.kept.join(", ")}.` : "", j.missing?.length ? `Not uploaded yet: ${j.missing.join(", ")}.` : ""].filter(Boolean).join(" ") || "Nothing to add.",
    );
    // Tell the builder (when this panel is open inside it) which files just went into the kit.
    const added = (standard ?? []).filter((a) => a.fileUrl && (j.added ?? []).includes(a.title));
    if (r.ok && added.length) onKitAssets?.(added.map((a) => ({ key: a.key, kind: "pdf", title: a.title, description: a.description, fileUrl: a.fileUrl! })));
    await refresh();
  };

  // The practice microsite: the account's own page if there is one, else a draft from the template; linked in the kit either way.
  const [site, setSite] = useState<{ url: string; title: string; status: string; existing: boolean; pageId: number } | null>(null);
  const [siteNote, setSiteNote] = useState("");
  /** The sign-up page as just found, for the files made in the same run (state has not caught up yet). */
  const siteNow = useRef<{ url: string; published: boolean } | null>(null);
  const ensureSite = async (): Promise<string> => {
    setSiteNote("");
    const r = await fetch(`/api/lp/partner-rooms/${pageId}/practice-site`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const j = (await r.json().catch(() => ({}))) as { url?: string; title?: string; status?: string; existing?: boolean; pageId?: number; error?: string; link?: RoomKitLinkChange };
    if (!r.ok || !j.url || !j.pageId) {
      setSiteNote(j.error ?? "Could not set up the practice microsite");
      return "";
    }
    setSite({ url: j.url, title: j.title ?? "", status: j.status ?? "", existing: !!j.existing, pageId: j.pageId });
    siteNow.current = { url: j.url, published: j.status === "published" };
    if (j.link) onKitLink?.(j.link);
    return j.url;
  };

  /** What the generated files are drawn from: both names' worth of cover settings, as the hub has them now. */
  const basis = { partnerName: kit.partnerName, partnerLogoUrl: kit.partnerLogoUrl, heroImageUrl: kit.heroImageUrl, partnerLogoScale: kit.partnerLogoScale, brandLogoScale: kit.brandLogoScale, partnerLogoOriginal: kit.partnerLogoOriginal, signupUrl: site?.url || kit.signupUrl, signupPublished: site ? site.status === "published" : kit.signupPublished };
  const create = async (asked: readonly string[]) => {
    // Making the whole kit, or remaking what went stale, steps round any file the team uploaded themselves.
    const keys = asked.filter((k) => !isOwn(k));
    if (keys.length === 0) return;
    setBusy(true);
    try {
      // The whole kit starts with the practice microsite, so the one-pager and media kit carry its address.
      const siteUrl = asked.length > 1 ? await ensureSite() : "";
      const [{ createLaunchAsset }, { fetchBrandConfig }] = await Promise.all([import("@/lib/room-launch-assets"), import("@/lib/brand-config")]);
      const brand = await fetchBrandConfig();
      // Files made in this run (the one-pager, the graphics) so the media kit, made last, can link to them.
      const made: Record<string, string> = {};
      for (const key of keys) {
        setState((s) => ({ ...s, [key]: "working" }));
        try {
          const url = await createLaunchAsset(key as "partnership-one-pager", { ...basis, pageId, signupUrl: siteUrl || basis.signupUrl, signupPublished: siteUrl && siteNow.current?.url === siteUrl ? siteNow.current.published : basis.signupPublished, brand, texts: kit.texts ?? [], links: kit.links ?? [], files: kit.assets.filter((x) => !x.hidden && x.kind !== "text" && x.kind !== "link" && x.key !== "media-kit" && (x.hasFile || keys.includes(x.key))).map((x) => ({ title: x.title, url: made[x.key] ?? x.url ?? "" })) });
          made[key] = url;
          setPreviews((p) => ({ ...p, [key]: url }));
          const { LAUNCH_ASSETS, launchAssetSignature } = await import("@/lib/room-launch-assets");
          const spec = LAUNCH_ASSETS.find((x) => x.key === key);
          if (spec) onKitAssets?.([{ key, kind: spec.kind, title: spec.title, description: spec.description, fileUrl: url, madeFrom: launchAssetSignature(spec.key, basis) }]);
          setState((s) => ({ ...s, [key]: "done" }));
        } catch (e) {
          setState((s) => ({ ...s, [key]: e instanceof Error ? e.message : "Could not create it" }));
        }
      }
      // "Create launch kit" also brings in the standard guides (a room's own file is kept).
      if (asked.length > 1) await addStandard(false);
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  // A room created automatically from the signed-accounts sheet gets its kit made the first time someone on the
  // team opens this tab (the files are built in the browser, so the hourly check can't make them itself).
  const autoRan = useRef(false);
  useEffect(() => {
    if (autoRan.current || !kit.automatic || !kit.partnerName || busy) return;
    if (SPECS.some((a) => has(a.key))) return;
    const flag = `lp-room-kit-auto-${pageId}`;
    try {
      if (sessionStorage.getItem(flag)) return;
      sessionStorage.setItem(flag, "1");
    } catch {
      /* no storage: run once per mount */
    }
    autoRan.current = true;
    void create(SPECS.map((a) => a.key));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kit.automatic, kit.partnerName, pageId]);

  // A generated file made from an older name, logo, logo size or cover photo is made again here, on its own.
  // (A rep's own upload carries no record of what it was made from, so it is never touched.)
  const remadeFor = useRef("");
  useEffect(() => {
    if (busy || !kit.partnerName) return;
    let cancelled = false;
    void import("@/lib/room-launch-assets").then(({ staleLaunchAssets }) => {
      const stale = staleLaunchAssets(kit.assets, basis);
      const mark = `${stale.join(",")}|${JSON.stringify(basis)}`;
      if (cancelled || !stale.length || remadeFor.current === mark) return;
      remadeFor.current = mark;
      void create(stale);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kit.assets, kit.partnerName, kit.partnerLogoUrl, kit.heroImageUrl, kit.partnerLogoScale, kit.brandLogoScale, kit.partnerLogoOriginal, kit.signupUrl, kit.signupPublished, site?.status, busy]);

  const missing = [!kit.partnerName && "the customer’s name", !kit.partnerLogoUrl && "the customer’s logo (their name is used instead)", !kit.heroImageUrl && "a cover photo (the link-preview graphic is made without one)"].filter(Boolean) as string[];
  return (
    <section className="space-y-2">
      {/* The one button that makes everything comes first; the rows under it are for making or replacing a single file. */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="text-sm font-semibold">{expansion ? "Marketing assets" : "Launch assets"}</h4>
          <p className="text-sm text-muted-foreground">
            Made for {kit.partnerName || "this customer"} from the workspace’s names, logos and cover photo. Have your own version? Upload it in its place: your file is kept, and never remade, until you remove it.
          </p>
        </div>
        <Button size="sm" variant="brand" disabled={busy || !kit.partnerName} onClick={() => create(SPECS.map((a) => a.key))}>
        {busy ? "Creating…" : expansion ? "Create marketing assets" : "Create launch kit"}
      </Button>
      </div>
      <p className="-mt-1 text-xs text-muted-foreground">Finds or drafts the practice microsite, creates the one-pager, both graphics and the media kit, and adds the standard files.</p>
      {missing.length > 0 && <p className="text-xs text-amber-700">Not set on the page yet: {missing.join("; ")}.</p>}
      {!!basis.signupUrl && basis.signupPublished === false && (
        <p className="text-xs text-amber-700" data-room-signup-draft>The practice sign-up page is still a draft, so the one-pager’s QR code and footer point to your own site for now. Publish the page and the one-pager is made again with its address.</p>
      )}
      <input
        ref={replaceRef}
        type="file"
        accept={replacing?.kind === "image" ? "image/png,image/jpeg,image/webp" : "application/pdf,.pdf"}
        className="hidden"
        data-room-asset-file
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file && replacing) void replaceWith(replacing, file);
        }}
      />
      <div className="divide-y rounded-md border">
        {SPECS.map((a) => {
          const st = state[a.key];
          return (
            <div key={a.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0">
                <p className="text-sm font-medium">{a.title}</p>
                <p className="text-xs text-muted-foreground">
                  {a.note}
                  {st && st !== "working" && st !== "done" ? <span className="text-destructive"> · {st}</span> : null}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {st === "done" || has(a.key) ? <Badge variant="secondary" data-room-asset-state={isOwn(a.key) ? "own" : "made"}>{isOwn(a.key) ? "Your file" : st === "done" ? "Created" : "In the kit"}</Badge> : null}
                {previews[a.key] && <a className="text-xs underline" href={previews[a.key]} target="_blank" rel="noreferrer">Open</a>}
                {isOwn(a.key) ? (
                  <Button size="sm" variant="ghost" className="text-muted-foreground" disabled={busy} onClick={() => void removeOwn(a)} title="Take your file out, so ours can be created in its place" data-room-asset-remove={a.key}>
                    Remove my file
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" disabled={busy || !kit.partnerName} onClick={() => create([a.key])}>
                    {st === "working" ? "Working…" : has(a.key) || st === "done" ? "Create again" : "Create"}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1"
                  disabled={busy}
                  title={`Upload your own ${a.kind === "image" ? "image" : "PDF"} to use in place of this one`}
                  data-room-asset-replace={a.key}
                  onClick={() => {
                    setReplacing(a);
                    // The accept list follows the asset: let it update before the picker opens.
                    setTimeout(() => replaceRef.current?.click(), 0);
                  }}
                >
                  <Upload className="h-3.5 w-3.5" /> {has(a.key) || st === "done" ? "Replace" : "Upload your own"}
                </Button>
              </div>
            </div>
          );
        })}
      </div>
      {/* Standard files are managed once for the workspace; here there is only the button that brings them into this hub. */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2" data-room-standard-files>
        <p className="min-w-0 text-sm">
          <span className="font-medium">Standard files</span>{" "}
          <span className="text-xs text-muted-foreground">
            {(standard ?? []).filter((a) => has(a.key)).length} of {(standard ?? []).length} in this workspace · managed under <a className="underline" href="/settings/partnerships">Settings → Partnerships</a>
          </span>
        </p>
        <Button size="sm" variant="outline" disabled={busy || !(standard ?? []).some((a) => a.fileUrl)} title={(standard ?? []).some((a) => a.fileUrl) ? undefined : "No standard files have been uploaded for the workspace yet. Add them under Settings, Partnerships."} onClick={() => addStandard(false)}>Add standard files</Button>
      </div>
      {stdNote && <p className="text-xs text-muted-foreground">{stdNote}</p>}
      <Fold title="Practice microsite" hint={site ? `${site.existing ? "Found" : "Drafted"}: ${site.title}` : "The page this customer’s practices sign up on"} data-room-practice-site>
        <p className="text-xs text-muted-foreground">The page this customer’s practices sign up on. If the account already has one it is linked here; if not, a draft is made from your practice-microsite template with their name filled in.</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={busy || !kit.partnerName} onClick={async () => { setBusy(true); try { await ensureSite(); await refresh(); } finally { setBusy(false); } }}>Find or create it</Button>
          {site && (
            <span className="text-xs text-muted-foreground">
              {site.existing ? "Found" : "Drafted"}: <a className="underline" href={`/builder/${site.pageId}`}>{site.title}</a> ({site.status === "published" ? "published" : "a draft: review and publish it"}) · {site.url.replace(/^https?:\/\//, "")}
            </span>
          )}
          {siteNote && <span className="text-xs text-destructive">{siteNote}</span>}
        </div>
      </Fold>

    </section>
  );
}

/**
 * Automatic rooms (for the whole workspace, not just this page): watch a sheet
 * tab of signed accounts and create a draft room for each account added to it.
 */
/** Upload the launch-kit files that are the same for every customer (workspace-wide). */
export function StandardFilesManager() {
  const { data: standard, refetch } = useQuery({
    queryKey: ["room-standard-assets"],
    queryFn: async () => {
      const r = await fetch("/api/lp/room-standard-assets");
      if (!r.ok) throw new Error("standard");
      return ((await r.json()) as { assets: { key: string; title: string; description: string; fileUrl: string | null; updatedAt: string | null }[] }).assets;
    },
  });
  const [note, setNote] = useState("");
  const save = async (key: string, fileUrl: string) => {
    const e = await send(`/api/lp/room-standard-assets/${key}`, "PUT", { fileUrl });
    setNote(e ?? "Saved. New workspaces get this file; add it to an existing workspace from that workspace’s Launch kit tab (Marketing, once it is past its rollout).");
    await refetch();
  };
  return (
    <section className="space-y-2">
      <h4 className="text-sm font-semibold">Standard launch files</h4>
      <p className="text-sm text-muted-foreground">Files that are the same for every customer. Upload each one once; it is attached to every new workspace, and can be added to any existing room.</p>
      <div className="divide-y rounded-md border">
        {(standard ?? []).map((a) => (
          <div key={a.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
            <div className="min-w-0">
              <p className="text-sm font-medium">{a.title}</p>
              <p className="text-xs text-muted-foreground">
                {a.description} · {a.fileUrl ? <>uploaded {fmtDate(a.updatedAt)} · <a className="underline" href={a.fileUrl} target="_blank" rel="noreferrer">Open</a></> : "not uploaded yet"}
              </p>
            </div>
            <PdfUploadButton label={a.fileUrl ? "Replace" : "Upload PDF"} onUploaded={(r) => void save(a.key, r.url)} />
          </div>
        ))}
      </div>
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
    </section>
  );
}

export function AutomaticRoomsSection() {
  const { data, refetch } = useQuery({
    queryKey: ["room-autocreate"],
    queryFn: async () => {
      const r = await fetch("/api/lp/room-autocreate");
      if (!r.ok) throw new Error("autocreate");
      return (await r.json()) as { enabled: boolean; sheetId: string | null; sheetTab: string | null; practicesTab: string | null; ownersTab?: string | null; alertOwner?: boolean; alertEmails?: string[]; logEnabled?: boolean; logSheetId?: string | null; logTab?: string | null; kitSheetId?: string | null; kitTab?: string | null; asanaProjectGid?: string | null; asanaAssigneeGid?: string | null; hubTemplate?: { id: number; label: string } | null; sfdcField?: string | null; syncedAt: string | null; note: string | null; shareWith?: string | null; accounts: { key: string; name: string; signedDate: string | null; owner: string | null; sfdcId?: string | null; pageId: number | null }[] };
    },
  });
  const [sheet, setSheet] = useState("");
  const [tab, setTab] = useState("");
  const [practicesTab, setPracticesTab] = useState("");
  const [ownersTab, setOwnersTab] = useState("");
  const [alertOwner, setAlertOwner] = useState(false);
  const [alertEmails, setAlertEmails] = useState("");
  const [logEnabled, setLogEnabled] = useState(true);
  const [logSheet, setLogSheet] = useState("");
  const [logTab, setLogTab] = useState("");
  const [kitSheet, setKitSheet] = useState("");
  const [kitTab, setKitTab] = useState("");
  const [asanaProject, setAsanaProject] = useState("");
  const [asanaAssignee, setAsanaAssignee] = useState("");
  const [sfdcField, setSfdcField] = useState("");
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    if (!data) return;
    setSheet(data.sheetId ? `https://docs.google.com/spreadsheets/d/${data.sheetId}` : "");
    setTab(data.sheetTab ?? "");
    setPracticesTab(data.practicesTab ?? "");
    setOwnersTab(data.ownersTab ?? "");
    setAlertOwner(!!data.alertOwner);
    setAlertEmails((data.alertEmails ?? []).join(", "));
    setLogEnabled(data.logEnabled !== false);
    setLogSheet(data.logSheetId ? `https://docs.google.com/spreadsheets/d/${data.logSheetId}` : "");
    setLogTab(data.logTab ?? "");
    setKitSheet(data.kitSheetId ? `https://docs.google.com/spreadsheets/d/${data.kitSheetId}` : "");
    setKitTab(data.kitTab ?? "");
    setAsanaProject(data.asanaProjectGid ?? "");
    setAsanaAssignee(data.asanaAssigneeGid ?? "");
    setSfdcField(data.sfdcField ?? "");
  }, [data]);

  const save = async (enabled: boolean) => {
    setBusy(true);
    setNote("");
    let e = await send("/api/lp/room-autocreate", "PUT", { enabled, sheet: sheet.trim(), tab: tab.trim(), practicesTab: practicesTab.trim(), ownersTab: ownersTab.trim(), alertOwner, alertEmails: alertEmails.split(/[\s,;]+/).map((e) => e.trim()).filter(Boolean), logEnabled, logSheet: logSheet.trim(), logTab: logTab.trim(), kitSheet: kitSheet.trim(), kitTab: kitTab.trim(), asanaProjectGid: asanaProject.trim(), asanaAssigneeGid: asanaAssignee.trim(), sfdcField: sfdcField.trim() });
    if (!e && enabled) {
      const r = await fetch("/api/lp/room-autocreate/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const j = (await r.json().catch(() => ({}))) as { note?: string; error?: string };
      if (r.ok) setNote(j.note ?? "Sheet read.");
      else e = j.error ?? "Could not read the sheet";
    } else if (!e) setNote("Automatic workspaces are off. Workspaces already created stay.");
    setErr(e ?? "");
    setBusy(false);
    await refetch();
  };
  const createFor = async (key: string) => {
    setBusy(true);
    const r = await fetch("/api/lp/room-autocreate/create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key }) });
    const j = (await r.json().catch(() => ({}))) as { error?: string };
    setErr(r.ok ? "" : (j.error ?? "Could not create the workspace"));
    setBusy(false);
    await refetch();
  };

  // Every account on the list without a hub, a few per request until none remain. Quiet unless asked: no email per hub.
  const [bulk, setBulk] = useState<{ done: number; total: number; failed: string[]; running: boolean } | null>(null);
  const [bulkNotify, setBulkNotify] = useState(false);
  const createMissing = async () => {
    setBusy(true);
    setErr("");
    let done = 0;
    let total = 0;
    const failed: string[] = [];
    setBulk({ done, total, failed, running: true });
    try {
      for (let round = 0; round < 40; round++) {
        const r = await fetch("/api/lp/room-autocreate/create-missing", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ notify: bulkNotify }) });
        const j = (await r.json().catch(() => ({}))) as { created?: { name: string }[]; failed?: string[]; remaining?: number; total?: number; error?: string };
        if (!r.ok) {
          setErr(j.error ?? "Could not create the workspaces");
          break;
        }
        if (round === 0) total = j.total ?? 0;
        done += j.created?.length ?? 0;
        // A failure stays on the list, so the next round would try it again: stop once a round makes nothing.
        for (const f of j.failed ?? []) if (!failed.includes(f)) failed.push(f);
        setBulk({ done, total, failed: [...failed], running: true });
        if (!j.remaining || !(j.created?.length)) break;
      }
    } finally {
      setBulk((b) => (b ? { ...b, running: false } : b));
      setBusy(false);
      await refetch();
    }
  };

  // A test run: the same room a new signed account gets, for a name typed here, then its launch kit.
  // The test runs for an account picked from Accounts, so it exercises the same matching a real hub gets (practices, team, owner).
  const [testAccount, setTestAccount] = useState<{ id: number; name: string; owner: string | null; salesforceId: string | null } | null>(null);
  const [testQuery, setTestQuery] = useState("");
  const [testTerm, setTestTerm] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setTestTerm(testQuery.trim()), 250);
    return () => clearTimeout(t);
  }, [testQuery]);
  const { data: testHits, isFetching: testSearching } = useQuery({
    queryKey: ["partner-hub-accounts", "test", testTerm],
    enabled: !testAccount && testTerm.length >= 2,
    queryFn: async () => {
      const r = await fetch(`/api/lp/partner-hub-accounts?q=${encodeURIComponent(testTerm)}`);
      if (!r.ok) return [];
      return (((await r.json().catch(() => ({}))) as { accounts?: { id: number; name: string; owner: string | null; locations: number | null; salesforceId: string | null }[] }).accounts ?? []).slice(0, 8);
    },
  });
  const [testSteps, setTestSteps] = useState<{ label: string; state: "working" | "done" | "failed"; detail?: string }[]>([]);
  const [testPage, setTestPage] = useState<number | null>(null);
  const runTest = async () => {
    setBusy(true);
    setErr("");
    setTestPage(null);
    const steps: { label: string; state: "working" | "done" | "failed"; detail?: string }[] = [];
    const step = (label: string) => {
      steps.push({ label, state: "working" });
      setTestSteps([...steps]);
      return (state: "done" | "failed", detail?: string) => {
        steps[steps.findIndex((x) => x.label === label)] = { label, state, detail };
        setTestSteps([...steps]);
      };
    };
    try {
      const made = step("Create the draft workspace");
      const r = await fetch("/api/lp/room-autocreate/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: testAccount?.name ?? "", ...(testAccount?.salesforceId && /^[a-zA-Z0-9]{15}([a-zA-Z0-9]{3})?$/.test(testAccount.salesforceId) ? { sfdcId: testAccount.salesforceId } : {}), ...(testAccount?.owner ? { owner: testAccount.owner } : {}) }) });
      const j = (await r.json().catch(() => ({}))) as { pageId?: number; name?: string; standardFiles?: number; practicesLinked?: boolean; practices?: number; practicesNote?: string | null; practiceSite?: { title: string; existing: boolean; url: string; status: string } | null; teamFilled?: number; contacts?: number; domain?: string | null; error?: string; followUps?: { alerts: { sent: string[]; ownerMatched: boolean | null } | null; sheet: { ok: boolean; note: string } | null; sfdc: { ok: boolean; note: string } | null; asana?: { ok: boolean; note: string } | null } };
      if (!r.ok || !j.pageId) {
        made("failed", j.error ?? "Could not create the workspace");
        return;
      }
      made("done", `“${j.name} Partner Workspace (test)”, a draft`);
      setTestPage(j.pageId);
      steps.push({ label: "Attach the standard files", state: j.standardFiles ? "done" : "failed", detail: j.standardFiles ? `${j.standardFiles} attached` : "None uploaded yet (see Standard launch files below)" });
      steps.push({ label: "Read the account's practices from the locations sheet", state: j.practices ? "done" : "failed", detail: j.practices ? `${j.practices} practices loaded into the Scorecard` : j.practicesNote || "No locations tab is set above, or no Salesforce ID was given to match on" });
      steps.push({ label: "Find or draft the practice microsite", state: j.practiceSite ? "done" : "failed", detail: j.practiceSite ? `${j.practiceSite.existing ? "Found" : "Drafted from your template"}: ${j.practiceSite.title} · ${j.practiceSite.url.replace(/^https?:\/\//, "")}` : "None exists for this account and no practice-microsite template was found" });
      steps.push({ label: "Fill the customer's team from the account", state: j.teamFilled ? "done" : "failed", detail: j.teamFilled ? `${j.teamFilled} people added to the Team module; ${j.contacts ?? 0} contacts can be invited` : "No account with that name (or Salesforce ID) and contacts was found under Accounts" });
      steps.push({ label: "Set the customer's email domain", state: j.domain ? "done" : "failed", detail: j.domain ?? "Couldn't work it out; add it under the workspace's Settings" });
      steps.push({ label: "Tell the team in Slack", state: "done", detail: "Sent to your workspace channel with the setup checklist, marked as a test" });
      const f = j.followUps;
      if (f?.alerts) steps.push({ label: "Email alerts", state: f.alerts.sent.length ? "done" : "failed", detail: f.alerts.sent.length ? `Sent to ${f.alerts.sent.join(", ")}` : "Nobody to send to (a test has no account owner; add an email above)" });
      if (f?.sheet) steps.push({ label: "Add a row to the spreadsheet", state: f.sheet.ok ? "done" : "failed", detail: f.sheet.note });
      if (f?.sfdc) steps.push({ label: "Salesforce field", state: f.sfdc.ok ? "done" : "failed", detail: f.sfdc.note });
      if (f?.asana) steps.push({ label: "QA task in Asana", state: f.asana.ok ? "done" : "failed", detail: f.asana.note });
      setTestSteps([...steps]);
      const [{ createLaunchAsset, LAUNCH_ASSETS }, { fetchBrandConfig }] = await Promise.all([import("@/lib/room-launch-assets"), import("@/lib/brand-config")]);
      const [brand, detail] = await Promise.all([fetchBrandConfig(), fetch(`/api/lp/partner-rooms/${j.pageId}`).then((x) => x.json() as Promise<RoomDetail>)]);
      const kit = detail.kit;
      if (!kit) return;
      // Files made in this run, so the media kit (made last) can link to them.
      const madeUrls: Record<string, string> = {};
      for (const a of LAUNCH_ASSETS) {
        const done = step(`Create: ${a.title}`);
        try {
          madeUrls[a.key] = await createLaunchAsset(a.key, { pageId: j.pageId, partnerName: kit.partnerName, partnerLogoUrl: kit.partnerLogoUrl, heroImageUrl: kit.heroImageUrl, partnerLogoScale: kit.partnerLogoScale, brandLogoScale: kit.brandLogoScale, partnerLogoOriginal: kit.partnerLogoOriginal, signupUrl: kit.signupUrl, signupPublished: kit.signupPublished, brand, texts: kit.texts ?? [], links: kit.links ?? [], files: [...LAUNCH_ASSETS.filter((x) => x.key !== "media-kit").map((x) => ({ title: x.title, url: madeUrls[x.key] ?? "" })), ...kit.assets.filter((x) => !x.hidden && x.hasFile && x.kind === "pdf").map((x) => ({ title: x.title, url: x.url ?? "" }))] });
          done("done");
        } catch (e) {
          done("failed", e instanceof Error ? e.message : "Could not create it");
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const accounts = data?.accounts ?? [];
  const withRoom = accounts.filter((a) => a.pageId);
  return (
    <section className="space-y-2">
      <h4 className="text-sm font-semibold">Automatic workspaces</h4>
      <p className="text-sm text-muted-foreground">Each account added to the sheet gets a draft workspace.</p>
      <div className="grid gap-2 sm:grid-cols-[1fr_220px]">
        <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Signed accounts sheet link</span><Input value={sheet} onChange={(e) => setSheet(e.target.value)} aria-label="Signed accounts sheet" /></label>
        <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Tab name</span><Input value={tab} onChange={(e) => setTab(e.target.value)} aria-label="Tab name" /></label>
      </div>
      <p className="rounded-md border bg-muted/40 px-3 py-2 text-xs" data-room-share-with>
        {data?.shareWith ? (
          <>Share the workbook with <b className="select-all font-mono">{data.shareWith}</b> as an <b>Editor</b> (the same Google service account that sends leads to Sheets). Do the same for the workbook the log row goes to, if it is a different one.</>
        ) : (
          <>No Google service account is set up for this workspace yet. Add one under Settings → Integrations → Google Sheets, then share the workbook with its address.</>
        )}
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Practices tab</span><Input value={practicesTab} onChange={(e) => setPracticesTab(e.target.value)} aria-label="Practices tab name" /></label>
        <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Account owners tab</span><Input value={ownersTab} onChange={(e) => setOwnersTab(e.target.value)} aria-label="Account owners tab name" data-room-owners-tab /></label>
      </div>
      {/* Closed by default: the sheet link above is the one thing most people set. */}
      <details className="rounded-md border p-3" data-room-followups>
        <summary className="cursor-pointer text-sm font-medium">When a workspace is created</summary>
        <div className="mt-3 space-y-3">
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">Email</p>
          <label className="flex items-center gap-2 text-sm">
            <CheckSwitch checked={alertOwner} onChange={(e) => setAlertOwner(e.target.checked)} />
            The account owner
          </label>
          <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Other emails</span><Input value={alertEmails} onChange={(e) => setAlertEmails(e.target.value)} aria-label="Other alert emails" /></label>
        </div>
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">Spreadsheet</p>
          <label className="flex items-center gap-2 text-sm">
            <CheckSwitch checked={logEnabled} onChange={(e) => setLogEnabled(e.target.checked)} />
            Add a row for each new workspace
          </label>
          <div className="grid gap-2 sm:grid-cols-[1fr_220px]">
            <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Log sheet link</span><Input value={logSheet} onChange={(e) => setLogSheet(e.target.value)} aria-label="Log sheet" disabled={!logEnabled} /></label>
            <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Log tab</span><Input value={logTab} onChange={(e) => setLogTab(e.target.value)} aria-label="Log tab" disabled={!logEnabled} /></label>
          </div>
        </div>
        <div className="space-y-1.5" data-room-kit-settings>
          <p className="text-xs font-medium text-muted-foreground">Welcome kits</p>
          <div className="grid gap-2 sm:grid-cols-[1fr_220px]">
            <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Welcome kit sheet link</span><Input value={kitSheet} onChange={(e) => setKitSheet(e.target.value)} aria-label="Welcome kit sheet" /></label>
            <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Welcome kit tab</span><Input value={kitTab} onChange={(e) => setKitTab(e.target.value)} aria-label="Welcome kit tab" /></label>
          </div>
        </div>
        <div className="space-y-1.5" data-room-hub-template>
          <p className="text-xs font-medium text-muted-foreground">Template for new workspaces</p>
          {data?.hubTemplate ? (
            <p className="text-sm">
              <span className="font-medium">{data.hubTemplate.label}</span>{" "}
              <a className="underline" href={`/builder/${data.hubTemplate.id}`}>Edit the template</a>
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">The built-in template. To use your own, open a workspace in the builder and save it as a template.</p>
          )}
        </div>
        <div className="space-y-1.5" data-room-asana-settings>
          <p className="text-xs font-medium text-muted-foreground">Asana (marketing requests and welcome kits, every workspace)</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Asana project ID</span><Input value={asanaProject} onChange={(e) => setAsanaProject(e.target.value)} inputMode="numeric" aria-label="Asana project ID" /></label>
            <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Assign to (Asana user ID)</span><Input value={asanaAssignee} onChange={(e) => setAsanaAssignee(e.target.value)} inputMode="numeric" aria-label="Asana assignee ID" /></label>
          </div>
        </div>
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">Salesforce</p>
          <label className="block space-y-1 text-xs"><span className="font-medium text-muted-foreground">Salesforce account field (API name)</span><Input className="max-w-sm" value={sfdcField} onChange={(e) => setSfdcField(e.target.value)} aria-label="Salesforce field" /></label>
        </div>
        </div>
      </details>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="brand" disabled={busy || !sheet.trim()} onClick={() => save(true)}>{data?.enabled ? "Save and check now" : "Turn on"}</Button>
        {data?.enabled && <Button size="sm" variant="ghost" disabled={busy} onClick={() => save(false)}>Turn off</Button>}
        {data?.enabled && <span className="text-xs text-muted-foreground">Checked about every hour. Last read {fmtDate(data.syncedAt) || "never"}{data.note ? ` · ${data.note}` : ""}</span>}
      </div>
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
      {err && <p className="text-sm text-destructive">{err}</p>}
      <details className="rounded-md border p-3" data-room-autotest>
        <summary className="cursor-pointer text-sm font-medium">Run a test</summary>
        <div className="mt-3 space-y-2">
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-full max-w-sm space-y-1 text-xs" data-room-autotest-account>
            <span className="font-medium text-muted-foreground">Account</span>
            {testAccount ? (
              <div className="flex items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-sm">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{testAccount.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{[testAccount.owner, testAccount.salesforceId ? "Linked to Salesforce" : "No Salesforce ID: practices can’t be matched"].filter(Boolean).join(" · ")}</span>
                </span>
                <Button size="sm" variant="ghost" className="h-7 shrink-0 text-muted-foreground" disabled={busy} onClick={() => { setTestAccount(null); setTestQuery(""); }}>Change</Button>
              </div>
            ) : (
              <>
                <Input value={testQuery} onChange={(e) => setTestQuery(e.target.value)} placeholder="Search accounts" aria-label="Search accounts to test with" />
                {testTerm.length >= 2 && (
                  <ul className="max-h-56 divide-y overflow-y-auto rounded-md border">
                    {(testHits ?? []).map((a) => (
                      <li key={a.id}>
                        <button type="button" className="flex w-full flex-col px-3 py-1.5 text-left text-sm hover:bg-muted/50" onClick={() => setTestAccount({ id: a.id, name: a.name, owner: a.owner, salesforceId: a.salesforceId })} data-room-autotest-pick={a.id}>
                          <span className="font-medium">{a.name}</span>
                          <span className="text-xs text-muted-foreground">{[a.owner, a.locations ? `${a.locations} locations` : ""].filter(Boolean).join(" · ") || "No owner listed"}</span>
                        </button>
                      </li>
                    ))}
                    {testHits && testHits.length === 0 && !testSearching && <li className="px-3 py-2 text-sm text-muted-foreground">No account by that name. Add it under Accounts first.</li>}
                    {!testHits && <li className="px-3 py-2 text-sm text-muted-foreground">Searching…</li>}
                  </ul>
                )}
              </>
            )}
          </div>
          <Button size="sm" variant="brand" disabled={busy || !testAccount} onClick={runTest}>{busy && testSteps.length ? "Running…" : "Run a test"}</Button>
          {testPage && <a className="text-sm underline" href={`/sales/partnerships/${testPage}`}>Open the test workspace</a>}
        </div>
        {testSteps.length > 0 && (
          <ul className="space-y-1 text-sm">
            {testSteps.map((s) => (
              <li key={s.label} className={s.state === "failed" ? "text-destructive" : s.state === "working" ? "text-muted-foreground" : ""}>
                {s.state === "done" ? "✓" : s.state === "failed" ? "✕" : "…"} {s.label}
                {s.detail ? <span className="text-xs text-muted-foreground"> · {s.detail}</span> : null}
              </li>
            ))}
          </ul>
        )}
        </div>
      </details>
      {accounts.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border p-3 text-sm" data-hub-create-missing>
          <Button size="sm" disabled={busy} onClick={createMissing}>
            {bulk?.running ? `Creating workspaces… ${bulk.done}${bulk.total ? ` of ${bulk.total}` : ""}` : "Create workspaces for every account without one"}
          </Button>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={bulkNotify} onChange={(e) => setBulkNotify(e.target.checked)} disabled={busy} />
            Email each account owner
          </label>
          {bulk && !bulk.running && (
            <span className="text-xs text-muted-foreground" role="status">
              {bulk.total === 0 ? "Every account on the list has a workspace." : `${bulk.done} workspace${bulk.done === 1 ? "" : "s"} created as drafts.`}
              {bulk.failed.length ? ` Couldn't create: ${bulk.failed.join(", ")}.` : ""}
            </span>
          )}
        </div>
      )}
      {accounts.length > 0 && (
        <details className="text-sm" open={showAll} onToggle={(e) => setShowAll((e.currentTarget as HTMLDetailsElement).open)}>
          <summary className="cursor-pointer text-xs text-muted-foreground">{accounts.length} accounts on the list · {withRoom.length} with a workspace made here</summary>
          <div className="mt-2 max-h-72 divide-y overflow-y-auto rounded-md border">
            {accounts.map((a) => (
              <div key={a.key} className="flex items-center justify-between gap-2 px-3 py-1.5">
                <span className="min-w-0 truncate">{a.name}{a.signedDate ? <span className="text-xs text-muted-foreground"> · signed {a.signedDate}</span> : null}{a.sfdcId ? null : <span className="text-xs text-amber-700"> · no Salesforce ID</span>}</span>
                {a.pageId ? (
                  <a className="text-xs underline" href={`/sales/partnerships/${a.pageId}`}>Open workspace</a>
                ) : (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => createFor(a.key)}>Create workspace</Button>
                )}
              </div>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
