import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Link, useLocation, useRoute } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, ArrowLeft, ChevronDown, Copy, ExternalLink, MoreHorizontal, Pencil, Plus, Search, Settings } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SalesLayout } from "@/components/layout/sales-layout";
import { SalesPageHeader } from "@/components/sales/sales-page-header";
import { toast } from "@/hooks/use-toast";
import { fmtWhen } from "@/components/analytics/RoomPerformance";
import type { RoomPanelTab } from "@/components/analytics/PageRoomPanel";
import { hubViewFrom, isHubView } from "@/components/analytics/room-nav";
import { filterHubs, hubFlags, hubLandingTab, hubNextStep, needsLine, sortHubRows, sortHubs, type HubRow, type HubSortKey } from "./sales-partner-hubs-shared";
import { HubStatus, hubSetupState } from "@/components/analytics/RoomSetup";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/* ----------------------------------------------------------------------------
 * Sales Console → Partnerships (the product; each customer's workspace is still a "hub"). Where a rep finds their hubs, makes one for an
 * account, and manages it: the same pop-up the builder opens (performance,
 * activity, launch kit, practices, calendar, settings), one click from the row.
 * -------------------------------------------------------------------------- */

// The team's hub pop-up is large; load it only when a hub is opened.
const PageRoomPanel = lazy(() => import("@/components/analytics/PageRoomPanel").then((m) => ({ default: m.PageRoomPanel })));

interface HubSetup {
  /** The account this hub belongs to, when it is tied to one. */
  account?: { id: number; owner: string | null; salesforceUrl: string | null } | null;
  pageId: number;
  title: string;
  name: string;
  status: "live" | "draft";
  url: string;
  stage?: "rollout" | "expansion";
  setup: { key: string; title: string; done: boolean; where: "account" | "team" | "kit" | "signup" | "notify" | "publish" | "invite" }[];
}

async function json<T>(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: T & { error?: string } }> {
  const r = await fetch(url, { credentials: "include", ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const data = (await r.json().catch(() => ({}))) as T & { error?: string };
  return { ok: r.ok, status: r.status, data };
}

/** Open the published hub already recognised as the signed-in rep (the session cookie does not reach the customer's domain). */
async function openAsMe(pageId: number) {
  const r = await json<{ url?: string }>(`/api/lp/partner-rooms/${pageId}/my-link`);
  if (r.ok && r.data.url) window.open(r.data.url, "_blank", "noopener");
  else toast({ title: "Couldn't open the workspace", description: r.data.error ?? "Try again in a moment.", variant: "destructive" });
}

async function copyLink(url: string) {
  try {
    await navigator.clipboard.writeText(url);
    toast({ title: "Link copied" });
  } catch {
    toast({ title: "Couldn't copy the link", description: url, variant: "destructive" });
  }
}

function IconButton({ label, onClick, disabled, children, ...rest }: { label: string; onClick?: () => void; disabled?: boolean; children: React.ReactNode } & Record<`data-${string}`, string>) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onClick?.();
      }}
      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
      {...rest}
    >
      {children}
    </button>
  );
}

/* ── New hub ──────────────────────────────────────────────────────────────── */

interface AccountHit {
  id: number;
  name: string;
  owner: string | null;
  locations: number | null;
  hubPageId: number | null;
}

function NewHubDialog({ open, onClose, onOpenHub }: { open: boolean; onClose: () => void; onOpenHub: (pageId: number, created: boolean) => void }) {
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [creating, setCreating] = useState<AccountHit | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    if (open) {
      setQ("");
      setError("");
      setCreating(null);
    }
  }, [open]);
  const { data, isFetching } = useQuery({
    queryKey: ["partner-hub-accounts", term],
    enabled: open,
    queryFn: async () => (await json<{ accounts?: AccountHit[] }>(`/api/lp/partner-hub-accounts?q=${encodeURIComponent(term)}`)).data.accounts ?? [],
  });
  const create = async (a: AccountHit) => {
    setCreating(a);
    setError("");
    const r = await json<{ pageId?: number; existed?: boolean }>("/api/lp/partner-rooms", { method: "POST", body: JSON.stringify({ accountId: a.id }) });
    setCreating(null);
    if (r.ok && r.data.pageId) onOpenHub(r.data.pageId, !r.data.existed);
    else setError(r.data.error ?? "Couldn't create the workspace. Try again.");
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !creating && onClose()}>
      <DialogContent className="max-w-lg" data-new-hub>
        <DialogHeader>
          <DialogTitle>New Partner Workspace</DialogTitle>
          <DialogDescription>Pick the account. The workspace starts as a draft with the customer's team, practices and standard files already filled in from what we know.</DialogDescription>
        </DialogHeader>
        {creating ? (
          <div className="space-y-2 py-6 text-center" role="status">
            <p className="text-sm font-medium">Creating the workspace for {creating.name}…</p>
            <p className="text-sm text-muted-foreground">Filling in the team, practices and launch files. This can take a minute.</p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search accounts" className="pl-9" aria-label="Search accounts" />
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <ul className="max-h-80 divide-y overflow-y-auto rounded-md border">
              {(data ?? []).map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{a.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{[a.owner, a.locations ? `${a.locations} locations` : ""].filter(Boolean).join(" · ") || "No owner listed"}</span>
                  </span>
                  {a.hubPageId ? (
                    <Button size="sm" variant="outline" onClick={() => onOpenHub(a.hubPageId as number, false)}>Open workspace</Button>
                  ) : (
                    <Button size="sm" variant="brand" onClick={() => create(a)} data-new-hub-create={a.id}>Create</Button>
                  )}
                </li>
              ))}
              {data && data.length === 0 && !isFetching && <li className="px-3 py-6 text-center text-sm text-muted-foreground">{term ? "No account by that name." : "No accounts yet."} <Link href="/sales/accounts" className="underline">Add one under Accounts</Link>, then come back.</li>}
              {!data && <li className="px-3 py-3"><Skeleton className="h-10 w-full" /></li>}
            </ul>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ── One hub: its own page ────────────────────────────────────────────────── */

/**
 * A hub's page in the Sales Console. Everything about one hub lives here at
 * full width: who it is and where it stands at the top, the few things a rep
 * does to it beside that, then the same tabs the builder's pop-up has. The
 * address carries the tab (and the Settings section), so a hub can be
 * bookmarked, sent to a teammate, or reloaded without losing the place.
 */
function HubPage({ pageId, tab }: { pageId: number; tab: RoomPanelTab }) {
  const qc = useQueryClient();
  const { data, refetch, isLoading, isError } = useQuery({
    queryKey: ["partner-hub-setup", pageId],
    retry: false,
    queryFn: async () => {
      const r = await json<HubSetup>(`/api/lp/partner-rooms/${pageId}/setup`);
      if (r.ok) return r.data;
      // Gone (or someone else's) is an answer; anything else is a failure worth trying again.
      if (r.status === 404) return null;
      throw new Error(r.data.error ?? "Could not load the workspace");
    },
  });
  // Short tabs have no scrollbar and long ones do: keep its space so the page doesn't shift sideways between them.
  useEffect(() => {
    const el = document.documentElement;
    const before = el.style.scrollbarGutter;
    el.style.scrollbarGutter = "stable";
    return () => {
      el.style.scrollbarGutter = before;
    };
  }, []);
  // Publishing, invites and uploads here change what the hub's row on the list shows.
  useEffect(() => () => void qc.invalidateQueries({ queryKey: ["partner-hubs"] }), [qc]);
  const [publishing, setPublishing] = useState(false);
  /** Publish the hub (or take it offline) from here, by the same rules as publishing any page. */
  const setLive = async (publish: boolean) => {
    if (!publish && !window.confirm("Unpublish this workspace? The customer’s link stops working until you publish it again.")) return;
    setPublishing(true);
    const r = await json<{ code?: string }>(`/api/lp/partner-rooms/${pageId}/publish`, { method: "POST", body: JSON.stringify({ publish }) });
    setPublishing(false);
    if (!r.ok) return void toast({ title: publish ? "Couldn't publish the workspace" : "Couldn't unpublish the workspace", description: r.data.code === "fact_flags_pending" ? "Some facts on the page need a review first. Open Edit content to check them." : r.data.error, variant: "destructive" });
    toast({ title: publish ? "The workspace is live" : "The workspace is a draft again", description: publish ? "Copy the link, or invite the customer's team under Invites." : undefined });
    await Promise.all([refetch(), qc.invalidateQueries({ queryKey: ["partner-hubs"] }), qc.invalidateQueries({ queryKey: ["page-room", pageId] })]);
  };
  // Several hubs open at once are told apart by their browser tabs.
  useEffect(() => {
    if (!data?.name) return;
    const before = document.title;
    document.title = `${data.name} · Partner Workspace`;
    return () => {
      document.title = before;
    };
  }, [data?.name]);
  const [, navigate] = useLocation();
  const archive = async () => {
    if (!window.confirm(`Archive the ${data?.name ?? "hub"} workspace? It leaves your list, the customer’s link stops working and its weekly digest stops. Nothing is deleted, and you can bring it back from Archived.`)) return;
    const r = await json(`/api/lp/partner-rooms/${pageId}/archive`, { method: "POST", body: JSON.stringify({ archived: true }) });
    if (!r.ok) return void toast({ title: "Couldn't archive the workspace", description: r.data.error, variant: "destructive" });
    toast({ title: "Workspace archived", description: "Bring it back any time from Archived on the Partnerships list." });
    navigate("/sales/partnerships");
  };
  const live = data?.status === "live";
  // The address names the section (`?view=`). Older links carry a tab and a Settings section; they land on the same thing.
  const initialView = (() => {
    const q = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
    const v = q.get("view");
    return isHubView(v) ? v : hubViewFrom(tab, q.get("section"));
  })();
  return (
    <div className="mx-auto w-full max-w-6xl space-y-5" data-hub-page>
      <Link href="/sales/partnerships" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground" data-hub-back>
        <ArrowLeft className="h-4 w-4" /> Partnerships
      </Link>
      {isError ? (
        <div className="rounded-md border border-dashed px-4 py-10 text-center" role="alert">
          <p className="text-sm font-medium">Couldn’t load this workspace</p>
          <p className="mt-1 text-sm text-muted-foreground">Something went wrong on the way. Your work is safe.</p>
          <Button size="sm" variant="outline" className="mt-3" onClick={() => void refetch()}>Try again</Button>
        </div>
      ) : !isLoading && !data ? (
        <div className="rounded-md border border-dashed px-4 py-10 text-center">
          <p className="text-sm font-medium">This workspace isn’t here</p>
          <p className="mt-1 text-sm text-muted-foreground">It may have been deleted, or it belongs to another workspace.</p>
        </div>
      ) : (
        <>
          <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
            <div className="min-w-0">
              <h1 className="truncate text-2xl font-semibold tracking-tight">{data?.name ?? <Skeleton className="h-8 w-64" />}</h1>
              {data && (
                <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                  <HubStatus live={live} setup={hubSetupState(data.setup)} />
                  {data.account && (
                    <span className="text-muted-foreground">
                      · {data.account.owner ? `Owner: ${data.account.owner} · ` : ""}
                      <Link href={`/sales/accounts/${data.account.id}`} className="underline underline-offset-2 hover:text-foreground">Account</Link>
                      {data.account.salesforceUrl && (
                        <>
                          {" · "}
                          <a href={data.account.salesforceUrl} target="_blank" rel="noopener" className="underline underline-offset-2 hover:text-foreground">Salesforce</a>
                        </>
                      )}
                    </span>
                  )}
                </div>
              )}
            </div>
            {/* What a rep does to a hub, most used first. One strong button: publish while it is a draft, open it once it is live. */}
            <div className="flex flex-wrap items-center gap-2">
              {live && data?.url && (
                <Button size="sm" variant="outline" className="gap-1.5" onClick={() => copyLink(data.url)}>
                  <Copy className="h-3.5 w-3.5" /> Copy link
                </Button>
              )}
              <Button asChild size="sm" variant="outline" className="gap-1.5">
                <a href={`/builder/${pageId}`} target="_blank" rel="noopener" data-hub-edit title="Opens the page builder, for the few things that are still only there: the order of sections, the onboarding checklist, marketing programs, launch kit copy and your own Overview sections.">
                  <Pencil className="h-3.5 w-3.5" /> Edit content
                </a>
              </Button>
              {data &&
                (live ? (
                  <>
                    <OpenHubMenu pageId={pageId} strong />
                  </>
                ) : (
                  <>
                  <OpenHubMenu pageId={pageId} />
                  <Button size="sm" variant="brand" disabled={publishing} onClick={() => void setLive(true)} data-hub-publish="draft">
                    {publishing ? "Publishing…" : "Publish"}
                  </Button>
                  </>
                ))}
            </div>
          </header>
          <Suspense fallback={<Skeleton className="h-64 w-full" />}>
            <PageRoomPanel
              pageId={pageId}
              initialTab={tab}
              initialView={initialView}
              layout="page"
              hub={{ live, url: data?.url, busy: publishing, onPublish: (publish) => void setLive(publish), onArchive: () => void archive() }}
              onView={(view) => {
                // The address follows the section without reloading anything, so Back still returns to the list.
                const next = `/sales/partnerships/${pageId}${view === "todo" ? "" : `?view=${view}`}`;
                if (window.location.pathname + window.location.search !== next) window.history.replaceState(window.history.state, "", next);
              }}
            />
          </Suspense>
        </>
      )}
    </div>
  );
}

/**
 * One way to open the hub, with the two views named: the hub as you see it
 * (with your team's tools) or exactly what the customer sees. They were two
 * buttons that looked like the same thing.
 */
function OpenHubMenu({ pageId, strong = false }: { pageId: number; /** The page's main button (once the hub is live). */ strong?: boolean }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant={strong ? "brand" : "outline"} className="gap-1.5" data-hub-open-menu>
          <ExternalLink className="h-3.5 w-3.5" /> {strong ? "Open workspace" : "Preview workspace"} <ChevronDown className="h-3.5 w-3.5 opacity-70" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuItem className="flex-col items-start gap-0.5" onSelect={() => void openHub(pageId, false)} data-room-open-as-me>
          <span className="text-sm font-medium">As me</span>
          <span className="text-xs text-muted-foreground">With your team’s tools: orders, the practice map, editing.</span>
        </DropdownMenuItem>
        <DropdownMenuItem className="flex-col items-start gap-0.5" onSelect={() => void openHub(pageId, true)} data-room-open-as-customer>
          <span className="text-sm font-medium">As the customer sees it</span>
          <span className="text-xs text-muted-foreground">Exactly what they get, with nothing that is your team’s only.</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Open the hub in a new tab, as yourself or as the customer sees it. */
async function openHub(pageId: number, asCustomer: boolean) {
  const r = await json<{ url?: string }>(`/api/lp/partner-rooms/${pageId}/my-link${asCustomer ? "?as=customer" : ""}`);
  if (r.ok && r.data.url) window.open(r.data.url, "_blank", "noopener");
  else toast({ title: "Couldn't open the workspace", description: r.data.error ?? "Try again in a moment.", variant: "destructive" });
}

const HUB_TABS: RoomPanelTab[] = ["performance", "plays", "goals", "activity", "kit", "practices", "calendar", "settings"];
const tabFromSearch = (search: string): RoomPanelTab => {
  const t = new URLSearchParams(search).get("tab") as RoomPanelTab | null;
  return t && HUB_TABS.includes(t) ? t : "activity";
};

/* ── The list ─────────────────────────────────────────────────────────────── */

export default function SalesPartnerHubs() {
  const [, navigate] = useLocation();
  const [, params] = useRoute("/sales/partnerships/:id");
  const openId = params?.id && /^\d+$/.test(params.id) ? Number(params.id) : null;
  const qc = useQueryClient();
  // The list and an open hub are two routes, so opening one remounts this page: the tab to land on rides in the URL.
  const [tab, setTab] = useState<RoomPanelTab>(() => tabFromSearch(typeof window === "undefined" ? "" : window.location.search));
  const [scope, setScope] = useState<"mine" | "all" | "archived">("mine");
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  // Click a column to sort by it (again to reverse); "Needs attention" keeps only hubs with a warning on them.
  const [sort, setSort] = useState<{ key: HubSortKey; desc: boolean } | null>(null);
  const [onlyFlagged, setOnlyFlagged] = useState(false);

  const { data: loaded, isLoading, isError } = useQuery({
    queryKey: ["partner-hubs"],
    queryFn: async () => {
      const r = await json<{ hubs?: HubRow[]; archived?: number }>("/api/lp/partner-rooms");
      if (!r.ok) throw new Error(r.data.error ?? "Could not load");
      return { hubs: r.data.hubs ?? [], archived: r.data.archived ?? 0 };
    },
  });
  // Retired hubs are fetched only when the rep opens the archive.
  const { data: archivedHubs } = useQuery({
    queryKey: ["partner-hubs", "archived"],
    enabled: scope === "archived",
    queryFn: async () => (await json<{ hubs?: HubRow[] }>("/api/lp/partner-rooms?archived=1")).data.hubs ?? [],
  });
  const hubs = loaded?.hubs ?? [];
  const archivedCount = loaded?.archived ?? 0;
  const anyMine = hubs.some((h) => h.mine);
  // A rep with no hubs of their own starts on everyone's rather than an empty table.
  const effectiveScope = scope === "mine" && !anyMine ? "all" : scope;
  const baseRows = useMemo(() => (effectiveScope === "archived" ? sortHubs(filterHubs(archivedHubs ?? [], { scope: "all", q })) : sortHubs(filterHubs(hubs, { scope: effectiveScope, q }))), [hubs, archivedHubs, effectiveScope, q]);
  // Warnings are for the rep's own hubs only (they own it, are on its team, or have worked in it); the rest of the list stays quiet.
  const flagged = (h: HubRow) => h.mine && hubFlags(h).length > 0;
  const flaggedCount = useMemo(() => baseRows.filter(flagged).length, [baseRows]);
  const rows = useMemo(() => sortHubRows(onlyFlagged ? baseRows.filter(flagged) : baseRows, sort), [baseRows, onlyFlagged, sort]);
  // Needs you: the rep's own hubs with something waiting on the account team, most waiting first.
  const inbox = useMemo(() => (effectiveScope === "archived" ? [] : hubs.filter((h) => h.mine && h.waitingOnUs > 0 && !h.test).sort((a, b) => b.waitingOnUs - a.waitingOnUs)), [hubs, effectiveScope]);

  const setArchived = async (h: HubRow, archived: boolean) => {
    if (archived && !window.confirm(`Archive the ${h.name} workspace? It leaves this list, the customer’s link stops working and its weekly digest stops. Nothing is deleted, and you can bring it back from Archived.`)) return;
    const r = await json(`/api/lp/partner-rooms/${h.pageId}/archive`, { method: "POST", body: JSON.stringify({ archived }) });
    if (!r.ok) return void toast({ title: archived ? "Couldn't archive the workspace" : "Couldn't bring the workspace back", description: r.data.error, variant: "destructive" });
    toast({ title: archived ? "Workspace archived" : "Workspace is back on your list", description: archived ? undefined : "It's a draft: publish it when you're ready." });
    await qc.invalidateQueries({ queryKey: ["partner-hubs"] });
  };

  const open = (pageId: number, t: RoomPanelTab) => {
    setTab(t);
    navigate(`/sales/partnerships/${pageId}${t === "activity" ? "" : `?tab=${t}`}`);
  };

  // An open hub is its own page; the list is the other route.
  if (openId !== null) {
    return (
      <SalesLayout>
        <HubPage key={openId} pageId={openId} tab={tab} />
      </SalesLayout>
    );
  }

  return (
    <SalesLayout>
      <div className="space-y-6">
        <SalesPageHeader
          title="Partnerships"
          description="The shared workspace each partner gets: their plan, marketing, practices and requests in one place."
          actions={
            <Button variant="brand" className="gap-1.5" onClick={() => setCreating(true)} data-hub-new>
              <Plus className="h-4 w-4" /> New workspace
            </Button>
          }
        />

        {isLoading ? (
          <Skeleton className="h-64 w-full" />
        ) : isError ? (
          <p role="alert" className="text-sm text-destructive">Couldn't load your workspaces. Refresh to try again.</p>
        ) : hubs.length === 0 ? (
          <div className="rounded-lg border border-dashed px-6 py-14 text-center">
            <p className="text-base font-medium">No workspaces yet</p>
            <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">Make one for an account and it arrives as a draft with the customer's team, practices and standard files filled in.</p>
            <Button variant="brand" className="mt-4 gap-1.5" onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" /> New workspace
            </Button>
          </div>
        ) : (
          <>
            {inbox.length > 0 && (
              <section className="rounded-lg border bg-card" data-hub-inbox={inbox.length}>
                <h2 className="flex items-center gap-2 border-b px-4 py-2.5 text-sm font-semibold">
                  <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden />
                  Needs you
                  <span className="font-normal text-muted-foreground">{inbox.reduce((n, h) => n + h.waitingOnUs, 0)} across {inbox.length} {inbox.length === 1 ? "hub" : "hubs"}</span>
                </h2>
                <ul className="divide-y">
                  {inbox.slice(0, 6).map((h) => (
                    <li key={h.pageId}>
                      <button type="button" className="group flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm hover:bg-muted/40" onClick={() => open(h.pageId, hubLandingTab(h))} data-hub-inbox-row={h.pageId}>
                        <span className="min-w-0 truncate">
                          <span className="font-medium">{h.name}</span>
                          <span className="ml-2 text-muted-foreground">{needsLine(h.needs)}</span>
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground group-hover:text-foreground">Open</span>
                      </button>
                    </li>
                  ))}
                </ul>
                {inbox.length > 6 && <p className="border-t px-4 py-2 text-xs text-muted-foreground">and {inbox.length - 6} more, marked in the list below.</p>}
              </section>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex rounded-md border p-0.5 text-sm" role="tablist" aria-label="Which workspaces">
                {(["mine", "all", ...(archivedCount > 0 || scope === "archived" ? (["archived"] as const) : [])] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    role="tab"
                    aria-selected={effectiveScope === s}
                    disabled={s === "mine" && !anyMine}
                    onClick={() => setScope(s)}
                    className={`rounded px-3 py-1 disabled:opacity-40 ${effectiveScope === s ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"}`}
                    data-hub-scope={s}
                  >
                    {s === "mine" ? "My workspaces" : s === "all" ? "All workspaces" : `Archived${archivedCount ? ` (${archivedCount})` : ""}`}
                  </button>
                ))}
              </div>
              <div className="relative w-full max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search workspaces" className="pl-9" aria-label="Search workspaces" />
              </div>
              {(flaggedCount > 0 || onlyFlagged) && (
                <button type="button" onClick={() => setOnlyFlagged((v) => !v)} aria-pressed={onlyFlagged} className={`rounded-full border px-3 py-1 text-sm ${onlyFlagged ? "border-foreground bg-foreground font-medium text-background" : "text-muted-foreground hover:text-foreground"}`} data-hub-flagged-filter>
                  Going quiet · {flaggedCount}
                </button>
              )}
            </div>


            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full min-w-[860px] text-sm" data-hub-table>
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    {(
                      [
                        ["name", "Account", "px-4"],
                        ["stage", "Stage", "px-3"],
                        ["waitingOnUs", "Next step", "px-3"],
                        ["waitingOnCustomer", "Customer steps open", "px-3"],
                        ["lastVisitAt", "Customer visits", "px-3"],
                      ] as [HubSortKey, string, string][]
                    ).map(([key, label, pad]) => (
                      <th key={key} className={`${pad} py-2.5 font-normal`} aria-sort={sort?.key === key ? (sort.desc ? "descending" : "ascending") : undefined}>
                        <button type="button" className={`inline-flex items-center gap-1 hover:text-foreground ${sort?.key === key ? "font-medium text-foreground" : ""}`} onClick={() => setSort((cur) => (cur?.key !== key ? { key, desc: key !== "name" } : cur.desc === (key !== "name") ? { key, desc: !cur.desc } : null))} title={`Sort by ${label.toLowerCase()}`} data-hub-sort={key}>
                          {label}
                          {sort?.key === key && <span aria-hidden>{sort.desc ? "↓" : "↑"}</span>}
                        </button>
                      </th>
                    ))}
                    <th className="px-3 py-2.5" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((h) => {
                    const step = hubNextStep(h);
                    return (
                    <tr key={h.pageId} className="cursor-pointer border-b last:border-0 hover:bg-muted/40" onClick={() => open(h.pageId, hubLandingTab(h))} data-hub-row={h.pageId}>
                      <td className="px-4 py-3">
                        {/* A real link, so a hub opens in a new tab or by keyboard like any other page. */}
                        <Link href={`/sales/partnerships/${h.pageId}${hubLandingTab(h) === "activity" ? "" : `?tab=${hubLandingTab(h)}`}`} onClick={(e) => e.stopPropagation()} className="block font-medium hover:underline" data-hub-link>{h.name}{h.test ? " (test)" : ""}</Link>
                        <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground" data-hub-status={h.status}>
                          <span className={`h-1.5 w-1.5 rounded-full ${h.status === "live" ? "bg-emerald-500" : "bg-muted-foreground/40"}`} aria-hidden />
                          {h.status === "live" ? "Live" : "Draft"}
                          {h.account?.owner ? ` · ${h.account.owner}` : ""}
                        </span>
                      </td>
                      <td className="px-3 py-3" data-hub-stage={h.stage ?? "rollout"}>
                        <span className="block">{h.stage === "expansion" ? "Expansion" : "Rollout"}</span>
                        <span className="block text-xs tabular-nums text-muted-foreground">
                          {[h.stage === "expansion" ? "" : h.day === null ? "Not started" : `Day ${h.day}`, h.practices && h.practices.total > 0 ? `${h.practices.live} of ${h.practices.total} practices live` : ""].filter(Boolean).join(" · ") || "No practices loaded"}
                        </span>
                      </td>
                      <td className="max-w-[260px] px-3 py-3" data-hub-next={step?.tone ?? "none"}>
                        {step ? (
                          // Amber is kept for one thing: the rep's own hub has something waiting on them.
                          <span className={`flex items-start gap-1.5 ${step.tone === "act" && h.mine ? "font-medium text-foreground" : h.mine ? "text-foreground" : "text-muted-foreground"}`}>
                            {step.tone === "act" && h.mine && <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" aria-hidden />}
                            <span>{step.text}</span>
                          </span>
                        ) : (
                          <span className="text-muted-foreground">Nothing waiting</span>
                        )}
                      </td>
                      <td className="px-3 py-3 tabular-nums">{h.status !== "live" ? <span className="text-muted-foreground" title="The customer can’t open a draft, so nothing is waiting on them yet">Not shared yet</span> : h.waitingOnCustomer || <span className="text-muted-foreground">0</span>}</td>
                      <td className="px-3 py-3">
                        {h.lastVisitAt ? (
                          <>
                            <span className="block">{fmtWhen(h.lastVisitAt)}</span>
                            <span className="block text-xs tabular-nums text-muted-foreground">
                              {h.views30} {h.views30 === 1 ? "view" : "views"} in 30 days{h.people30 > 0 ? ` · ${h.people30} ${h.people30 === 1 ? "person" : "people"}` : ""}
                            </span>
                          </>
                        ) : (
                          <span className="text-muted-foreground">{h.status === "live" ? "Not yet" : "Not shared yet"}</span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <span className="flex justify-end gap-0.5">
                          <IconButton label={h.status === "live" ? "Open the workspace as me" : "Publish the workspace to open it"} disabled={h.status !== "live"} onClick={() => openAsMe(h.pageId)} data-hub-open={String(h.pageId)}>
                            <ExternalLink className="h-4 w-4" />
                          </IconButton>
                          <IconButton label={h.url ? "Copy the customer's link" : "Publish the workspace to get its link"} disabled={!h.url} onClick={() => copyLink(h.url)}>
                            <Copy className="h-4 w-4" />
                          </IconButton>
                          {/* The two things done from the list stay as buttons; the rest sit behind one menu. */}
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <button type="button" onClick={(e) => e.stopPropagation()} title="More" aria-label={`More for ${h.name}`} className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" data-hub-more={String(h.pageId)}>
                                <MoreHorizontal className="h-4 w-4" />
                              </button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                              <DropdownMenuItem onSelect={() => open(h.pageId, "settings")} data-hub-settings={String(h.pageId)}><Settings className="mr-2 h-4 w-4" /> Settings</DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => window.open(`/builder/${h.pageId}`, "_blank", "noopener")}><Pencil className="mr-2 h-4 w-4" /> Edit content</DropdownMenuItem>
                              {h.archived ? (
                                <DropdownMenuItem onSelect={() => void setArchived(h, false)} data-hub-restore={String(h.pageId)}><ArchiveRestore className="mr-2 h-4 w-4" /> Bring this workspace back</DropdownMenuItem>
                              ) : (
                                <DropdownMenuItem onSelect={() => void setArchived(h, true)} data-hub-archive={String(h.pageId)}><Archive className="mr-2 h-4 w-4" /> Archive this workspace…</DropdownMenuItem>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </span>
                      </td>
                    </tr>
                    );
                  })}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-sm text-muted-foreground">{q ? `No workspaces match "${q}".` : effectiveScope === "archived" ? "No archived workspaces." : "No workspaces here."}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <NewHubDialog
        open={creating}
        onClose={() => setCreating(false)}
        onOpenHub={(pageId, created) => {
          setCreating(false);
          void qc.invalidateQueries({ queryKey: ["partner-hubs"] });
          if (created) toast({ title: "Workspace created", description: "It's a draft. The checklist shows what's left." });
          open(pageId, created ? "kit" : hubLandingTab(hubs.find((h) => h.pageId === pageId) ?? {}));
        }}
      />
    </SalesLayout>
  );
}
