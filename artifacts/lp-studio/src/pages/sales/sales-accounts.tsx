import { useState, useEffect, useCallback, useRef, useMemo, type ReactNode } from "react";
import { Link, useLocation, useRoute } from "wouter";
import { AccountHubButton } from "@/components/sales/AccountHubButton";
import { format } from "date-fns";
import {
  Building2,
  Plus,
  Search,
  ChevronRight,
  Users,
  Mail,
  FileText,
  Globe,
  ArrowLeft,
  Activity,
  ExternalLink,
  Pencil,
  Trash2,
  Brain,
  RefreshCw,
  Loader2,
  ChevronDown,
  ChevronUp,
  Sparkles,
  MapPin,
  TrendingUp,
  MessageSquare,
  Upload,
  Clock,
  Eye,
  MousePointerClick,
  Layout,
  Copy,
  Check,
  Link2,
  Star,
  Bookmark,
  X,
  BookmarkCheck,
  Tags,
  Target,
  Merge,
  MoreHorizontal,
} from "lucide-react";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import DraftEmailModal from "./DraftEmailModal";
import { SalesLayout } from "@/components/layout/sales-layout";
import { SalesPageHeader } from "@/components/sales/sales-page-header";
import { PaginationBar } from "@/components/ui/pagination-bar";
import { usePagination } from "@/hooks/use-pagination";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/context/AuthContext";
import { useAccountAudiences, type AccountView, type AccountViewFilters } from "@/hooks/use-account-audiences";
import { GenerateMicrositeModal } from "@/components/sales/GenerateMicrositeModal";
import { Flame, Thermometer, Zap, TrendingDown, ArrowRight } from "lucide-react";
import { PageHint } from "@/components/ui/page-hint";
import { InfoTip } from "@/components/ui/info-tip";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { toast } from "@/hooks/use-toast";
import {
  ComposeButtons,
  EmailPreviewModal,
  useEmailPreviewCopy,
  useOutreachTemplates,
  type ComposeTarget,
} from "@/components/sales/EmailPreviewModal";
import { getLpPageUrl } from "@/lib/utils";
import { toastUndoableDelete } from "@/lib/undo-delete";
import {
  type HeatSignal,
  type HeatTier,
  computeHeatTier,
  normalizeHeatScoringConfig,
  FOURTEEN_DAYS_MS,
} from "@/lib/heat-tier";
import { useBrandConfig } from "@/context/BrandConfigContext";
import { tierOptions, displayTier } from "@/lib/sales-tier";
import { AccountEditDialog } from "@/components/sales/AccountEditDialog";
import { AccountMergeDialog } from "@/components/sales/AccountMergeDialog";
import { AccountDuplicatesDialog, type DuplicateGroup } from "@/components/sales/AccountDuplicatesDialog";

const API_BASE = "/api";

// ── Engagement heat scoring ───────────────────────────────────────────────────
// Tier + weights live in the shared @/lib/heat-tier module (imported above) so
// the dashboard and the Accounts page can never drift.

type AccountSignal = HeatSignal & { id: number; accountId?: number };

interface Account {
  id: number;
  name: string;
  displayName: string | null;
  salesforceId: string | null;
  domain: string | null;
  industry: string | null;
  segment: string | null;
  parentAccountId: number | null;
  status: string;
  owner: string | null;
  accountTeam?: { members?: AccountTeamMember[]; syncedAt?: string } | null;
  notes: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  // ABM / segmentation fields from CSV import
  abmTier: string | null;
  abmStage: string | null;
  practiceSegment: string | null;
  dsoSize: string | null;
  numLocations: number | null;
  privateEquityFirm: string | null;
  city: string | null;
  state: string | null;
  contactCount?: number;
}

interface Contact {
  id: number;
  accountId: number;
  salesforceId: string | null;
  firstName: string;
  lastName: string;
  email: string | null;
  title: string | null;
  role: string | null;
  status: string;
  createdAt: string;
  // Enriched fields from CSV import
  tier: string | null;
  titleLevel: string | null;
  contactRole: string | null;
  department: string | null;
  linkedinUrl: string | null;
}

interface Microsite {
  pageId: number;
  title: string;
  slug: string;
  status: string;
  updatedAt: string;
  hotlinkCount: number;
  firstToken: string | null;
}

interface Hotlink {
  id: number;
  contactId: number;
  pageId: number;
  token: string;
  isActive: boolean;
}

interface PageBlock {
  type: string;
  [key: string]: unknown;
}

function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    prospect: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
    qualified: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400",
    active: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400",
    customer: "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300",
    churned: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400",
  };

  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${styles[status] ?? styles.prospect}`}>
      {status}
    </span>
  );
}

function abmStageStyle(stage: string): string {
  const s = stage.toLowerCase();
  if (s.includes("won"))      return "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400";
  if (s.includes("lost"))     return "bg-red-100 text-red-600 dark:bg-red-900/20 dark:text-red-400";
  if (s.includes("opportun")) return "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400";
  if (s.includes("meeting"))  return "bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-400";
  if (s.includes("engaged"))  return "bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-400";
  if (s.includes("target"))   return "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-400";
  return "bg-slate-100 text-slate-600 dark:bg-slate-800/50 dark:text-slate-400";
}

function PageStatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    published: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400",
    draft: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400",
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${styles[status] ?? styles.draft}`}>
      {status}
    </span>
  );
}

interface SavedView {
  id: string;
  name: string;
  filters: { ownerFilters: string[]; abmTierFilters: string[]; abmStageFilters: string[]; segmentFilters: string[] };
  createdAt: string;
}

/* ─── Engagement Funnel ──────────────────────────────────────── */

interface FunnelProps {
  counts: Record<HeatTier, number>;
  trend: Record<HeatTier, { delta: number; pct: number }>;
  activeFilter: HeatTier | "";
  onFilter: (tier: HeatTier | "") => void;
  loading: boolean;
}

const HEAT_TIERS: { tier: HeatTier; label: string; icon: ReactNode; bg: string; border: string; active: string; text: string }[] = [
  {
    tier: "hot",
    label: "Hot",
    icon: <Flame className="w-4 h-4" />,
    bg: "bg-red-50 dark:bg-red-950/20",
    border: "border-red-200 dark:border-red-800/40",
    active: "ring-2 ring-red-400 dark:ring-red-500",
    text: "text-red-600 dark:text-red-400",
  },
  {
    tier: "warm",
    label: "Warm",
    icon: <Thermometer className="w-4 h-4" />,
    bg: "bg-amber-50 dark:bg-amber-950/20",
    border: "border-amber-200 dark:border-amber-800/40",
    active: "ring-2 ring-amber-400 dark:ring-amber-500",
    text: "text-amber-600 dark:text-amber-400",
  },
  {
    tier: "cool",
    label: "Warming Up",
    icon: <Zap className="w-4 h-4" />,
    bg: "bg-blue-50 dark:bg-blue-950/20",
    border: "border-blue-200 dark:border-blue-800/40",
    active: "ring-2 ring-blue-400 dark:ring-blue-500",
    text: "text-blue-600 dark:text-blue-400",
  },
];

function EngagementFunnel({ counts, trend, activeFilter, onFilter, loading }: FunnelProps) {
  // "cold" (zero engagement) is intentionally unlabeled — only the three earned
  // tiers are shown, matching the dashboard and the per-row badge behavior.
  const total = counts.hot + counts.warm + counts.cool;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-3.5 h-3.5 text-muted-foreground" />
          <InfoTip content="Combined score based on email opens, page visits, and link clicks across all contacts at this account." color="emerald">
            <h2 className="text-sm font-semibold text-foreground cursor-help">Engagement</h2>
          </InfoTip>
          <span className="text-xs text-muted-foreground/60">last 2 weeks · click to filter</span>
        </div>
        {activeFilter && (
          <button
            onClick={() => onFilter("")}
            className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
          >
            <X className="w-3 h-3" />Clear
          </button>
        )}
      </div>

      <div className="grid grid-cols-3 gap-2">
        {HEAT_TIERS.map(({ tier, label, icon, bg, border, active, text }) => {
          const count = counts[tier];
          const { delta, pct } = trend[tier];
          const isActive = activeFilter === tier;
          const hasData = !loading;

          return (
            <button
              key={tier}
              type="button"
              onClick={() => onFilter(isActive ? "" : tier)}
              className={`group flex flex-col gap-2 px-4 py-3.5 rounded-xl border transition-all duration-150 text-left
                ${bg} ${border} ${isActive ? active : "hover:shadow-sm hover:border-opacity-80"}
                focus:outline-none`}
            >
              <div className={`flex items-center gap-1.5 ${text}`}>
                {icon}
                <span className="text-xs font-semibold uppercase tracking-wider">{label}</span>
                {isActive && <ArrowRight className="w-3 h-3 ml-auto opacity-60" />}
              </div>

              {loading ? (
                <div className="h-7 w-10 bg-current/10 rounded animate-pulse" />
              ) : (
                <div>
                  <p className={`text-2xl font-bold tabular-nums ${text}`}>{count}</p>
                  <div className="flex items-center gap-1 mt-0.5">
                    {hasData && (
                      delta === 0 ? (
                        <span className="text-[10px] text-muted-foreground">vs prior 2 weeks</span>
                      ) : (
                        <>
                          {delta > 0
                            ? <TrendingUp className="w-3 h-3 text-[hsl(var(--accent-warm))] shrink-0" />
                            : <TrendingDown className="w-3 h-3 text-red-400 shrink-0" />}
                          <span className={`text-[10px] font-medium tabular-nums ${delta > 0 ? "text-[hsl(var(--accent-warm-strong))]" : "text-red-500 dark:text-red-400"}`}>
                            {delta > 0 ? "+" : ""}{delta} ({delta > 0 ? "+" : ""}{pct}%)
                          </span>
                        </>
                      )
                    )}
                  </div>
                </div>
              )}

              {hasData && total > 0 && (
                <div className="h-1 rounded-full bg-current/10 overflow-hidden mt-0.5">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      tier === "hot" ? "bg-red-400" :
                      tier === "warm" ? "bg-amber-400" :
                      tier === "cool" ? "bg-blue-400" : "bg-slate-300 dark:bg-slate-600"
                    }`}
                    style={{ width: `${Math.round((count / total) * 100)}%` }}
                  />
                </div>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ─── Account List View ──────────────────────────────────────── */

function AccountListView() {
  const [, navigate] = useLocation();
  const { user } = useAuth();
  const lsKey = user?.userId ? `sc_acct_filters_${user.userId}` : null;
  const viewsKey = user?.userId ? `sc_acct_views_${user.userId}` : null;

  function readLsArr(key: string): string[] {
    if (!lsKey) return [];
    try {
      const stored = JSON.parse(localStorage.getItem(lsKey) ?? "{}") as Record<string, unknown>;
      if (Array.isArray(stored[key])) return stored[key] as string[];
      // migrate old single-string ownerFilter
      if (key === "ownerFilters" && typeof stored.ownerFilter === "string" && stored.ownerFilter) return [stored.ownerFilter];
      // migrate old single-string abmTierFilter
      if (key === "abmTierFilters" && typeof stored.abmTierFilter === "string" && stored.abmTierFilter) return [stored.abmTierFilter];
      return [];
    } catch { return []; }
  }

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [signals, setSignals] = useState<AccountSignal[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [abmTierFilters, setAbmTierFilters] = useState<string[]>(() => readLsArr("abmTierFilters"));
  const [abmStageFilters, setAbmStageFilters] = useState<string[]>(() => readLsArr("abmStageFilters"));
  const [segmentFilters, setSegmentFilters] = useState<string[]>(() => readLsArr("segmentFilters"));
  const [ownerFilters, setOwnerFilters] = useState<string[]>(() => readLsArr("ownerFilters"));
  const [heatFilter, setHeatFilter] = useState<HeatTier | "">("");
  const [showOwnerDropdown, setShowOwnerDropdown] = useState(false);
  const ownerDropdownRef = useRef<HTMLDivElement>(null);
  const [showTierDropdown, setShowTierDropdown] = useState(false);
  const tierDropdownRef = useRef<HTMLDivElement>(null);
  const [showStageDropdown, setShowStageDropdown] = useState(false);
  const stageDropdownRef = useRef<HTMLDivElement>(null);
  const [showSegmentDropdown, setShowSegmentDropdown] = useState(false);
  const segmentDropdownRef = useRef<HTMLDivElement>(null);
  const [showNewForm, setShowNewForm] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState<Date | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  // Saved views are AUDIENCES now — server-side, so they follow a rep between
  // browsers instead of living in this machine's localStorage, and the same
  // saved definition can be used as a campaign audience. `viewsKey` is passed
  // only so the hook can lift this browser's legacy views once.
  const [showSaveDialog, setShowSaveDialog] = useState(false);
  const [saveViewName, setSaveViewName] = useState("");
  const [showViewsDropdown, setShowViewsDropdown] = useState(false);
  const viewsDropdownRef = useRef<HTMLDivElement>(null);

  // Close dropdowns on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (ownerDropdownRef.current && !ownerDropdownRef.current.contains(e.target as Node)) setShowOwnerDropdown(false);
      if (tierDropdownRef.current && !tierDropdownRef.current.contains(e.target as Node)) setShowTierDropdown(false);
      if (stageDropdownRef.current && !stageDropdownRef.current.contains(e.target as Node)) setShowStageDropdown(false);
      if (segmentDropdownRef.current && !segmentDropdownRef.current.contains(e.target as Node)) setShowSegmentDropdown(false);
      if (viewsDropdownRef.current && !viewsDropdownRef.current.contains(e.target as Node)) setShowViewsDropdown(false);
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  // Persist all filters to localStorage
  useEffect(() => {
    if (!lsKey) return;
    try { localStorage.setItem(lsKey, JSON.stringify({ ownerFilters, abmTierFilters, abmStageFilters, segmentFilters })); }
    catch {}
  }, [ownerFilters, abmTierFilters, abmStageFilters, segmentFilters, lsKey]);

  const {
    views: savedViews,
    activeViewId,
    dirtyViewId,
    markDirty,
    clearActive,
    saveView: persistView,
    updateViewFilters,
    loadView: applyView,
    removeView,
  } = useAccountAudiences({
    legacyViewsKey: viewsKey,
    current: { ownerFilters, abmTierFilters, abmStageFilters, segmentFilters },
    onApply: useCallback((f: AccountViewFilters) => {
      setOwnerFilters(f.ownerFilters);
      setAbmTierFilters(f.abmTierFilters);
      setAbmStageFilters(f.abmStageFilters);
      setSegmentFilters(f.segmentFilters);
    }, []),
  });

  function toggleOwner(name: string) {
    markDirty();
    setOwnerFilters(prev => prev.includes(name) ? prev.filter(o => o !== name) : [...prev, name]);
  }
  function toggleTier(val: string) {
    markDirty();
    setAbmTierFilters(prev => prev.includes(val) ? prev.filter(v => v !== val) : [...prev, val]);
  }
  function toggleStage(val: string) {
    markDirty();
    setAbmStageFilters(prev => prev.includes(val) ? prev.filter(v => v !== val) : [...prev, val]);
  }
  function toggleSegment(val: string) {
    markDirty();
    setSegmentFilters(prev => prev.includes(val) ? prev.filter(v => v !== val) : [...prev, val]);
  }

  function saveView() {
    void persistView(saveViewName).then(() => {
      setShowSaveDialog(false);
      setSaveViewName("");
    });
  }

  function updateView(id: string) {
    void updateViewFilters(id);
  }

  function loadView(view: AccountView) {
    applyView(view);
    setShowViewsDropdown(false);
  }

  function deleteView(id: string) {
    void removeView(id);
  }

  // New account form state
  const [newName, setNewName] = useState("");
  const [newDomain, setNewDomain] = useState("");
  const [newAbmTier, setNewAbmTier] = useState("");
  const [newOwner, setNewOwner] = useState("");
  const [saving, setSaving] = useState(false);

  // ── Account delete ────────────────────────────────────────────────────────
  const [selectedAccIds, setSelectedAccIds] = useState<Set<number>>(new Set());
  const [acctDeleting, setAcctDeleting] = useState(false);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [rowToDelete, setRowToDelete] = useState<Account | null>(null);

  function toggleAcctSelect(id: number, e: React.MouseEvent) {
    e.stopPropagation();
    setSelectedAccIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function deleteSelectedAccounts() {
    if (selectedAccIds.size === 0) return;
    setAcctDeleting(true);
    try {
      const res = await fetch(`${API_BASE}/sales/accounts/bulk`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: Array.from(selectedAccIds) }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json().catch(() => ({}));
      const n = data?.deleted ?? selectedAccIds.size;
      toastUndoableDelete({
        message: `Deleted ${n} account${n !== 1 ? "s" : ""}`,
        restorePath: "/sales/accounts/restore",
        restorePayload: data?.restore ?? {},
        onRestored: fetchAccounts,
      });
      setSelectedAccIds(new Set());
      setConfirmBulkDelete(false);
      fetchAccounts();
    } catch (err) {
      console.error("Failed to delete accounts:", err);
      toast({ title: "Failed to delete accounts. Please try again.", variant: "destructive" });
    } finally {
      setAcctDeleting(false);
    }
  }

  async function deleteAccount(account: Account) {
    setAcctDeleting(true);
    try {
      const res = await fetch(`${API_BASE}/sales/accounts/${account.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json().catch(() => ({}));
      toastUndoableDelete({
        message: `Deleted ${account.displayName ?? account.name}`,
        restorePath: "/sales/accounts/restore",
        restorePayload: data?.restore ?? {},
        onRestored: fetchAccounts,
      });
      setRowToDelete(null);
      setSelectedAccIds(prev => {
        const next = new Set(prev);
        next.delete(account.id);
        return next;
      });
      fetchAccounts();
    } catch (err) {
      console.error("Failed to delete account:", err);
      toast({ title: "Failed to delete account. Please try again.", variant: "destructive" });
    } finally {
      setAcctDeleting(false);
    }
  }

  const fetchAccounts = useCallback(() => {
    setIsSyncing(true);
    Promise.all([
      fetch(`${API_BASE}/sales/accounts`).then(r => r.ok ? r.json() : []),
      fetch(`${API_BASE}/sales/signals?limit=500`).then(r => r.ok ? r.json() : { data: [] }).then(r => Array.isArray(r) ? r : r.data ?? []),
    ])
      .then(([accts, sigs]) => {
        setAccounts(accts);
        setSignals(Array.isArray(sigs) ? sigs : []);
        setLastSyncTime(new Date());
      })
      .catch(() => { setAccounts([]); setSignals([]); })
      .finally(() => {
        setLoading(false);
        setIsSyncing(false);
      });
  }, []);

  // ── Duplicates + merge ────────────────────────────────────────────────────
  const [dupGroups, setDupGroups] = useState<DuplicateGroup[]>([]);
  const [dupLoading, setDupLoading] = useState(false);
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [mergeSelectedOpen, setMergeSelectedOpen] = useState(false);

  const fetchDuplicates = useCallback(() => {
    setDupLoading(true);
    fetch(`${API_BASE}/sales/accounts/duplicates`)
      .then(r => r.ok ? r.json() : { groups: [] })
      .then((d: { groups?: DuplicateGroup[] }) => setDupGroups(d.groups ?? []))
      .catch(() => setDupGroups([]))
      .finally(() => setDupLoading(false));
  }, []);

  useEffect(() => { fetchAccounts(); fetchDuplicates(); }, [fetchAccounts, fetchDuplicates]);

  // ── Heat scoring ─────────────────────────────────────────────────────────
  const { brand } = useBrandConfig();
  const isDandy = brand?.isDandy === true;
  const heatScoring = useMemo(() => normalizeHeatScoringConfig(brand.heatScoring), [brand.heatScoring]);

  const { accountHeatMap, funnelCounts, funnelTrend } = useMemo(() => {
    const now = Date.now();
    const prevRef = now - FOURTEEN_DAYS_MS; // 14d ago = "prior 2 weeks" reference point
    const TWENTY_EIGHT_DAYS_MS = 2 * FOURTEEN_DAYS_MS;

    const sigsByAccount = new Map<number, AccountSignal[]>();
    const prevSigsByAccount = new Map<number, AccountSignal[]>();

    for (const s of signals) {
      if (!s.accountId) continue;
      const ts = new Date(s.createdAt).getTime();
      if (ts > now - FOURTEEN_DAYS_MS) {
        // current period: last 14 days
        const arr = sigsByAccount.get(s.accountId) ?? [];
        arr.push(s);
        sigsByAccount.set(s.accountId, arr);
      } else if (ts > now - TWENTY_EIGHT_DAYS_MS) {
        // previous period: 14-28 days ago
        const arr = prevSigsByAccount.get(s.accountId) ?? [];
        arr.push(s);
        prevSigsByAccount.set(s.accountId, arr);
      }
    }

    const heatMap = new Map<number, HeatTier>();
    const counts: Record<HeatTier, number> = { hot: 0, warm: 0, cool: 0, cold: 0 };
    const prevCounts: Record<HeatTier, number> = { hot: 0, warm: 0, cool: 0, cold: 0 };

    for (const acct of accounts) {
      const tier = computeHeatTier(sigsByAccount.get(acct.id) ?? [], now, heatScoring);
      heatMap.set(acct.id, tier);
      counts[tier]++;

      const prevTier = computeHeatTier(prevSigsByAccount.get(acct.id) ?? [], prevRef, heatScoring);
      prevCounts[prevTier]++;
    }

    const trend = {} as Record<HeatTier, { delta: number; pct: number }>;
    (["hot", "warm", "cool", "cold"] as HeatTier[]).forEach(t => {
      const delta = counts[t] - prevCounts[t];
      const pct = prevCounts[t] > 0 ? Math.round((delta / prevCounts[t]) * 100) : (counts[t] > 0 ? 100 : 0);
      trend[t] = { delta, pct };
    });

    return { accountHeatMap: heatMap, funnelCounts: counts, funnelTrend: trend };
  }, [accounts, signals, heatScoring]);

  const uniqueAbmTiers    = Array.from(new Set(accounts.map(a => a.abmTier).filter(Boolean))).sort() as string[];
  const uniqueAbmStages   = Array.from(new Set(accounts.map(a => a.abmStage).filter(Boolean))).sort() as string[];
  const uniqueSegments    = Array.from(new Set(accounts.map(a => a.practiceSegment).filter(Boolean))).sort() as string[];
  const uniqueOwners      = Array.from(new Set(accounts.map(a => a.owner).filter(Boolean))).sort() as string[];

  const isFiltered = !!(search || abmTierFilters.length > 0 || abmStageFilters.length > 0 || segmentFilters.length > 0 || ownerFilters.length > 0 || heatFilter);

  const filtered = accounts.filter((a) => {
    const q = search.toLowerCase();
    const matchesSearch = !search ||
      a.name.toLowerCase().includes(q) ||
      (a.displayName ?? "").toLowerCase().includes(q) ||
      (a.domain ?? "").toLowerCase().includes(q) ||
      (a.owner ?? "").toLowerCase().includes(q) ||
      (a.practiceSegment ?? "").toLowerCase().includes(q);
    const matchesTier    = abmTierFilters.length === 0    || abmTierFilters.includes(a.abmTier ?? "");
    const matchesStage   = abmStageFilters.length === 0   || abmStageFilters.includes(a.abmStage ?? "");
    const matchesSegment = segmentFilters.length === 0    || segmentFilters.includes(a.practiceSegment ?? "");
    const matchesOwner   = ownerFilters.length === 0 || ownerFilters.includes(a.owner ?? "");
    const matchesHeat    = !heatFilter            || accountHeatMap.get(a.id) === heatFilter;
    return matchesSearch && matchesTier && matchesStage && matchesSegment && matchesOwner && matchesHeat;
  });

  function clearFilters() {
    setSearch(""); setAbmTierFilters([]); setAbmStageFilters([]); setSegmentFilters([]); setOwnerFilters([]); setHeatFilter("");
    clearActive();
    if (lsKey) { try { localStorage.removeItem(lsKey); } catch {} }
  }

  const accPag = usePagination(filtered, 25);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setSaving(true);
    try {
      const res = await fetch(`${API_BASE}/sales/accounts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newName.trim(),
          domain: newDomain.trim() || null,
          abmTier: newAbmTier || null,
          owner: newOwner.trim() || null,
        }),
      });
      if (res.ok) {
        setNewName(""); setNewDomain(""); setNewAbmTier(""); setNewOwner("");
        setShowNewForm(false);
        fetchAccounts();
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <SalesLayout>
      <div className="flex flex-col gap-6 pb-12">

        <SalesPageHeader
          title="Accounts"
          description="Manage your target accounts and track engagement"
          actions={
            <Button onClick={() => setShowNewForm(!showNewForm)} className="gap-2">
              <Plus className="w-4 h-4" />
              New Account
            </Button>
          }
        />

        {/* PageHint Banner */}
        <PageHint
          id="sales-accounts"
          title="Your Target Accounts"
          description="Every company you're selling to — contacts, microsites, and engagement in one place."
          tips={[
            "Click an account for its contacts, signals, and microsites.",
            "'Generate Microsite' builds an AI-personalized page for that account.",
          ]}
          color="emerald"
          icon={Target}
        />

        {/* New Account Form */}
        {showNewForm && (
          <Card className="p-6 rounded-2xl border border-primary/30 bg-primary/5">
            <form onSubmit={handleCreate} className="flex flex-col gap-4">
              <h3 className="text-sm font-semibold text-foreground">Create New Account</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-1 block">Account Name *</label>
                  <Input
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="e.g. Acme Corp"
                    required
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-1 block">Domain</label>
                  <Input
                    value={newDomain}
                    onChange={(e) => setNewDomain(e.target.value)}
                    placeholder="e.g. example.com"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-1 block">Tier</label>
                  <select
                    value={newAbmTier}
                    onChange={(e) => setNewAbmTier(e.target.value)}
                    className="w-full h-9 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-ring"
                  >
                    <option value="">— Select tier —</option>
                    {tierOptions(isDandy).map(t => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-1 block">Account Owner</label>
                  <Input
                    value={newOwner}
                    onChange={(e) => setNewOwner(e.target.value)}
                    placeholder="e.g. Jane Smith"
                  />
                </div>
              </div>
              <div className="flex items-center gap-3">
                <Button type="submit" disabled={saving || !newName.trim()}>
                  {saving ? "Creating…" : "Create Account"}
                </Button>
                <Button type="button" variant="ghost" onClick={() => setShowNewForm(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          </Card>
        )}

        {/* ── Engagement Funnel ── */}
        <EngagementFunnel
          counts={funnelCounts}
          trend={funnelTrend}
          activeFilter={heatFilter}
          onFilter={setHeatFilter}
          loading={loading}
        />

        {/* Search + Filters */}
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search accounts, owner…" className="pl-10" />
            </div>

            {/* My Accounts quick chip */}
            {user?.name && (
              <button
                type="button"
                onClick={() => { toggleOwner(user.name); }}
                className={`flex items-center gap-1.5 h-10 px-3 rounded-md border text-sm font-medium transition-colors ${
                  ownerFilters.includes(user.name)
                    ? "bg-primary text-primary-foreground border-primary"
                    : "border-input bg-background text-muted-foreground hover:text-foreground hover:border-primary/40"
                }`}
              >
                My Accounts
              </button>
            )}

            {/* ABM Tier multi-select */}
            <div className="relative" ref={tierDropdownRef}>
              <button
                type="button"
                onClick={() => setShowTierDropdown(v => !v)}
                className={`flex items-center gap-2 h-10 pl-3 pr-2 rounded-md border text-sm transition-colors ${
                  abmTierFilters.length > 0
                    ? "border-primary/50 bg-primary/5 text-foreground"
                    : "border-input bg-background text-foreground"
                }`}
              >
                <span>
                  {abmTierFilters.length === 0
                    ? "All ABM Tiers"
                    : abmTierFilters.length === 1
                    ? displayTier(abmTierFilters[0], isDandy)
                    : `${abmTierFilters.length} Tiers`}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
              </button>
              {showTierDropdown && (
                <div className="absolute top-full left-0 mt-1 z-50 w-48 rounded-xl border border-border bg-card shadow-lg py-1 max-h-64 overflow-y-auto">
                  {uniqueAbmTiers.length === 0 ? (
                    <p className="px-3 py-2 text-xs text-muted-foreground">No tiers found</p>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => { setAbmTierFilters([]); markDirty(); }}
                        className="w-full text-left px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                      >
                        Clear selection
                      </button>
                      <div className="border-t border-border/50 my-1" />
                      {uniqueAbmTiers.map(tier => (
                        <label key={tier} className="flex items-center gap-2 px-3 py-1.5 hover:bg-muted/50 cursor-pointer rounded-sm transition-colors">
                          <input
                            type="checkbox"
                            checked={abmTierFilters.includes(tier)}
                            onChange={() => toggleTier(tier)}
                            className="w-3.5 h-3.5 accent-primary"
                          />
                          <span className="text-sm text-foreground truncate">{displayTier(tier, isDandy)}</span>
                        </label>
                      ))}
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Multi-owner dropdown — always visible */}
            <div className="relative" ref={ownerDropdownRef}>
              <button
                type="button"
                onClick={() => setShowOwnerDropdown(v => !v)}
                className={`flex items-center gap-2 h-10 pl-3 pr-2 rounded-md border text-sm transition-colors ${
                  ownerFilters.length > 0
                    ? "border-primary/50 bg-primary/5 text-foreground"
                    : "border-input bg-background text-foreground"
                }`}
              >
                <span>
                  {ownerFilters.length === 0
                    ? "All Owners"
                    : ownerFilters.length === 1
                    ? ownerFilters[0]
                    : `${ownerFilters.length} Owners`}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
              </button>
              {showOwnerDropdown && (
                <div className="absolute top-full left-0 mt-1 z-50 w-56 rounded-xl border border-border bg-card shadow-lg py-1 max-h-64 overflow-y-auto">
                  {uniqueOwners.length === 0 ? (
                    <p className="px-3 py-2 text-xs text-muted-foreground">No owners found</p>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => { setOwnerFilters([]); markDirty(); }}
                        className="w-full text-left px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                      >
                        Clear selection
                      </button>
                      <div className="border-t border-border/50 my-1" />
                      {uniqueOwners.map(owner => (
                        <label key={owner} className="flex items-center gap-2 px-3 py-1.5 hover:bg-muted/50 cursor-pointer rounded-sm transition-colors">
                          <input
                            type="checkbox"
                            checked={ownerFilters.includes(owner)}
                            onChange={() => toggleOwner(owner)}
                            className="w-3.5 h-3.5 accent-primary"
                          />
                          <span className="text-sm text-foreground truncate">{owner}</span>
                        </label>
                      ))}
                    </>
                  )}
                </div>
              )}
            </div>

            {/* ABM Stage multi-select */}
            {uniqueAbmStages.length > 0 && (
              <div className="relative" ref={stageDropdownRef}>
                <button
                  type="button"
                  onClick={() => setShowStageDropdown(v => !v)}
                  className={`flex items-center gap-2 h-10 pl-3 pr-2 rounded-md border text-sm transition-colors ${
                    abmStageFilters.length > 0
                      ? "border-primary/50 bg-primary/5 text-foreground"
                      : "border-input bg-background text-foreground"
                  }`}
                >
                  <span>
                    {abmStageFilters.length === 0
                      ? "All ABM Stages"
                      : abmStageFilters.length === 1
                      ? abmStageFilters[0]
                      : `${abmStageFilters.length} Stages`}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
                </button>
                {showStageDropdown && (
                  <div className="absolute top-full left-0 mt-1 z-50 w-52 rounded-xl border border-border bg-card shadow-lg py-1 max-h-64 overflow-y-auto">
                    <>
                      <button
                        type="button"
                        onClick={() => { setAbmStageFilters([]); markDirty(); }}
                        className="w-full text-left px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                      >
                        Clear selection
                      </button>
                      <div className="border-t border-border/50 my-1" />
                      {uniqueAbmStages.map(stage => (
                        <label key={stage} className="flex items-center gap-2 px-3 py-1.5 hover:bg-muted/50 cursor-pointer rounded-sm transition-colors">
                          <input
                            type="checkbox"
                            checked={abmStageFilters.includes(stage)}
                            onChange={() => toggleStage(stage)}
                            className="w-3.5 h-3.5 accent-primary"
                          />
                          <span className="text-sm text-foreground truncate">{stage}</span>
                        </label>
                      ))}
                    </>
                  </div>
                )}
              </div>
            )}

            {/* Segment multi-select */}
            {uniqueSegments.length > 0 && (
              <div className="relative" ref={segmentDropdownRef}>
                <button
                  type="button"
                  onClick={() => setShowSegmentDropdown(v => !v)}
                  className={`flex items-center gap-2 h-10 pl-3 pr-2 rounded-md border text-sm transition-colors ${
                    segmentFilters.length > 0
                      ? "border-primary/50 bg-primary/5 text-foreground"
                      : "border-input bg-background text-foreground"
                  }`}
                >
                  <span>
                    {segmentFilters.length === 0
                      ? "All Segments"
                      : segmentFilters.length === 1
                      ? segmentFilters[0]
                      : `${segmentFilters.length} Segments`}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
                </button>
                {showSegmentDropdown && (
                  <div className="absolute top-full left-0 mt-1 z-50 w-52 rounded-xl border border-border bg-card shadow-lg py-1 max-h-64 overflow-y-auto">
                    <>
                      <button
                        type="button"
                        onClick={() => { setSegmentFilters([]); markDirty(); }}
                        className="w-full text-left px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                      >
                        Clear selection
                      </button>
                      <div className="border-t border-border/50 my-1" />
                      {uniqueSegments.map(seg => (
                        <label key={seg} className="flex items-center gap-2 px-3 py-1.5 hover:bg-muted/50 cursor-pointer rounded-sm transition-colors">
                          <input
                            type="checkbox"
                            checked={segmentFilters.includes(seg)}
                            onChange={() => toggleSegment(seg)}
                            className="w-3.5 h-3.5 accent-primary"
                          />
                          <span className="text-sm text-foreground truncate">{seg}</span>
                        </label>
                      ))}
                    </>
                  </div>
                )}
              </div>
            )}

            {/* Update / Save view buttons */}
            {isFiltered && !activeViewId && (() => {
              const dirtyView = dirtyViewId ? savedViews.find(v => v.id === dirtyViewId) : null;
              if (dirtyView) {
                return (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => updateView(dirtyView.id)}
                      className="flex items-center gap-1.5 h-10 px-3 rounded-md border border-primary/40 bg-primary/8 text-sm text-primary hover:bg-primary/15 transition-colors font-medium"
                      title={`Save changes to "${dirtyView.name}"`}
                    >
                      <BookmarkCheck className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Update view</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setSaveViewName(""); setShowSaveDialog(true); }}
                      className="flex items-center gap-1.5 h-10 px-3 rounded-md border border-input bg-background text-sm text-muted-foreground hover:text-foreground hover:border-primary/40 transition-colors"
                      title="Save as a new view"
                    >
                      <Bookmark className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Save as new</span>
                    </button>
                  </div>
                );
              }
              return (
                <button
                  type="button"
                  onClick={() => { setSaveViewName(""); setShowSaveDialog(true); }}
                  className="flex items-center gap-1.5 h-10 px-3 rounded-md border border-input bg-background text-sm text-muted-foreground hover:text-foreground hover:border-primary/40 transition-colors"
                  title="Save this filter as a view"
                >
                  <Bookmark className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Save list view</span>
                </button>
              );
            })()}

            {/* Saved views dropdown */}
            {savedViews.length > 0 && (
              <div className="relative" ref={viewsDropdownRef}>
                <button
                  type="button"
                  onClick={() => setShowViewsDropdown(v => !v)}
                  className={`flex items-center gap-1.5 h-10 px-3 rounded-md border text-sm font-medium transition-colors ${
                    activeViewId
                      ? "border-primary/50 bg-primary/8 text-primary"
                      : "border-input bg-background text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <BookmarkCheck className="w-3.5 h-3.5" />
                  <span>{activeViewId ? savedViews.find(v => v.id === activeViewId)?.name ?? "Views" : `Views (${savedViews.length})`}</span>
                  <ChevronDown className="w-3 h-3 ml-0.5" />
                </button>
                {showViewsDropdown && (
                  <div className="absolute top-full right-0 mt-1 z-50 w-56 rounded-xl border border-border bg-card shadow-lg py-1">
                    <p className="px-3 py-1 text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Saved Views</p>
                    {savedViews.map(view => (
                      <div key={view.id} className="flex items-center gap-1 px-2 py-1 hover:bg-muted/50 rounded-sm group">
                        <button
                          type="button"
                          onClick={() => loadView(view)}
                          className={`flex-1 text-left text-sm truncate py-0.5 ${activeViewId === view.id ? "text-primary font-medium" : "text-foreground"}`}
                        >
                          {view.name}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); deleteView(view.id); }}
                          className="p-1 rounded text-muted-foreground/50 hover:text-destructive hover:bg-destructive/10 transition-all shrink-0"
                          title="Delete view"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Save view dialog */}
          {showSaveDialog && (
            <div className="flex items-center gap-2 px-3 py-2 bg-primary/5 border border-primary/20 rounded-lg">
              <Bookmark className="w-3.5 h-3.5 text-primary shrink-0" />
              <Input
                value={saveViewName}
                onChange={(e) => setSaveViewName(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") saveView(); if (e.key === "Escape") setShowSaveDialog(false); }}
                placeholder="View name…"
                className="h-7 text-sm flex-1"
                autoFocus
              />
              <Button size="sm" className="h-7 px-3 text-xs" onClick={saveView} disabled={!saveViewName.trim()}>Save</Button>
              <button onClick={() => setShowSaveDialog(false)} className="text-muted-foreground hover:text-foreground"><X className="w-3.5 h-3.5" /></button>
            </div>
          )}

          {isFiltered && !showSaveDialog && (
            <div className="flex items-center gap-2 px-3 py-2 bg-primary/5 border border-primary/15 rounded-lg text-sm text-muted-foreground">
              {activeViewId && <BookmarkCheck className="w-3.5 h-3.5 text-primary shrink-0" />}
              <span>
                {activeViewId && <span className="font-medium text-foreground mr-1">{savedViews.find(v => v.id === activeViewId)?.name} · </span>}
                {filtered.length} account{filtered.length !== 1 ? "s" : ""} match your filters
              </span>
              <button onClick={clearFilters} className="text-xs text-primary hover:underline ml-1">Clear all</button>
            </div>
          )}
        </div>

        {/* Sync Status */}
        <div className="flex items-center gap-2 text-xs text-muted-foreground bg-muted/30 rounded-lg px-3 py-2 border border-border/40">
          <div className="flex-1">
            <span className="text-muted-foreground">Data last uploaded</span>
            {lastSyncTime && (
              <span className="text-muted-foreground/70">
                {" "} · {format(lastSyncTime, "MMM d, h:mm a")}
              </span>
            )}
          </div>
          <DataImportButton onImported={fetchAccounts} />
          <Button
            size="sm"
            variant="ghost"
            onClick={async () => {
              setIsSyncing(true);
              try {
                await fetch(`${API_BASE}/sales/sfdc/sync/accounts`, { method: "POST" });
                fetchAccounts();
              } catch (error) {
                console.error("Failed to sync accounts:", error);
                setIsSyncing(false);
              }
            }}
            disabled={isSyncing}
            className="h-7 w-7 p-0"
            title="Sync accounts from Salesforce"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? "animate-spin" : ""}`} />
          </Button>
        </div>

        {/* Possible duplicates */}
        {dupGroups.length > 0 && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-300/50 bg-amber-50/70 px-3 py-2 text-sm dark:border-amber-500/30 dark:bg-amber-900/15">
            <span className="flex items-center gap-2 text-foreground">
              <Merge className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              {dupGroups.length === 1
                ? "1 set of accounts looks like the same company."
                : `${dupGroups.length} sets of accounts look like the same company.`}
            </span>
            <Button size="sm" variant="outline" className="h-7 text-xs shrink-0" onClick={() => setShowDuplicates(true)}>
              Review duplicates
            </Button>
          </div>
        )}

        {/* Account List */}
        {loading ? (
          <div className="flex flex-col gap-3">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-[72px] rounded-2xl" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <Card className="flex items-center gap-4 p-6 rounded-2xl border border-dashed border-border">
            <div className="w-12 h-12 rounded-xl bg-muted/50 flex items-center justify-center">
              <Building2 className="w-6 h-6 text-muted-foreground" />
            </div>
            <div>
              <p className="font-semibold text-foreground">
                {search ? "No accounts match your search" : "No accounts yet"}
              </p>
              <p className="text-sm text-muted-foreground mt-0.5">
                {search ? "Try a different search term" : "Click 'New Account' to add your first target account"}
              </p>
            </div>
          </Card>
        ) : (
          <div className="flex flex-col gap-2.5">
            {/* Selection toolbar */}
            {selectedAccIds.size > 0 && (
              <div className="flex flex-col gap-1.5 px-4 py-2.5 rounded-xl bg-muted/50 border border-border text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-foreground font-medium">
                    {selectedAccIds.size} account{selectedAccIds.size !== 1 ? "s" : ""} selected
                  </span>
                  <div className="flex items-center gap-2">
                    <button onClick={() => setSelectedAccIds(new Set())} className="text-xs text-muted-foreground hover:text-foreground transition-colors">Clear</button>
                    <button
                      onClick={() => setMergeSelectedOpen(true)}
                      disabled={selectedAccIds.size < 2}
                      title={selectedAccIds.size < 2 ? "Select two or more accounts to merge" : undefined}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-foreground text-xs font-medium hover:bg-muted transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <Merge className="w-3.5 h-3.5" />
                      Merge
                    </button>
                    <button
                      onClick={() => setConfirmBulkDelete(true)}
                      disabled={acctDeleting}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-destructive text-destructive-foreground text-xs font-medium hover:bg-destructive/90 transition-colors disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {acctDeleting ? "Deleting…" : `Delete ${selectedAccIds.size}`}
                    </button>
                  </div>
                </div>
                {selectedAccIds.size < 2 && (
                  <span className="text-xs text-muted-foreground">Select another account to merge them.</span>
                )}
              </div>
            )}
            {accPag.pageItems.map((account) => {
              const isSelected = selectedAccIds.has(account.id);
              return (
              <div
                key={account.id}
                onClick={() => navigate(`/sales/accounts/${account.id}`)}
                className={`group flex items-center gap-4 px-5 py-4 bg-card border rounded-2xl hover:border-primary/25 hover:shadow-md transition-all duration-150 cursor-pointer ${isSelected ? "border-primary/50 bg-primary/5" : "border-border/60"}`}
              >
                {/* Selection checkbox */}
                <button
                  onClick={(e) => toggleAcctSelect(account.id, e)}
                  className={`flex-shrink-0 w-5 h-5 rounded border-2 flex items-center justify-center transition-colors -ml-1 ${isSelected ? "border-primary" : ""}`}
                  aria-pressed={isSelected}
                  title={isSelected ? "Deselect" : "Select to merge or delete"}
                >
                  {isSelected && <Check className="w-3 h-3 text-primary" />}
                </button>
                <div className="flex-shrink-0 w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
                  <Building2 className="w-5 h-5 text-primary" />
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                    <span className="font-semibold text-foreground text-sm">{account.displayName ?? account.name}</span>
                    {account.abmTier && (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400">
                        {displayTier(account.abmTier, isDandy)}
                      </span>
                    )}
                    {account.abmStage && (
                      <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${abmStageStyle(account.abmStage)}`}>
                        {account.abmStage}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-xs text-muted-foreground flex-wrap">
                    {account.displayName && <span className="text-muted-foreground/50 truncate max-w-[160px]" title={account.name}>SF: {account.name}</span>}
                    {account.practiceSegment && <span>{account.practiceSegment}</span>}
                    {account.domain && (
                      <span className="flex items-center gap-1">
                        <Globe className="w-3 h-3" />
                        {account.domain}
                      </span>
                    )}
                    {account.numLocations && <span>{account.numLocations} locations</span>}
                    {account.owner && <span>· {account.owner}</span>}
                  </div>
                </div>

                <div className="hidden md:flex items-center gap-4 text-xs text-muted-foreground shrink-0">
                  {(account.contactCount ?? 0) > 0 && (
                    <InfoTip content="Total contacts imported for this account. Add more from the account detail page." color="default">
                      <span className="flex items-center gap-1 cursor-help">
                        <Users className="w-3 h-3" />
                        {account.contactCount}
                      </span>
                    </InfoTip>
                  )}
                  <span>{format(new Date(account.updatedAt), "MMM d")}</span>
                </div>

                <button
                  onClick={(e) => { e.stopPropagation(); setRowToDelete(account); }}
                  className="flex-shrink-0 w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground/50 hover:text-destructive hover:bg-destructive/10 opacity-0 group-hover:opacity-100 transition-all"
                  title="Delete account"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
                <ChevronRight className="w-4 h-4 text-muted-foreground/40 group-hover:text-primary transition-colors" />
              </div>
              );
            })}
            <PaginationBar
              page={accPag.page} totalPages={accPag.totalPages}
              from={accPag.from} to={accPag.to} total={accPag.total}
              onPage={accPag.setPage} label="accounts"
            />
          </div>
        )}
      </div>

      <AccountMergeDialog
        open={mergeSelectedOpen}
        onOpenChange={setMergeSelectedOpen}
        accounts={accounts.filter(a => selectedAccIds.has(a.id))}
        onMerged={(r) => {
          toast({ title: `Merged into ${r.account.displayName ?? r.account.name}` });
          setSelectedAccIds(new Set());
          fetchAccounts();
          fetchDuplicates();
        }}
      />

      <AccountDuplicatesDialog
        open={showDuplicates}
        onOpenChange={setShowDuplicates}
        groups={dupGroups}
        loading={dupLoading}
        onChanged={(message) => {
          toast({ title: message });
          fetchAccounts();
          fetchDuplicates();
        }}
      />

      <ConfirmDialog
        open={confirmBulkDelete}
        onOpenChange={(o) => { if (!acctDeleting) setConfirmBulkDelete(o); }}
        title={`Delete ${selectedAccIds.size} account${selectedAccIds.size !== 1 ? "s" : ""}?`}
        description={
          <>
            This permanently deletes the selected account{selectedAccIds.size !== 1 ? "s" : ""} along with their contacts, signals, and briefings. This cannot be undone.
            {accounts.some(a => selectedAccIds.has(a.id) && a.salesforceId) && (
              <span className="block mt-2 text-amber-600 dark:text-amber-400">
                Some selected accounts are synced from Salesforce and may reappear on the next sync.
              </span>
            )}
          </>
        }
        confirmLabel={acctDeleting ? "Deleting…" : "Delete"}
        destructive
        loading={acctDeleting}
        onConfirm={deleteSelectedAccounts}
      />

      <ConfirmDialog
        open={rowToDelete !== null}
        onOpenChange={(o) => { if (!o && !acctDeleting) setRowToDelete(null); }}
        title="Delete account?"
        description={
          <>
            This permanently deletes <strong>{rowToDelete?.displayName ?? rowToDelete?.name}</strong> along with its contacts, signals, and briefings. This cannot be undone.
            {rowToDelete?.salesforceId && (
              <span className="block mt-2 text-amber-600 dark:text-amber-400">
                This account is synced from Salesforce and may reappear on the next sync.
              </span>
            )}
          </>
        }
        confirmLabel={acctDeleting ? "Deleting…" : "Delete"}
        destructive
        loading={acctDeleting}
        onConfirm={() => { if (rowToDelete) deleteAccount(rowToDelete); }}
      />
    </SalesLayout>
  );
}

/* ─── Briefing Panel ─────────────────────────────────────────── */

interface BriefingData {
  companyName?: string;
  overview?: string;
  tier?: string;
  organizationalModel?: string;
  leadership?: { name: string; title: string }[];
  sizeAndLocations?: {
    locationCount?: string | null;
    regions?: string[];
    headquarters?: string | null;
    estimatedRevenue?: string | null;
    ownership?: string | null;
  };
  recentNews?: { headline: string; summary: string; date?: string | null }[];
  buyingCommittee?: { role: string; painPoints: string; recommendedMessage: string }[];
  fitAnalysis?: {
    primaryValueProp?: string;
    keyPainPoints?: string[];
    proofPoints?: string[];
    potentialObjections?: string[];
    recommendedApproach?: string;
  };
  talkingPoints?: string[];
  pageRecommendations?: {
    heroHeadline?: string;
    contentFocus?: string;
    ctaStrategy?: string;
  };
  sources?: string[];
}

interface Briefing {
  id: number;
  accountId: number;
  briefingData: BriefingData;
  status: string;
  createdAt: string;
  updatedAt: string;
}

function BriefingPanel({ accountId }: { accountId: number }) {
  const [briefing, setBriefing] = useState<Briefing | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`${API_BASE}/sales/accounts/${accountId}/briefing`)
      .then((r) => (r.ok ? r.json() : null))
      .then(setBriefing)
      .catch(() => setBriefing(null))
      .finally(() => setLoading(false));
  }, [accountId]);

  async function generateBriefing() {
    setGenerating(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/sales/accounts/${accountId}/briefing`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setBriefing(data);
        setExpanded(true);
      } else {
        setError(data?.error ?? `Briefing failed (${res.status}). Please try again.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error. Please try again.");
    } finally {
      setGenerating(false);
    }
  }

  if (loading) {
    return <Skeleton className="h-[120px] rounded-2xl" />;
  }

  const data = briefing?.briefingData;

  // No briefing yet — show generate CTA
  if (!briefing || !data?.overview || data.overview.includes("not yet available")) {
    return (
      <Card className="p-5 rounded-2xl border border-dashed border-primary/30 bg-primary/5">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center">
            <Brain className="w-6 h-6 text-primary" />
          </div>
          <div className="flex-1">
            <p className="font-semibold text-foreground text-sm">AI Account Briefing</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              Generate an AI-powered research briefing with leadership, news, pain points, and recommended approach
            </p>
          </div>
          <Button onClick={generateBriefing} disabled={generating} className="gap-2">
            {generating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Researching…
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                Generate Briefing
              </>
            )}
          </Button>
        </div>
        {error && (
          <div className="mt-3 px-3 py-2 rounded-md bg-red-50 border border-red-200 text-xs text-red-700 leading-snug dark:bg-red-950/30 dark:border-red-900/50 dark:text-red-400">
            {error}
          </div>
        )}
      </Card>
    );
  }

  // Briefing exists — show expandable summary
  return (
    <Card className="rounded-2xl border border-border/60 overflow-hidden">
      {/* Header — always visible */}
      <div
        className="flex items-center gap-4 p-5 cursor-pointer hover:bg-muted/30 transition-colors"
        onClick={() => setExpanded(!expanded)}
      >
        <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
          <Brain className="w-5 h-5 text-primary" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <p className="font-semibold text-foreground text-sm">AI Briefing</p>
            {data.tier && data.tier !== "Unknown" && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400">
                {data.tier}
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1">{data.overview}</p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 shrink-0"
          onClick={(e) => { e.stopPropagation(); generateBriefing(); }}
          disabled={generating}
          title="Refresh briefing"
        >
          {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
        </Button>
        {expanded ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
      </div>

      {/* Expanded Content */}
      {expanded && (
        <div className="px-5 pb-5 flex flex-col gap-5 border-t border-border/40 pt-5">

          {/* Overview */}
          {data.overview && (
            <div>
              <p className="text-sm text-foreground leading-relaxed">{data.overview}</p>
            </div>
          )}

          {/* Size & Locations */}
          {data.sizeAndLocations && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {data.sizeAndLocations.locationCount && (
                <div className="p-3 rounded-xl bg-muted/40">
                  <p className="text-[10px] uppercase tracking-wider font-bold text-muted-foreground">Locations</p>
                  <p className="text-sm font-semibold text-foreground mt-1">{data.sizeAndLocations.locationCount}</p>
                </div>
              )}
              {data.sizeAndLocations.headquarters && (
                <div className="p-3 rounded-xl bg-muted/40">
                  <p className="text-[10px] uppercase tracking-wider font-bold text-muted-foreground">HQ</p>
                  <p className="text-sm font-semibold text-foreground mt-1">{data.sizeAndLocations.headquarters}</p>
                </div>
              )}
              {data.sizeAndLocations.estimatedRevenue && (
                <div className="p-3 rounded-xl bg-muted/40">
                  <p className="text-[10px] uppercase tracking-wider font-bold text-muted-foreground">Revenue</p>
                  <p className="text-sm font-semibold text-foreground mt-1">{data.sizeAndLocations.estimatedRevenue}</p>
                </div>
              )}
              {data.sizeAndLocations.ownership && (
                <div className="p-3 rounded-xl bg-muted/40">
                  <p className="text-[10px] uppercase tracking-wider font-bold text-muted-foreground">Ownership</p>
                  <p className="text-sm font-semibold text-foreground mt-1">{data.sizeAndLocations.ownership}</p>
                </div>
              )}
            </div>
          )}

          {/* Leadership */}
          {data.leadership && data.leadership.length > 0 && (
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">Leadership</h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {data.leadership.map((person, i) => (
                  <div key={i} className="flex items-center gap-3 p-3 rounded-xl bg-muted/30">
                    <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center text-xs font-bold text-primary">
                      {person.name?.[0] ?? "?"}
                    </div>
                    <div>
                      <p className="text-sm font-medium text-foreground">{person.name}</p>
                      <p className="text-xs text-muted-foreground">{person.title}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Fit Analysis */}
          {data.fitAnalysis && data.fitAnalysis.primaryValueProp && (
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">Fit Analysis</h4>
              <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-900/10 border border-emerald-200/60 dark:border-emerald-900/30">
                <p className="text-sm font-medium text-emerald-800 dark:text-emerald-300">{data.fitAnalysis.primaryValueProp}</p>
                {data.fitAnalysis.keyPainPoints && data.fitAnalysis.keyPainPoints.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {data.fitAnalysis.keyPainPoints.map((pt, i) => (
                      <span key={i} className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400">
                        {pt}
                      </span>
                    ))}
                  </div>
                )}
                {data.fitAnalysis.recommendedApproach && (
                  <p className="text-xs text-emerald-700 dark:text-emerald-400 mt-3">
                    <span className="font-semibold">Approach:</span> {data.fitAnalysis.recommendedApproach}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Buying Committee */}
          {data.buyingCommittee && data.buyingCommittee.length > 0 && (
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">Buying Committee</h4>
              <div className="flex flex-col gap-2">
                {data.buyingCommittee.map((person, i) => (
                  <div key={i} className="p-3 rounded-xl bg-muted/30">
                    <p className="text-sm font-medium text-foreground">{person.role}</p>
                    <p className="text-xs text-muted-foreground mt-1">{person.painPoints}</p>
                    <p className="text-xs text-primary mt-1 italic">{person.recommendedMessage}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Talking Points */}
          {data.talkingPoints && data.talkingPoints.length > 0 && (
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">Talking Points</h4>
              <div className="flex flex-col gap-1.5">
                {data.talkingPoints.map((pt, i) => (
                  <div key={i} className="flex items-start gap-2 text-sm text-foreground">
                    <MessageSquare className="w-3.5 h-3.5 text-primary mt-0.5 shrink-0" />
                    <span>{pt}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Recent News */}
          {data.recentNews && data.recentNews.length > 0 && (
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">Recent News</h4>
              <div className="flex flex-col gap-2">
                {data.recentNews.map((news, i) => (
                  <div key={i} className="p-3 rounded-xl bg-muted/30">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-medium text-foreground">{news.headline}</p>
                      {news.date && <span className="text-[10px] text-muted-foreground">{news.date}</span>}
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">{news.summary}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Page Recommendations */}
          {data.pageRecommendations && data.pageRecommendations.heroHeadline && (
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">Microsite Recommendations</h4>
              <div className="p-4 rounded-xl bg-primary/5 border border-primary/20">
                <p className="text-sm font-medium text-foreground">"{data.pageRecommendations.heroHeadline}"</p>
                {data.pageRecommendations.contentFocus && (
                  <p className="text-xs text-muted-foreground mt-2">
                    <span className="font-semibold">Focus:</span> {data.pageRecommendations.contentFocus}
                  </p>
                )}
                {data.pageRecommendations.ctaStrategy && (
                  <p className="text-xs text-muted-foreground mt-1">
                    <span className="font-semibold">CTA:</span> {data.pageRecommendations.ctaStrategy}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Sources */}
          {data.sources && data.sources.length > 0 && (
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">Sources</h4>
              <div className="flex flex-wrap gap-1.5">
                {data.sources.map((src, i) => (
                  <a
                    key={i}
                    href={src}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-muted/40 text-[11px] text-muted-foreground hover:text-primary hover:bg-primary/5 transition-colors"
                  >
                    <ExternalLink className="w-3 h-3" />
                    {new URL(src).hostname.replace("www.", "")}
                  </a>
                ))}
              </div>
            </div>
          )}

          {/* Updated timestamp */}
          {briefing?.updatedAt && (
            <p className="text-[10px] text-muted-foreground text-right">
              Last updated {format(new Date(briefing.updatedAt), "MMM d, yyyy 'at' h:mm a")}
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

/* ─── Activity Timeline ──────────────────────────────────────── */

interface Signal {
  id: number;
  accountId: number | null;
  contactId: number | null;
  contactName?: string | null;
  type: string;
  source: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

const signalConfig: Record<string, { icon: typeof Activity; label: string; color: string }> = {
  page_view: { icon: Eye, label: "Page View", color: "text-blue-500" },
  email_open: { icon: Mail, label: "Email Opened", color: "text-amber-500" },
  email_click: { icon: MousePointerClick, label: "Email Clicked", color: "text-emerald-500" },
  form_submit: { icon: FileText, label: "Form Submitted", color: "text-purple-500" },
  visitor_identified: { icon: Users, label: "Visitor Identified", color: "text-primary" },
};

function ActivityTimeline({ accountId, contacts }: { accountId: number; contacts: Contact[] }) {
  const [signals, setSignals] = useState<Signal[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`${API_BASE}/sales/signals?accountId=${accountId}&limit=20`)
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then((res) => Array.isArray(res) ? res : res.data ?? [])
      .then(setSignals)
      .catch(() => setSignals([]))
      .finally(() => setLoading(false));
  }, [accountId]);

  if (loading) return <Skeleton className="h-[120px] rounded-2xl" />;
  if (signals.length === 0) {
    return (
      <Card className="flex items-center gap-4 p-5 rounded-2xl border border-dashed border-border">
        <div className="w-10 h-10 rounded-xl bg-muted/50 flex items-center justify-center">
          <Activity className="w-5 h-5 text-muted-foreground" />
        </div>
        <div>
          <p className="font-semibold text-foreground text-sm">No activity yet</p>
          <p className="text-xs text-muted-foreground mt-0.5">
            Signals will appear here when contacts engage with microsites and emails
          </p>
        </div>
      </Card>
    );
  }

  const contactMap = new Map(contacts.map((c) => [c.id, c]));

  return (
    <div className="flex flex-col gap-2">
      {signals.map((signal) => {
        const config = signalConfig[signal.type] ?? { icon: Activity, label: signal.type, color: "text-muted-foreground" };
        const Icon = config.icon;
        const contact = signal.contactId ? contactMap.get(signal.contactId) : null;
        const meta = (signal.metadata ?? {}) as Record<string, string | undefined>;
        // Resolve a display name: linked contact → API contactName → visitor metadata
        const metaName = [meta.firstName, meta.lastName].filter(Boolean).join(" ");
        const displayName = contact
          ? `${contact.firstName} ${contact.lastName}`
          : signal.contactName || metaName || null;

        const row = (
          <div className={`flex items-start gap-3 px-4 py-3 bg-card border border-border/60 rounded-xl transition-colors ${contact ? "hover:bg-muted/30 cursor-pointer" : ""}`}>
            <div className={`mt-0.5 ${config.color}`}>
              <Icon className="w-4 h-4" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm text-foreground">
                <span className="font-medium">{config.label}</span>
                {displayName && (
                  <>
                    <span className="text-muted-foreground"> by </span>
                    <span className="font-medium text-foreground">{displayName}</span>
                  </>
                )}
              </p>
              {signal.source && (
                <p className="text-xs text-muted-foreground mt-0.5">{signal.source}</p>
              )}
            </div>
            <span className="text-[10px] text-muted-foreground shrink-0">
              {format(new Date(signal.createdAt), "MMM d, h:mm a")}
            </span>
          </div>
        );

        return contact ? (
          <Link key={signal.id} href={`/sales/contacts/${contact.id}`}>
            {row}
          </Link>
        ) : (
          <div key={signal.id}>{row}</div>
        );
      })}
    </div>
  );
}

/* ─── Combined Data Import Button ────────────────────────────── */

type ImportMode = null | "contacts" | "display-names";

function DataImportButton({ onImported }: { onImported: () => void }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<ImportMode>(null);

  // ── Display-names state ──────────────────────────────────────
  const dnFileRef = useRef<HTMLInputElement>(null);
  const [dnRows, setDnRows] = useState<Record<string, string>[]>([]);
  const [dnPreview, setDnPreview] = useState<{ sfdcId: string | null; accountName: string | null; displayName: string }[]>([]);
  const [dnLoading, setDnLoading] = useState(false);
  const [dnResult, setDnResult] = useState<{ updated: number; notFound: number; skipped: number; notFoundNames: string[] } | null>(null);
  const [dnError, setDnError] = useState("");

  // ── Contacts state ───────────────────────────────────────────
  const ctFileRef = useRef<HTMLInputElement>(null);
  const [ctRows, setCtRows] = useState<Record<string, string>[]>([]);
  const [ctHeaders, setCtHeaders] = useState<string[]>([]);
  const [ctMapping, setCtMapping] = useState<Record<string, string>>({});
  const [ctLoading, setCtLoading] = useState(false);
  const [ctResult, setCtResult] = useState<{ imported: number; errors: number } | null>(null);
  const [ctError, setCtError] = useState("");

  function resetAll() {
    setMode(null);
    setDnRows([]); setDnPreview([]); setDnLoading(false); setDnResult(null); setDnError("");
    setCtRows([]); setCtHeaders([]); setCtMapping({}); setCtLoading(false); setCtResult(null); setCtError("");
  }
  function closeModal() { setOpen(false); resetAll(); }

  // ── Parse CSV ────────────────────────────────────────────────
  function parseCSV(text: string): Record<string, string>[] {
    const lines = text.split("\n").map(l => l.trim()).filter(Boolean);
    if (lines.length < 2) return [];
    const headers = lines[0].split(",").map(h => h.trim().replace(/^"|"$/g, ""));
    return lines.slice(1).map(line => {
      const vals = line.split(",").map(v => v.trim().replace(/^"|"$/g, ""));
      const row: Record<string, string> = {};
      headers.forEach((h, i) => { row[h] = vals[i] ?? ""; });
      return row;
    });
  }

  // ── Display-names handlers ───────────────────────────────────
  function normDnRow(r: Record<string, string>) {
    return {
      sfdcId: (r.sfdc_id ?? r.sfdcId ?? r.salesforce_id ?? "").trim() || null,
      accountName: (r.account_name ?? r.accountName ?? r.name ?? "").trim() || null,
      displayName: (r.display_name ?? r.displayName ?? r.clean_name ?? "").trim(),
    };
  }
  function handleDnFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = evt => {
      const rows = parseCSV(evt.target?.result as string);
      setDnRows(rows); setDnPreview(rows.slice(0, 5).map(normDnRow)); setDnResult(null); setDnError(""); setMode("display-names"); setOpen(true);
    };
    reader.readAsText(file); e.target.value = "";
  }
  async function handleDnApply() {
    setDnLoading(true); setDnError("");
    try {
      const res = await fetch(`${API_BASE}/sales/import/display-names`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows: dnRows }),
      });
      const data = await res.json() as { success?: boolean; summary?: typeof dnResult; error?: string };
      if (!res.ok || !data.success) throw new Error(data.error ?? "Import failed");
      setDnResult(data.summary!); onImported();
    } catch (err) { setDnError(err instanceof Error ? err.message : "Import failed"); }
    finally { setDnLoading(false); }
  }

  // ── Contacts handlers ────────────────────────────────────────
  const CT_FIELD_MAP: Record<string, string> = {
    "first_name": "firstName", "first name": "firstName", "firstname": "firstName",
    "last_name": "lastName", "last name": "lastName", "lastname": "lastName",
    "email": "email", "email_address": "email",
    "title": "title", "job_title": "title", "job title": "title",
    "role": "role", "buyer_role": "role",
    "phone": "phone", "phone_number": "phone",
    "account_name": "accountName", "account": "accountName",
  };
  const CT_TARGET_FIELDS = ["firstName", "lastName", "email", "title", "role", "phone", "accountName"];

  function handleCtFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = evt => {
      const rows = parseCSV(evt.target?.result as string);
      const hdrs = rows.length > 0 ? Object.keys(rows[0]) : [];
      const autoMap: Record<string, string> = {};
      hdrs.forEach(h => { const k = h.toLowerCase().trim(); if (CT_FIELD_MAP[k]) autoMap[h] = CT_FIELD_MAP[k]; });
      setCtRows(rows); setCtHeaders(hdrs); setCtMapping(autoMap); setCtResult(null); setCtError(""); setMode("contacts"); setOpen(true);
    };
    reader.readAsText(file); e.target.value = "";
  }
  async function handleCtImport() {
    setCtLoading(true); setCtError("");
    let imported = 0; let errors = 0;
    for (const row of ctRows) {
      const contact: Record<string, unknown> = {};
      for (const [csvCol, field] of Object.entries(ctMapping)) {
        if (field && row[csvCol]) contact[field] = row[csvCol];
      }
      if (!contact.firstName || !contact.lastName) { errors++; continue; }
      try {
        const res = await fetch(`${API_BASE}/sales/contacts`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(contact) });
        if (res.ok) imported++; else errors++;
      } catch { errors++; }
    }
    setCtResult({ imported, errors }); setCtLoading(false);
    if (imported > 0) onImported();
  }

  return (
    <>
      <input ref={dnFileRef} type="file" accept=".csv" className="hidden" onChange={handleDnFile} />
      <input ref={ctFileRef} type="file" accept=".csv" className="hidden" onChange={handleCtFile} />

      <Button
        size="sm" variant="ghost"
        className="h-7 px-2 text-xs gap-1 text-muted-foreground"
        onClick={() => { setOpen(true); setMode(null); }}
      >
        <Upload className="w-3.5 h-3.5" />
        Import data
      </Button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm" onClick={e => { if (e.target === e.currentTarget) closeModal(); }}>
          <div className="bg-card rounded-2xl shadow-2xl w-full max-w-lg flex flex-col gap-4 p-6">
            {/* Header */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                {mode !== null && (
                  <button onClick={() => { setMode(null); setDnRows([]); setDnResult(null); setCtRows([]); setCtResult(null); }} className="w-6 h-6 rounded-full hover:bg-muted flex items-center justify-center">
                    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m12 19-7-7 7-7"/><path d="M19 12H5"/></svg>
                  </button>
                )}
                <h2 className="text-sm font-bold text-foreground">
                  {mode === null ? "Import data" : mode === "contacts" ? "Import contacts" : "Import display names"}
                </h2>
              </div>
              <button onClick={closeModal} className="w-7 h-7 rounded-full hover:bg-muted flex items-center justify-center">
                <X className="w-4 h-4 text-muted-foreground" />
              </button>
            </div>

            {/* Choice screen */}
            {mode === null && (
              <div className="grid grid-cols-2 gap-3">
                <button
                  onClick={() => ctFileRef.current?.click()}
                  className="flex flex-col items-start gap-2 p-4 rounded-xl border border-border hover:border-primary/40 hover:bg-muted/30 transition-all text-left"
                >
                  <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center">
                    <Users className="w-4 h-4 text-primary" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-foreground">Import contacts</p>
                    <p className="text-xs text-muted-foreground mt-0.5">Upload a CSV to bulk-add contacts</p>
                  </div>
                </button>
                <button
                  onClick={() => dnFileRef.current?.click()}
                  className="flex flex-col items-start gap-2 p-4 rounded-xl border border-border hover:border-primary/40 hover:bg-muted/30 transition-all text-left"
                >
                  <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center">
                    <Tags className="w-4 h-4 text-primary" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-foreground">Import display names</p>
                    <p className="text-xs text-muted-foreground mt-0.5">Bulk-set clean names for accounts</p>
                  </div>
                </button>
              </div>
            )}

            {/* Display names flow */}
            {mode === "display-names" && !dnResult && (
              <>
                <div className="text-xs text-muted-foreground bg-muted/40 rounded-lg px-3 py-2 border border-border/40">
                  <p className="font-medium text-foreground mb-1">Expected columns (any order):</p>
                  <p><code className="font-mono">sfdc_id</code> — Salesforce Account ID (primary match key)</p>
                  <p><code className="font-mono">account_name</code> — account name (fallback if no sfdc_id)</p>
                  <p><code className="font-mono">display_name</code> — clean name to use in the UI and outreach</p>
                  <p className="mt-1 text-muted-foreground/70">Leave display_name blank to clear a name back to the raw value.</p>
                </div>
                {dnPreview.length > 0 && (
                  <div className="rounded-lg border border-border overflow-hidden">
                    <table className="w-full text-xs">
                      <thead className="bg-muted/50">
                        <tr>
                          <th className="text-left px-3 py-1.5 text-muted-foreground font-medium">Match</th>
                          <th className="text-left px-3 py-1.5 text-muted-foreground font-medium">Display name</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {dnPreview.map((r, i) => (
                          <tr key={i}>
                            <td className="px-3 py-1.5 text-foreground font-mono truncate max-w-[180px]">{r.sfdcId ?? r.accountName ?? <span className="text-destructive">missing</span>}</td>
                            <td className="px-3 py-1.5 text-foreground truncate max-w-[180px]">{r.displayName || <span className="text-muted-foreground italic">clear</span>}</td>
                          </tr>
                        ))}
                        {dnRows.length > 5 && <tr><td colSpan={2} className="px-3 py-1.5 text-muted-foreground text-center">+ {dnRows.length - 5} more rows</td></tr>}
                      </tbody>
                    </table>
                  </div>
                )}
                {dnError && <p className="text-xs text-destructive">{dnError}</p>}
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="outline" onClick={() => dnFileRef.current?.click()}>Choose different file</Button>
                  <Button size="sm" onClick={handleDnApply} disabled={dnLoading || dnRows.length === 0}>
                    {dnLoading ? <><Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />Applying…</> : `Apply to ${dnRows.length} accounts`}
                  </Button>
                </div>
              </>
            )}

            {mode === "display-names" && dnResult && (
              <>
                <div className="flex items-center gap-3">
                  <div className="flex-1 rounded-lg bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 px-4 py-3 text-center">
                    <p className="text-2xl font-bold text-green-700 dark:text-green-400">{dnResult.updated}</p>
                    <p className="text-xs text-green-600 dark:text-green-500 mt-0.5">updated</p>
                  </div>
                  {dnResult.notFound > 0 && (
                    <div className="flex-1 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 px-4 py-3 text-center">
                      <p className="text-2xl font-bold text-amber-700 dark:text-amber-400">{dnResult.notFound}</p>
                      <p className="text-xs text-amber-600 dark:text-amber-500 mt-0.5">not found</p>
                    </div>
                  )}
                  {dnResult.skipped > 0 && (
                    <div className="flex-1 rounded-lg bg-muted/50 border border-border px-4 py-3 text-center">
                      <p className="text-2xl font-bold text-muted-foreground">{dnResult.skipped}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">skipped</p>
                    </div>
                  )}
                </div>
                {dnResult.notFoundNames.length > 0 && (
                  <div className="rounded-lg border border-border bg-muted/30 px-3 py-2 max-h-28 overflow-y-auto">
                    <p className="text-xs font-medium text-muted-foreground mb-1">Not matched:</p>
                    {dnResult.notFoundNames.map((n, i) => <p key={i} className="text-xs text-muted-foreground font-mono truncate">{n}</p>)}
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="outline" onClick={closeModal}>Close</Button>
                  <Button size="sm" variant="ghost" onClick={() => { setDnResult(null); dnFileRef.current?.click(); }}>Import another file</Button>
                </div>
              </>
            )}

            {/* Contacts flow */}
            {mode === "contacts" && !ctResult && ctRows.length > 0 && (
              <>
                <p className="text-xs text-muted-foreground">{ctRows.length} rows found · map CSV columns to contact fields</p>
                <div className="rounded-lg border border-border overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/50">
                      <tr>
                        <th className="text-left px-3 py-1.5 text-muted-foreground font-medium">CSV column</th>
                        <th className="text-left px-3 py-1.5 text-muted-foreground font-medium">Maps to</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {ctHeaders.map(h => (
                        <tr key={h}>
                          <td className="px-3 py-1.5 font-mono text-foreground">{h}</td>
                          <td className="px-3 py-1">
                            <select
                              value={ctMapping[h] ?? ""}
                              onChange={e => setCtMapping(prev => ({ ...prev, [h]: e.target.value }))}
                              className="w-full text-xs rounded border border-border bg-background px-2 py-0.5"
                            >
                              <option value="">— skip —</option>
                              {CT_TARGET_FIELDS.map(f => <option key={f} value={f}>{f}</option>)}
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {ctError && <p className="text-xs text-destructive">{ctError}</p>}
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="outline" onClick={() => ctFileRef.current?.click()}>Choose different file</Button>
                  <Button size="sm" onClick={handleCtImport} disabled={ctLoading}>
                    {ctLoading ? <><Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />Importing…</> : `Import ${ctRows.length} contacts`}
                  </Button>
                </div>
              </>
            )}
            {mode === "contacts" && ctResult && (
              <>
                <div className="flex items-center gap-3">
                  <div className="flex-1 rounded-lg bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 px-4 py-3 text-center">
                    <p className="text-2xl font-bold text-green-700 dark:text-green-400">{ctResult.imported}</p>
                    <p className="text-xs text-green-600 dark:text-green-500 mt-0.5">imported</p>
                  </div>
                  {ctResult.errors > 0 && (
                    <div className="flex-1 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 px-4 py-3 text-center">
                      <p className="text-2xl font-bold text-amber-700 dark:text-amber-400">{ctResult.errors}</p>
                      <p className="text-xs text-amber-600 dark:text-amber-500 mt-0.5">skipped</p>
                    </div>
                  )}
                </div>
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="outline" onClick={closeModal}>Close</Button>
                  <Button size="sm" variant="ghost" onClick={() => { setCtResult(null); ctFileRef.current?.click(); }}>Import another file</Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/* ─── Display Name CSV Import ────────────────────────────────── */

function DisplayNameImportButton({ onImported }: { onImported: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<{ sfdcId: string | null; accountName: string | null; displayName: string }[]>([]);
  const [allRows, setAllRows] = useState<Record<string, string>[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{ updated: number; notFound: number; skipped: number; notFoundNames: string[] } | null>(null);
  const [error, setError] = useState("");

  function parseCSV(text: string): Record<string, string>[] {
    const lines = text.split("\n").map(l => l.trim()).filter(Boolean);
    if (lines.length < 2) return [];
    const headers = lines[0].split(",").map(h => h.trim().replace(/^"|"$/g, ""));
    return lines.slice(1).map(line => {
      const vals = line.split(",").map(v => v.trim().replace(/^"|"$/g, ""));
      const row: Record<string, string> = {};
      headers.forEach((h, i) => { row[h] = vals[i] ?? ""; });
      return row;
    });
  }

  function normRow(r: Record<string, string>) {
    return {
      sfdcId: (r.sfdc_id ?? r.sfdcId ?? r.salesforce_id ?? "").trim() || null,
      accountName: (r.account_name ?? r.accountName ?? r.name ?? "").trim() || null,
      displayName: (r.display_name ?? r.displayName ?? r.clean_name ?? "").trim(),
    };
  }

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = evt => {
      const rows = parseCSV(evt.target?.result as string);
      setAllRows(rows);
      setPreview(rows.slice(0, 5).map(normRow));
      setResult(null);
      setError("");
      setOpen(true);
    };
    reader.readAsText(file);
    e.target.value = "";
  }

  async function handleApply() {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`${API_BASE}/sales/import/display-names`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows: allRows }),
      });
      const data = await res.json() as { success?: boolean; summary?: typeof result; error?: string };
      if (!res.ok || !data.success) throw new Error(data.error ?? "Import failed");
      setResult(data.summary!);
      onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <input ref={fileRef} type="file" accept=".csv" className="hidden" onChange={handleFile} />
      <Button
        size="sm"
        variant="ghost"
        className="h-7 px-2 text-xs gap-1 text-muted-foreground"
        title="Upload a CSV to bulk-set display names"
        onClick={() => fileRef.current?.click()}
      >
        <Upload className="w-3.5 h-3.5" />
        Display names
      </Button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm" onClick={e => { if (e.target === e.currentTarget) setOpen(false); }}>
          <div className="bg-card rounded-2xl shadow-2xl w-full max-w-lg flex flex-col gap-4 p-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-foreground">Import display names</h2>
                <p className="text-xs text-muted-foreground mt-0.5">{allRows.length} rows · matched by SFDC ID then account name</p>
              </div>
              <button onClick={() => setOpen(false)} className="w-7 h-7 rounded-full hover:bg-muted flex items-center justify-center">
                <X className="w-4 h-4 text-muted-foreground" />
              </button>
            </div>

            {!result ? (
              <>
                <div className="text-xs text-muted-foreground bg-muted/40 rounded-lg px-3 py-2 border border-border/40">
                  <p className="font-medium text-foreground mb-1">Expected columns (any order):</p>
                  <p><code className="font-mono">sfdc_id</code> — Salesforce Account ID (primary match key)</p>
                  <p><code className="font-mono">account_name</code> — account name (fallback if no sfdc_id)</p>
                  <p><code className="font-mono">display_name</code> — clean name to use in the UI and outreach</p>
                  <p className="mt-1 text-muted-foreground/70">Leave display_name blank to clear a name back to the raw SF value.</p>
                </div>

                {preview.length > 0 && (
                  <div className="rounded-lg border border-border overflow-hidden">
                    <table className="w-full text-xs">
                      <thead className="bg-muted/50">
                        <tr>
                          <th className="text-left px-3 py-1.5 text-muted-foreground font-medium">Match</th>
                          <th className="text-left px-3 py-1.5 text-muted-foreground font-medium">Display name</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {preview.map((r, i) => (
                          <tr key={i}>
                            <td className="px-3 py-1.5 text-foreground font-mono truncate max-w-[180px]">
                              {r.sfdcId ?? r.accountName ?? <span className="text-destructive">missing</span>}
                            </td>
                            <td className="px-3 py-1.5 text-foreground truncate max-w-[180px]">
                              {r.displayName || <span className="text-muted-foreground italic">clear</span>}
                            </td>
                          </tr>
                        ))}
                        {allRows.length > 5 && (
                          <tr>
                            <td colSpan={2} className="px-3 py-1.5 text-muted-foreground text-center">
                              + {allRows.length - 5} more rows
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}

                {error && <p className="text-xs text-destructive">{error}</p>}

                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
                  <Button size="sm" onClick={handleApply} disabled={loading || allRows.length === 0}>
                    {loading ? <><Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />Applying…</> : `Apply to ${allRows.length} accounts`}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className="flex flex-col gap-2">
                  <div className="flex items-center gap-3">
                    <div className="flex-1 rounded-lg bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 px-4 py-3 text-center">
                      <p className="text-2xl font-bold text-green-700 dark:text-green-400">{result.updated}</p>
                      <p className="text-xs text-green-600 dark:text-green-500 mt-0.5">updated</p>
                    </div>
                    {result.notFound > 0 && (
                      <div className="flex-1 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 px-4 py-3 text-center">
                        <p className="text-2xl font-bold text-amber-700 dark:text-amber-400">{result.notFound}</p>
                        <p className="text-xs text-amber-600 dark:text-amber-500 mt-0.5">not found</p>
                      </div>
                    )}
                    {result.skipped > 0 && (
                      <div className="flex-1 rounded-lg bg-muted/50 border border-border px-4 py-3 text-center">
                        <p className="text-2xl font-bold text-muted-foreground">{result.skipped}</p>
                        <p className="text-xs text-muted-foreground mt-0.5">skipped</p>
                      </div>
                    )}
                  </div>
                  {result.notFoundNames.length > 0 && (
                    <div className="rounded-lg border border-border bg-muted/30 px-3 py-2 max-h-28 overflow-y-auto">
                      <p className="text-xs font-medium text-muted-foreground mb-1">Not matched:</p>
                      {result.notFoundNames.map((n, i) => (
                        <p key={i} className="text-xs text-muted-foreground font-mono truncate">{n}</p>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="outline" onClick={() => { setOpen(false); setResult(null); }}>Close</Button>
                  <Button size="sm" variant="ghost" onClick={() => { setResult(null); fileRef.current?.click(); }}>Import another file</Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/* ─── Contact Import (CSV) ───────────────────────────────────── */

function ContactImportWizard({ accountId, onImported }: { accountId: number; onImported: () => void }) {
  const [show, setShow] = useState(false);
  const [csvRows, setCsvRows] = useState<Record<string, string>[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<{ imported: number; errors: number } | null>(null);

  const targetFields = ["firstName", "lastName", "email", "title", "role", "phone"];

  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = evt.target?.result as string;
      const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
      if (lines.length < 2) return;
      const hdrs = lines[0].split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
      setHeaders(hdrs);
      // Auto-map by common names
      const autoMap: Record<string, string> = {};
      const nameMap: Record<string, string> = {
        "first_name": "firstName", "first name": "firstName", "firstname": "firstName",
        "last_name": "lastName", "last name": "lastName", "lastname": "lastName",
        "email": "email", "email_address": "email",
        "title": "title", "job_title": "title", "job title": "title",
        "role": "role", "buyer_role": "role",
        "phone": "phone", "phone_number": "phone",
      };
      hdrs.forEach((h) => {
        const key = h.toLowerCase().trim();
        if (nameMap[key]) autoMap[h] = nameMap[key];
      });
      setMapping(autoMap);

      const rows = lines.slice(1).map((line) => {
        const vals = line.split(",").map((v) => v.trim().replace(/^"|"$/g, ""));
        const row: Record<string, string> = {};
        hdrs.forEach((h, i) => { row[h] = vals[i] ?? ""; });
        return row;
      });
      setCsvRows(rows);
    };
    reader.readAsText(file);
  }

  async function handleImport() {
    setImporting(true);
    let imported = 0;
    let errors = 0;

    for (const row of csvRows) {
      const contact: Record<string, unknown> = { accountId };
      for (const [csvCol, field] of Object.entries(mapping)) {
        if (field && row[csvCol]) contact[field] = row[csvCol];
      }
      if (!contact.firstName || !contact.lastName) { errors++; continue; }

      try {
        const res = await fetch(`${API_BASE}/sales/contacts`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(contact),
        });
        if (res.ok) imported++;
        else errors++;
      } catch {
        errors++;
      }
    }

    setResult({ imported, errors });
    setImporting(false);
    if (imported > 0) onImported();
  }

  if (!show) {
    return (
      <Button variant="outline" size="sm" onClick={() => setShow(true)} className="gap-1.5">
        <Upload className="w-3.5 h-3.5" />
        Import CSV
      </Button>
    );
  }

  return (
    <Card className="p-5 rounded-2xl border border-primary/30 bg-primary/5">
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-foreground">Import Contacts from CSV</h3>
          <Button variant="ghost" size="sm" onClick={() => { setShow(false); setCsvRows([]); setResult(null); }}>Cancel</Button>
        </div>

        {result ? (
          <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-900/10">
            <p className="text-sm font-medium text-emerald-700 dark:text-emerald-400">
              Imported {result.imported} contacts{result.errors > 0 ? `, ${result.errors} skipped` : ""}
            </p>
            <Button variant="outline" size="sm" className="mt-2" onClick={() => { setShow(false); setCsvRows([]); setResult(null); }}>
              Done
            </Button>
          </div>
        ) : csvRows.length === 0 ? (
          <div>
            <input
              type="file"
              accept=".csv"
              onChange={handleFileUpload}
              className="text-sm text-muted-foreground file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-medium file:bg-primary/10 file:text-primary hover:file:bg-primary/20"
            />
            <p className="text-xs text-muted-foreground mt-2">CSV should have headers: first_name, last_name, email, title, role</p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-xs text-muted-foreground">{csvRows.length} rows found. Map CSV columns to contact fields:</p>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              {headers.map((h) => (
                <div key={h}>
                  <label className="text-[10px] uppercase tracking-wider font-bold text-muted-foreground block mb-1">
                    {h}
                  </label>
                  <select
                    value={mapping[h] ?? ""}
                    onChange={(e) => setMapping((m) => ({ ...m, [h]: e.target.value }))}
                    className="w-full rounded-lg border border-border bg-background px-3 py-1.5 text-sm"
                  >
                    <option value="">— skip —</option>
                    {targetFields.map((f) => (
                      <option key={f} value={f}>{f}</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
            <div className="flex items-center gap-3">
              <Button onClick={handleImport} disabled={importing || !mapping.firstName || !mapping.lastName}>
                {importing ? (
                  <><Loader2 className="w-4 h-4 animate-spin mr-2" /> Importing…</>
                ) : (
                  `Import ${csvRows.length} Contacts`
                )}
              </Button>
              {(!mapping.firstName || !mapping.lastName) && (
                <p className="text-xs text-red-500">Map at least firstName and lastName</p>
              )}
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

/* ─── Account Detail View ────────────────────────────────────── */

interface AccountTeamMember {
  name: string;
  title?: string;
  email?: string;
  phone?: string;
  photoUrl?: string;
  role?: string;
  salesforceUserId?: string;
  source: "salesforce" | "manual";
}

/**
 * Who from our side covers this account.
 *
 * Populated from Salesforce's AccountTeamMember (joined to User) and/or typed
 * here. A re-sync refreshes only the Salesforce-sourced rows, so anyone added
 * by hand survives it — which is why `source` is shown.
 *
 * Photos aren't rendered: Salesforce's SmallPhotoUrl needs a Salesforce session
 * to load, so it would be a broken image here and on any published page.
 */
/** One labelled value in the account Details card. */
function DetailItem({ label, value, empty = "Not set", title }: {
  label: string;
  value: ReactNode;
  empty?: string;
  title?: string;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium text-foreground truncate" title={title}>
        {value || <span className="font-normal text-muted-foreground/70">{empty}</span>}
      </dd>
    </div>
  );
}

function AccountTeamCard({ accountId, team, onSaved }: {
  accountId: number;
  team: { members?: AccountTeamMember[]; syncedAt?: string } | null | undefined;
  onSaved: (next: { members?: AccountTeamMember[]; syncedAt?: string }) => void;
}) {
  const members = team?.members ?? [];
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<AccountTeamMember[]>(members);
  const [busy, setBusy] = useState<"save" | "sync" | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const startEdit = () => { setDraft(members.length ? members : [{ name: "", source: "manual" }]); setEditing(true); setNote(null); };

  const save = async () => {
    setBusy("save"); setNote(null);
    try {
      const res = await fetch(`${API_BASE}/sales/accounts/${accountId}/team`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ members: draft.filter(m => m.name.trim()) }),
      });
      if (!res.ok) { setNote("Couldn't save."); return; }
      onSaved(await res.json());
      setEditing(false);
    } finally { setBusy(null); }
  };

  const syncSalesforce = async () => {
    setBusy("sync"); setNote(null);
    try {
      const res = await fetch(`${API_BASE}/sales/accounts/team/sync-salesforce`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setNote(data.error ?? "Salesforce sync failed."); return; }
      if (data.unavailable) { setNote(data.unavailable); return; }
      setNote(`Synced ${data.members ?? 0} member(s) across ${data.accounts ?? 0} account(s). Reloading…`);
      // The sync is tenant-wide, so refetch this account to see its slice.
      const fresh = await fetch(`${API_BASE}/sales/accounts/${accountId}`).then(r => r.ok ? r.json() : null);
      if (fresh?.accountTeam) onSaved(fresh.accountTeam);
    } finally { setBusy(null); }
  };

  const patch = (i: number, p: Partial<AccountTeamMember>) =>
    setDraft(d => d.map((m, j) => j === i ? { ...m, ...p } : m));

  return (
    <Card className="p-5 rounded-2xl border border-border/60">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Account team</h3>
        <div className="flex gap-1.5">
          <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={busy !== null} onClick={() => void syncSalesforce()}>
            {busy === "sync" ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : <RefreshCw className="w-3 h-3 mr-1" />}
            Sync from Salesforce
          </Button>
          {!editing && (
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={startEdit}>Edit</Button>
          )}
        </div>
      </div>

      {!editing ? (
        members.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No one added yet. Sync from Salesforce or add people by hand; they appear on event agendas for this account.
          </p>
        ) : (
          <ul className="space-y-2">
            {members.map((m, i) => (
              <li key={i} className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-2.5 text-sm text-foreground">
                  {/* Headshot comes from this rep's Sales Reps library record.
                      A Salesforce photo URL is never used — it needs a
                      Salesforce session and would render broken. */}
                  {m.photoUrl ? (
                    <img src={m.photoUrl} alt="" className="h-7 w-7 rounded-full object-cover shrink-0" />
                  ) : (
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-muted-foreground">
                      {m.name.split(/\s+/).map(w => w[0]).slice(0, 2).join("").toUpperCase()}
                    </span>
                  )}
                  <span className="truncate">
                    {m.name}
                    {(m.title || m.role) && <span className="text-muted-foreground"> · {m.title || m.role}</span>}
                  </span>
                </span>
                <span className="text-xs text-muted-foreground shrink-0">
                  {m.email}
                  {m.source === "manual" && <span className="ml-2 italic">manual</span>}
                </span>
              </li>
            ))}
          </ul>
        )
      ) : (
        <div className="space-y-2">
          {draft.map((m, i) => (
            <div key={i} className="grid grid-cols-2 gap-2">
              <Input value={m.name} onChange={e => patch(i, { name: e.target.value })} placeholder="Full name" className="h-8 text-xs" />
              <Input value={m.title ?? ""} onChange={e => patch(i, { title: e.target.value })} placeholder="Job title" className="h-8 text-xs" />
              <Input value={m.email ?? ""} onChange={e => patch(i, { email: e.target.value })} placeholder="email@company.com" className="h-8 text-xs" />
              <div className="flex gap-1.5">
                <Input value={m.phone ?? ""} onChange={e => patch(i, { phone: e.target.value })} placeholder="Phone" className="h-8 text-xs" />
                <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" onClick={() => setDraft(d => d.filter((_, j) => j !== i))}>
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
          ))}
          <div className="flex gap-1.5 pt-1">
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setDraft(d => [...d, { name: "", source: "manual" }])}>
              <Plus className="w-3 h-3 mr-1" /> Add person
            </Button>
            <Button size="sm" className="h-7 text-xs" disabled={busy !== null} onClick={() => void save()}>Save</Button>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </div>
      )}

      {note && <p className="mt-2 text-[11px] text-muted-foreground">{note}</p>}
      {team?.syncedAt && !editing && (
        <p className="mt-2 text-[11px] text-muted-foreground">
          Last synced {new Date(team.syncedAt).toLocaleDateString()}
        </p>
      )}
    </Card>
  );
}

function AccountDetailView({ id }: { id: string }) {
  const [, navigate] = useLocation();
  const { user, domainContext } = useAuth();
  const { brand } = useBrandConfig();
  const isDandy = brand?.isDandy === true;
  const [account, setAccount] = useState<Account | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);

  // Microsites
  const [microsites, setMicrosites] = useState<Microsite[]>([]);
  const [micrositesLoading, setMicrositesLoading] = useState(false);
  const [showMicrositeModal, setShowMicrositeModal] = useState(false);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  // Hotlinks (per-contact personalized links for this account)
  const [hotlinks, setHotlinks] = useState<Hotlink[]>([]);
  const [copiedContactId, setCopiedContactId] = useState<number | null>(null);

  // "Copy email preview" (rich image+link clipboard) — keyed per button so
  // busy/copied indicators never bleed between rows. Shared with the Pages
  // table so every envelope behaves the same way.
  const outreach = useOutreachTemplates();
  const { busyKey: previewBusyKey, copiedKey: previewCopiedKey, copyPreview } = useEmailPreviewCopy(outreach);

  // Page-level "choose a link" modal, opened from the microsites tab. The
  // envelope there used to copy `firstToken` — the page's first hotlink — so
  // every visit from that email was attributed to whichever contact happened
  // to be first. The modal makes the destination an explicit choice.
  const [emailPreviewSite, setEmailPreviewSite] = useState<Microsite | null>(null);

  // Contact delete (CSV-only)
  const [selectedContactIds, setSelectedContactIds] = useState<Set<number>>(new Set());
  const [contactDeleting, setContactDeleting] = useState(false);

  function toggleContactSelect(contactId: number, e: React.MouseEvent) {
    e.stopPropagation();
    setSelectedContactIds(prev => {
      const next = new Set(prev);
      if (next.has(contactId)) next.delete(contactId); else next.add(contactId);
      return next;
    });
  }

  async function deleteSelectedContacts() {
    if (selectedContactIds.size === 0) return;
    setContactDeleting(true);
    try {
      await fetch(`${API_BASE}/sales/contacts/bulk`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: Array.from(selectedContactIds) }),
      });
      setSelectedContactIds(new Set());
      // Refresh contacts
      const res = await fetch(`${API_BASE}/sales/accounts/${id}/contacts`);
      if (res.ok) setContacts(await res.json());
    } catch (err) {
      console.error("Failed to delete contacts:", err);
    } finally {
      setContactDeleting(false);
    }
  }

  // AI email draft
  const [draftEmailContact, setDraftEmailContact] = useState<Contact | null>(null);

  // Display name inline editing
  const [editingDisplayName, setEditingDisplayName] = useState(false);
  const [displayNameInput, setDisplayNameInput] = useState("");

  async function saveDisplayName() {
    if (!account) return;
    const value = displayNameInput.trim();
    setEditingDisplayName(false);
    if (value === (account.displayName ?? "")) return;
    const res = await fetch(`${API_BASE}/sales/accounts/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: value }),
    });
    if (res.ok) {
      const updated = await res.json() as Account;
      setAccount(updated);
    }
  }

  /**
   * Segment is what the conference agenda builder matches sessions on — for a
   * one-industry customer it's the ONLY axis that differentiates accounts
   * (general contractors vs owners vs subcontractors). It arrives from CSV
   * import / CRM sync, but plenty of accounts have none, so it has to be
   * settable here. Empty clears it back to null.
   */
  /** The tenant's audience segments from Brand Settings — the source of truth
   *  for what a segment can be, so this is a picked list rather than free text
   *  and the agenda builder matches on the same vocabulary. */
  const [brandSegments, setBrandSegments] = useState<string[]>([]);
  useEffect(() => {
    fetch(`${API_BASE}/lp/brand`)
      .then((r) => (r.ok ? r.json() : {}))
      .then((brand: Record<string, unknown>) => {
        const config = (brand.config ?? brand) as Record<string, unknown>;
        const segs = Array.isArray(config.segments) ? config.segments : [];
        setBrandSegments(
          segs.map((x) => (x as { name?: string })?.name).filter((n): n is string => Boolean(n?.trim())),
        );
      })
      .catch(() => {});
  }, []);
  async function saveSegment(raw: string) {
    if (!account) return;
    const value = raw.trim();
    if (value === (account.segment ?? "")) return;
    const res = await fetch(`${API_BASE}/sales/accounts/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ segment: value || null }),
    });
    if (res.ok) {
      const updated = await res.json() as Account;
      setAccount(updated);
    } else {
      toast({ title: "Couldn't save the segment", variant: "destructive" });
    }
  }

  // Edit details + merge. The full account list is only needed once one of
  // them opens (owner suggestions, accounts to merge with), so it loads then.
  const [showEdit, setShowEdit] = useState(false);
  const [showMerge, setShowMerge] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const [allAccounts, setAllAccounts] = useState<Account[] | null>(null);
  useEffect(() => {
    if ((!showEdit && !showMerge) || allAccounts !== null) return;
    fetch(`${API_BASE}/sales/accounts`)
      .then(r => r.ok ? r.json() : [])
      .then((rows: Account[]) => setAllAccounts(Array.isArray(rows) ? rows : []))
      .catch(() => setAllAccounts([]));
  }, [showEdit, showMerge, allAccounts]);
  useEffect(() => {
    if (!showMore) return;
    const close = (e: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setShowMore(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [showMore]);
  const ownerOptions = useMemo(
    () => Array.from(new Set((allAccounts ?? []).map(a => a.owner).filter((o): o is string => Boolean(o)))).sort(),
    [allAccounts],
  );

  // Last signal time for Overview stat
  const [lastSignalTime, setLastSignalTime] = useState<string | null>(null);
  useEffect(() => {
    fetch(`${API_BASE}/sales/signals?accountId=${id}&limit=1`)
      .then(r => r.ok ? r.json() : { data: [] })
      .then((res: any) => Array.isArray(res) ? res : res.data ?? [])
      .then((sigs: { createdAt: string }[]) => {
        if (sigs.length > 0) setLastSignalTime(sigs[0].createdAt);
      })
      .catch(() => {});
  }, [id]);

  // Detail tabs — honour ?tab= query param on mount
  type DetailTab = "overview" | "contacts" | "microsites" | "activity";
  const [detailTab, setDetailTab] = useState<DetailTab>(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    return (["overview", "contacts", "microsites", "activity"].includes(t ?? "") ? t : "overview") as DetailTab;
  });

  // Contacts section ref for scrolling
  const contactsSectionRef = useRef<HTMLDivElement>(null);

  // New contact form
  const [showContactForm, setShowContactForm] = useState(false);
  const [contactFirst, setContactFirst] = useState("");
  const [contactLast, setContactLast] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactTitle, setContactTitle] = useState("");
  const [contactRole, setContactRole] = useState("");
  const [savingContact, setSavingContact] = useState(false);

  const fetchData = useCallback(() => {
    Promise.all([
      fetch(`${API_BASE}/sales/accounts/${id}`).then((r) => (r.ok ? r.json() : null)),
      fetch(`${API_BASE}/sales/accounts/${id}/contacts`).then((r) => (r.ok ? r.json() : [])),
    ])
      .then(([acct, ctcts]) => {
        setAccount(acct);
        setContacts(ctcts ?? []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [id]);

  const fetchMicrosites = useCallback(() => {
    setMicrositesLoading(true);
    fetch(`${API_BASE}/sales/accounts/${id}/microsites`)
      .then((r) => (r.ok ? r.json() : []))
      .then(setMicrosites)
      .catch(() => setMicrosites([]))
      .finally(() => setMicrositesLoading(false));
  }, [id]);

  const fetchHotlinks = useCallback(() => {
    fetch(`${API_BASE}/sales/hotlinks?accountId=${id}`)
      .then((r) => (r.ok ? r.json() : []))
      .then(setHotlinks)
      .catch(() => setHotlinks([]));
  }, [id]);

  useEffect(() => { fetchData(); }, [fetchData]);
  useEffect(() => { fetchMicrosites(); fetchHotlinks(); }, [fetchMicrosites, fetchHotlinks]);

  async function handleCreateContact(e: React.FormEvent) {
    e.preventDefault();
    if (!contactFirst.trim() || !contactLast.trim()) return;
    setSavingContact(true);
    try {
      const res = await fetch(`${API_BASE}/sales/contacts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountId: Number(id),
          firstName: contactFirst.trim(),
          lastName: contactLast.trim(),
          email: contactEmail.trim() || null,
          title: contactTitle.trim() || null,
          role: contactRole.trim() || null,
        }),
      });
      if (res.ok) {
        setContactFirst(""); setContactLast(""); setContactEmail("");
        setContactTitle(""); setContactRole("");
        setShowContactForm(false);
        fetchData();
      }
    } finally {
      setSavingContact(false);
    }
  }


  function getHotlinkBase() {
    const partnerDomain = domainContext?.micrositeDomain;
    if (partnerDomain) return `https://${partnerDomain}`;
    return window.location.origin;
  }

  function handleCopyToken(token: string) {
    navigator.clipboard.writeText(`${getHotlinkBase()}/p/${token}`).then(() => {
      setCopiedToken(token);
      setTimeout(() => setCopiedToken(null), 2000);
    });
  }

  // "Copy email preview" — puts a linked screenshot of the page on the
  // clipboard (rich HTML) so a paste into Gmail/Outlook shows the page
  // preview clicking through to the personalized link. First use on a page
  // with no OG image captures one server-side, which can take ~10s.
  function handleCopyEmailPreview(
    key: string,
    pageId: number,
    token: string,
    title?: string | null,
    compose?: { target: ComposeTarget; to?: string | null; firstName?: string | null },
  ) {
    void copyPreview({
      key,
      pageId,
      pageUrl: `${getHotlinkBase()}/p/${token}`,
      title,
      ...(compose ? { compose } : {}),
    });
  }

  function handleCopyContactLink(contactId: number, token: string) {
    navigator.clipboard.writeText(`${getHotlinkBase()}/p/${token}`).then(() => {
      setCopiedContactId(contactId);
      setTimeout(() => setCopiedContactId(null), 2000);
    });
  }

  if (loading) {
    return (
      <SalesLayout>
        <div className="flex flex-col gap-4">
          <Skeleton className="h-8 w-48 rounded-lg" />
          <Skeleton className="h-[200px] rounded-2xl" />
          <Skeleton className="h-[300px] rounded-2xl" />
        </div>
      </SalesLayout>
    );
  }

  if (!account) {
    return (
      <SalesLayout>
        <div className="flex flex-col items-center justify-center py-20 gap-4">
          <p className="text-lg font-semibold text-foreground">Account not found</p>
          <Button variant="outline" onClick={() => window.history.length > 1 ? window.history.back() : navigate("/sales/accounts")}>
            <ArrowLeft className="w-4 h-4 mr-2" />
            Back to Accounts
          </Button>
        </div>
      </SalesLayout>
    );
  }

  const DETAIL_TABS: { id: DetailTab; label: string; count?: number }[] = [
    { id: "overview", label: "Overview" },
    { id: "contacts", label: "Contacts", count: contacts.length },
    { id: "microsites", label: "Pages", count: microsites.length },
    { id: "activity", label: "Activity" },
  ];

  return (
    <SalesLayout>
      <div className="flex flex-col gap-6 pb-12">

        {/* Back + Header */}
        <div className="flex items-start gap-3">
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 rounded-lg mt-1"
            onClick={() => window.history.length > 1 ? window.history.back() : navigate("/sales/accounts")}
          >
            <ArrowLeft className="w-4 h-4" />
          </Button>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-3 flex-wrap">
              {editingDisplayName ? (
                <input
                  autoFocus
                  className="text-2xl font-display font-bold bg-transparent border-b-2 border-primary outline-none text-foreground min-w-0 w-72"
                  value={displayNameInput}
                  onChange={e => setDisplayNameInput(e.target.value)}
                  onBlur={saveDisplayName}
                  onKeyDown={e => { if (e.key === "Enter") saveDisplayName(); if (e.key === "Escape") setEditingDisplayName(false); }}
                  placeholder={account.name}
                />
              ) : (
                <h1
                  className="text-2xl font-display font-bold text-foreground truncate cursor-pointer group flex items-center gap-2"
                  onClick={() => { setDisplayNameInput(account.displayName ?? ""); setEditingDisplayName(true); }}
                  title="Click to set a clean display name"
                >
                  {account.displayName ?? account.name}
                  <Pencil className="w-4 h-4 text-muted-foreground/40 group-hover:text-muted-foreground transition-colors shrink-0" />
                </h1>
              )}
              {account.abmStage && (
                <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${abmStageStyle(account.abmStage)}`}>
                  {account.abmStage}
                </span>
              )}
            </div>
            <p className="text-sm text-muted-foreground mt-0.5 truncate">
              {[
                account.displayName && account.displayName !== account.name ? account.name : null,
                account.domain,
                account.owner ? `Owner: ${account.owner}` : "No owner",
              ].filter(Boolean).join(" · ")}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <div className="relative" ref={moreRef}>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                aria-label="More actions"
                aria-haspopup="menu"
                aria-expanded={showMore}
                onClick={() => setShowMore(v => !v)}
              >
                <MoreHorizontal className="w-4 h-4" />
              </Button>
              {showMore && (
                <div role="menu" className="absolute right-0 top-full z-20 mt-1 w-64 rounded-xl border border-border bg-popover p-1 shadow-lg">
                  <button
                    role="menuitem"
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-foreground hover:bg-muted"
                    onClick={() => { setShowMore(false); setShowEdit(true); }}
                  >
                    <Pencil className="w-3.5 h-3.5 text-muted-foreground" /> Edit details
                  </button>
                  <button
                    role="menuitem"
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-foreground hover:bg-muted"
                    onClick={() => { setShowMore(false); setShowMerge(true); }}
                  >
                    <Merge className="w-3.5 h-3.5 text-muted-foreground" /> Merge with another account
                  </button>
                </div>
              )}
            </div>
            <AccountHubButton accountId={account.id} />
            <Button
              onClick={() => { setDetailTab("microsites"); setShowMicrositeModal(true); }}
              className="gap-2 shrink-0"
              size="sm"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Generate Microsite
            </Button>
          </div>
        </div>

        {/* Tab Bar */}
        <div className="flex items-center gap-1 border-b border-border">
          {DETAIL_TABS.map(tab => (
            <button
              key={tab.id}
              onClick={() => setDetailTab(tab.id)}
              className={`flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium border-b-2 transition-all -mb-px ${
                detailTab === tab.id
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground hover:border-border"
              }`}
            >
              {tab.label}
              {tab.count !== undefined && tab.count > 0 && (
                <span className="ml-1 inline-flex items-center justify-center w-5 h-5 rounded-full bg-muted text-muted-foreground text-[10px] font-bold">
                  {tab.count}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* ── Overview Tab ── */}
        {detailTab === "overview" && (
          <div className="flex flex-col gap-4">
            {/* Details */}
            <Card className="p-5 rounded-2xl border border-border/60">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Details</h3>
                <Button size="sm" variant="outline" className="h-7 text-xs gap-1.5" onClick={() => setShowEdit(true)}>
                  <Pencil className="w-3 h-3" /> Edit details
                </Button>
              </div>
              <dl className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-6 gap-y-4">
                <DetailItem label="Owner" value={account.owner} />
                <DetailItem
                  label="Website"
                  value={account.domain && (
                    <a
                      href={/^https?:\/\//i.test(account.domain) ? account.domain : `https://${account.domain}`}
                      target="_blank"
                      rel="noreferrer"
                      className="hover:underline"
                    >
                      {account.domain}
                    </a>
                  )}
                />
                <DetailItem label="Status" value={<StatusBadge status={account.status} />} />
                {/* Segment stays a one-click picker: the agenda builder matches
                    sessions on it, and the list comes from Brand Settings so the
                    two can't drift apart. */}
                <div className="min-w-0">
                  <dt className="text-[11px] font-medium text-muted-foreground">Segment</dt>
                  <dd className="mt-0.5">
                    {brandSegments.length === 0 ? (
                      <span className="text-sm text-foreground">
                        {account.segment ?? (
                          <span className="text-xs text-muted-foreground">
                            Add segments in <a className="underline" href="/brand-settings">Brand Settings</a>
                          </span>
                        )}
                      </span>
                    ) : (
                      <Select
                        value={account.segment ?? "__none__"}
                        onValueChange={(v) => void saveSegment(v === "__none__" ? "" : v)}
                      >
                        <SelectTrigger className="h-6 text-sm font-medium border-0 bg-transparent px-0 shadow-none focus:ring-0 w-auto gap-1.5" aria-label="Segment">
                          <SelectValue placeholder="Set segment" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">No segment</SelectItem>
                          {[...new Set([...brandSegments, ...(account.segment ? [account.segment] : [])])].map((name) => (
                            <SelectItem key={name} value={name}>{name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </dd>
                </div>
                <DetailItem label="Salesforce" value={account.salesforceId ? "Linked" : null} empty="Not linked" title={account.salesforceId ?? undefined} />
                <DetailItem label="Last activity" value={lastSignalTime ? format(new Date(lastSignalTime), "MMM d, yyyy") : null} empty="None yet" />
                {account.abmTier && <DetailItem label="Tier" value={displayTier(account.abmTier, isDandy)} />}
                {account.abmStage && <DetailItem label="Stage" value={account.abmStage} />}
                {account.industry && <DetailItem label="Industry" value={account.industry} />}
                {account.numLocations != null && <DetailItem label="Locations" value={String(account.numLocations)} />}
                {(account.city || account.state) && (
                  <DetailItem label="Location" value={[account.city, account.state].filter(Boolean).join(", ")} />
                )}
                {account.privateEquityFirm && <DetailItem label="PE firm" value={account.privateEquityFirm} />}
                {account.dsoSize && <DetailItem label="Organization size" value={account.dsoSize} />}
                {account.practiceSegment && <DetailItem label="Practice segment" value={account.practiceSegment} />}
              </dl>
            </Card>

            <AccountTeamCard
              accountId={Number(id)}
              team={account.accountTeam}
              onSaved={(next) => setAccount(a => a ? { ...a, accountTeam: next } : a)}
            />

            {account.notes && (
              <Card className="p-5 rounded-2xl border border-border/60">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">Notes</h3>
                <p className="text-sm text-foreground whitespace-pre-wrap">{account.notes}</p>
              </Card>
            )}

            {/* AI Briefing */}
            <BriefingPanel accountId={Number(id)} />
          </div>
        )}

        {/* ── Contacts Tab ── */}
        {detailTab === "contacts" && (
          <div ref={contactsSectionRef} className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-foreground">
                {contacts.length} Contact{contacts.length !== 1 ? "s" : ""}
              </h2>
              <div className="flex items-center gap-2">
                <ContactImportWizard accountId={Number(id)} onImported={fetchData} />
                <Button variant="outline" size="sm" onClick={() => setShowContactForm(!showContactForm)} className="gap-1.5">
                  <Plus className="w-3.5 h-3.5" />
                  Add Contact
                </Button>
              </div>
            </div>

            {/* Bulk delete toolbar for contacts */}
            {selectedContactIds.size > 0 && (
              <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-destructive/8 border border-destructive/20 text-sm">
                <span className="text-foreground font-medium">
                  {selectedContactIds.size} contact{selectedContactIds.size !== 1 ? "s" : ""} selected
                </span>
                <div className="flex items-center gap-2">
                  <button onClick={() => setSelectedContactIds(new Set())} className="text-xs text-muted-foreground hover:text-foreground transition-colors">Clear</button>
                  <button
                    onClick={deleteSelectedContacts}
                    disabled={contactDeleting}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-destructive text-destructive-foreground text-xs font-medium hover:bg-destructive/90 transition-colors disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {contactDeleting ? "Deleting…" : `Delete ${selectedContactIds.size}`}
                  </button>
                </div>
              </div>
            )}

            {/* New Contact Form */}
            {showContactForm && (
              <Card className="p-5 rounded-2xl border border-primary/30 bg-primary/5">
                <form onSubmit={handleCreateContact} className="flex flex-col gap-4">
                  <h3 className="text-sm font-semibold text-foreground">Add Contact</h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <label className="text-xs font-medium text-muted-foreground mb-1 block">First Name *</label>
                      <Input value={contactFirst} onChange={(e) => setContactFirst(e.target.value)} placeholder="Jane" required />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-muted-foreground mb-1 block">Last Name *</label>
                      <Input value={contactLast} onChange={(e) => setContactLast(e.target.value)} placeholder="Smith" required />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-muted-foreground mb-1 block">Email</label>
                      <Input type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder="jane@company.com" />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-muted-foreground mb-1 block">Job Title</label>
                      <Input value={contactTitle} onChange={(e) => setContactTitle(e.target.value)} placeholder="VP of Operations" />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-muted-foreground mb-1 block">Buyer Role</label>
                      <Input value={contactRole} onChange={(e) => setContactRole(e.target.value)} placeholder="Decision Maker" />
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <Button type="submit" disabled={savingContact || !contactFirst.trim() || !contactLast.trim()}>
                      {savingContact ? "Adding…" : "Add Contact"}
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => setShowContactForm(false)}>
                      Cancel
                    </Button>
                  </div>
                </form>
              </Card>
            )}

            {contacts.length === 0 ? (
              <Card className="flex items-center gap-4 p-5 rounded-2xl border border-dashed border-border">
                <div className="w-10 h-10 rounded-xl bg-muted/50 flex items-center justify-center">
                  <Users className="w-5 h-5 text-muted-foreground" />
                </div>
                <div>
                  <p className="font-semibold text-foreground text-sm">No contacts yet</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Add contacts to start sending personalized outreach
                  </p>
                </div>
              </Card>
            ) : (
              <div className="flex flex-col gap-4">
                {(() => {
                  const latestByContact = new Map<number, Hotlink>();
                  for (const hl of hotlinks) {
                    if (!latestByContact.has(hl.contactId)) {
                      latestByContact.set(hl.contactId, hl);
                    }
                  }

                  const PERSONA_ORDER = ["Decision Maker", "Champion", "Influencer", "Other"];
                  const grouped = new Map<string, Contact[]>();
                  for (const c of contacts) {
                    const key = c.contactRole ?? c.role ?? "Other";
                    const bucket = grouped.get(key) ?? [];
                    bucket.push(c);
                    grouped.set(key, bucket);
                  }
                  const sortedGroups = Array.from(grouped.entries()).sort(([a], [b]) => {
                    const ai = PERSONA_ORDER.indexOf(a);
                    const bi = PERSONA_ORDER.indexOf(b);
                    if (ai !== -1 && bi !== -1) return ai - bi;
                    if (ai !== -1) return -1;
                    if (bi !== -1) return 1;
                    return a.localeCompare(b);
                  });

                  const personaBadgeStyle: Record<string, string> = {
                    "Decision Maker": "bg-primary/15 text-primary",
                    "Champion": "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400",
                    "Influencer": "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
                  };

                  return sortedGroups.map(([role, groupContacts]) => (
                    <div key={role} className="flex flex-col gap-1.5">
                      <div className="flex items-center gap-2 px-1">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${personaBadgeStyle[role] ?? "bg-muted text-muted-foreground"}`}>
                          {role}
                        </span>
                        <span className="text-xs text-muted-foreground">{groupContacts.length} contact{groupContacts.length !== 1 ? "s" : ""}</span>
                      </div>
                      {groupContacts.map((contact) => {
                        const contactHotlink = latestByContact.get(contact.id);
                        const token = contactHotlink?.token;
                        const isContactSelected = selectedContactIds.has(contact.id);
                        const isContactCsvOnly = !contact.salesforceId;
                        return (
                          <div
                          key={contact.id}
                          onClick={() => navigate(`/sales/contacts/${contact.id}`)}
                          className={`flex items-center gap-3 px-5 py-3 bg-card border rounded-xl hover:border-primary/25 hover:bg-muted/20 transition-all cursor-pointer ${isContactSelected ? "border-destructive/40 bg-destructive/3" : "border-border/60"}`}
                        >
                            {/* Checkbox for CSV-only contacts */}
                            {isContactCsvOnly ? (
                              <button
                                onClick={(e) => toggleContactSelect(contact.id, e)}
                                className="flex-shrink-0 w-4 h-4 rounded border-2 flex items-center justify-center transition-colors"
                                style={{ borderColor: isContactSelected ? "rgb(var(--destructive))" : undefined }}
                                title={isContactSelected ? "Deselect" : "Select for deletion"}
                              >
                                {isContactSelected && <Check className="w-2.5 h-2.5 text-destructive" />}
                              </button>
                            ) : (
                              <div className="w-4 flex-shrink-0" />
                            )}
                            <div className="flex-shrink-0 w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center text-xs font-bold text-primary uppercase">
                              {contact.firstName[0]}{contact.lastName[0]}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <p className="text-sm font-medium text-foreground">{contact.firstName} {contact.lastName}</p>
                                {contact.titleLevel && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground font-medium">{contact.titleLevel}</span>
                                )}
                                {contact.tier && contact.tier !== "0.0" && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 font-bold uppercase">{contact.tier}</span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 text-xs text-muted-foreground flex-wrap mt-0.5">
                                {contact.title && <span>{contact.title}</span>}
                                {contact.email && <span className="flex items-center gap-0.5"><Mail className="w-3 h-3" />{contact.email}</span>}
                                {contact.linkedinUrl && (
                                  <a href={contact.linkedinUrl} target="_blank" rel="noopener noreferrer"
                                    className="flex items-center gap-0.5 hover:text-primary transition-colors"
                                    onClick={(e) => e.stopPropagation()}>
                                    <ExternalLink className="w-3 h-3" />LinkedIn
                                  </a>
                                )}
                              </div>
                            </div>
                            <button
                              onClick={(e) => { e.stopPropagation(); setDraftEmailContact(contact); }}
                              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-primary/20 hover:border-primary/50 hover:bg-primary/5 text-primary text-xs font-medium transition-all shrink-0"
                              title="Draft AI email"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">Draft Email</span>
                            </button>
                            {token && (
                              <button
                                onClick={(e) => { e.stopPropagation(); handleCopyContactLink(contact.id, token); }}
                                title="Copy personalized link"
                                className="flex-shrink-0 flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs text-muted-foreground hover:text-primary hover:bg-primary/8 transition-all"
                              >
                                {copiedContactId === contact.id ? (
                                  <><Check className="w-3.5 h-3.5 text-green-500" /><span className="text-green-500 font-medium">Copied</span></>
                                ) : (
                                  <><Link2 className="w-3.5 h-3.5" /><span className="hidden sm:inline">Link</span></>
                                )}
                              </button>
                            )}
                            {token && contactHotlink && (
                              <>
                                <button
                                  onClick={(e) => { e.stopPropagation(); handleCopyEmailPreview(`ct-${contact.id}`, contactHotlink.pageId, token, `${contact.firstName} — take a look`); }}
                                  title="Copy an image preview of the page that pastes into an email and clicks through to this contact's personalized link"
                                  disabled={previewBusyKey !== null}
                                  className="flex-shrink-0 flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs text-muted-foreground hover:text-primary hover:bg-primary/8 transition-all disabled:opacity-60"
                                >
                                  {previewBusyKey === `ct-${contact.id}` ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : previewCopiedKey === `ct-${contact.id}` ? (
                                    <><Check className="w-3.5 h-3.5 text-green-500" /><span className="text-green-500 font-medium">Copied</span></>
                                  ) : (
                                    <><Mail className="w-3.5 h-3.5" /><span className="hidden sm:inline">Email Preview</span></>
                                  )}
                                </button>
                                <span onClick={(e) => e.stopPropagation()} className="flex items-center shrink-0">
                                  <ComposeButtons
                                    disabled={previewBusyKey !== null}
                                    name={[contact.firstName, contact.lastName].filter(Boolean).join(" ").trim()}
                                    email={contact.email}
                                    onCompose={target => handleCopyEmailPreview(
                                      `ct-${contact.id}`, contactHotlink.pageId, token,
                                      `${contact.firstName} — take a look`,
                                      { target, to: contact.email, firstName: contact.firstName },
                                    )}
                                  />
                                </span>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ));
                })()}
              </div>
            )}
          </div>
        )}

        {/* ── Microsites Tab ── */}
        {detailTab === "microsites" && (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
                <Layout className="w-4 h-4 text-muted-foreground" />
                {micrositesLoading ? "Loading…" : `${microsites.length} Microsite${microsites.length !== 1 ? "s" : ""}`}
              </h2>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowMicrositeModal(true)}
                className="gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Generate Microsite
              </Button>
            </div>

            {micrositesLoading ? (
              <div className="flex flex-col gap-2">
                <Skeleton className="h-16 rounded-xl" />
                <Skeleton className="h-16 rounded-xl" />
              </div>
            ) : microsites.length === 0 ? (
              <Card className="flex flex-col items-center justify-center gap-3 p-8 rounded-2xl border border-dashed border-border text-center">
                <div className="w-12 h-12 rounded-xl bg-muted/50 flex items-center justify-center">
                  <Layout className="w-6 h-6 text-muted-foreground" />
                </div>
                <div>
                  <p className="font-semibold text-foreground text-sm">No microsites yet</p>
                  <p className="text-xs text-muted-foreground mt-0.5 max-w-xs">
                    Generate a personalized microsite for this account. Hotlinks will be auto-created for all contacts with an email.
                  </p>
                </div>
                <Button
                  size="sm"
                  className="gap-2 mt-1"
                  onClick={() => setShowMicrositeModal(true)}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Generate Microsite
                </Button>
              </Card>
            ) : (
              <div className="flex flex-col gap-2">
                {microsites.map((site) => (
                  <div
                    key={site.pageId}
                    className="flex items-center gap-4 px-5 py-4 bg-card border border-border/60 rounded-xl hover:border-primary/25 transition-all"
                  >
                    <div className="flex-shrink-0 w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center">
                      <Layout className="w-4 h-4 text-primary" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap mb-0.5">
                        <span className="text-sm font-medium text-foreground truncate">{site.title}</span>
                        <PageStatusBadge status={site.status} />
                      </div>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <span>{site.hotlinkCount} personalized link{site.hotlinkCount !== 1 ? "s" : ""}</span>
                        <span>·</span>
                        <span>Updated {format(new Date(site.updatedAt), "MMM d")}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {site.firstToken && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="gap-1.5 h-8 px-2.5 text-xs"
                          onClick={() => handleCopyToken(site.firstToken!)}
                        >
                          {copiedToken === site.firstToken ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-500" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              Copy Link
                            </>
                          )}
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        className="gap-1.5 h-8 px-2.5 text-xs"
                        title="Copy an image preview of this page that pastes into an email — choose the plain page link or a contact's personalized link"
                        onClick={() => setEmailPreviewSite(site)}
                      >
                        <Mail className="w-3.5 h-3.5" />
                        Email Preview
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="gap-1.5 h-8 px-2.5 text-xs"
                        onClick={() => navigate(`/builder/${site.pageId}`)}
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Open Builder
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── Activity Tab ── */}
        {detailTab === "activity" && (
          <div className="flex flex-col gap-3">
            <h2 className="text-sm font-semibold text-foreground">Recent Activity</h2>
            <ActivityTimeline accountId={Number(id)} contacts={contacts} />
          </div>
        )}

      </div>

      <GenerateMicrositeModal
        open={showMicrositeModal}
        onClose={() => setShowMicrositeModal(false)}
        accountName={account.displayName ?? account.name}
        accountId={id}
        onCreated={() => { fetchMicrosites(); fetchHotlinks(); }}
      />

      {draftEmailContact && (
        <DraftEmailModal
          contact={draftEmailContact}
          accountId={Number(id)}
          accountName={account.displayName ?? account.name}
          onClose={() => setDraftEmailContact(null)}
        />
      )}

      <EmailPreviewModal
        page={emailPreviewSite && {
          pageId: emailPreviewSite.pageId,
          pageTitle: emailPreviewSite.title,
          plainUrl: getLpPageUrl(emailPreviewSite.slug, domainContext?.micrositeDomain, user?.tenantHost),
          // Names/addresses come from this account's contacts — the hotlink
          // rows themselves carry only ids.
          hotlinks: hotlinks
            .filter(hl => hl.pageId === emailPreviewSite.pageId)
            .map(hl => {
              const c = contacts.find(ct => ct.id === hl.contactId);
              return {
                hotlinkId: hl.id,
                token: hl.token,
                contactId: hl.contactId,
                contactName: c ? [c.firstName, c.lastName].filter(Boolean).join(" ").trim() : "",
                contactEmail: c?.email ?? null,
              };
            }),
        }}
        hotlinkBase={getHotlinkBase()}
        onClose={() => setEmailPreviewSite(null)}
        onHotlinkCreated={(pageId, hl) => {
          setHotlinks(prev => [...prev, { id: hl.hotlinkId, contactId: hl.contactId, pageId, token: hl.token, isActive: true }]);
        }}
      />
      <AccountEditDialog
        account={account}
        open={showEdit}
        onOpenChange={setShowEdit}
        onSaved={(next) => { setAccount(next); toast({ title: "Account updated" }); }}
        segments={brandSegments}
        owners={ownerOptions}
        isDandy={isDandy}
      />

      <AccountMergeDialog
        open={showMerge}
        onOpenChange={setShowMerge}
        accounts={[{ ...account, contactCount: contacts.length }]}
        pickFrom={allAccounts ?? []}
        onMerged={(r) => {
          toast({ title: `Merged into ${r.account.displayName ?? r.account.name}` });
          setAllAccounts(null);
          if (r.account.id === account.id) {
            fetchData(); fetchMicrosites(); fetchHotlinks();
          } else {
            navigate(`/sales/accounts/${r.account.id}`, { replace: true });
          }
        }}
      />
    </SalesLayout>
  );
}

/* ─── Exported Route Handler ─────────────────────────────────── */

export default function SalesAccounts() {
  const [matchDetail, params] = useRoute("/sales/accounts/:id");

  if (matchDetail && params?.id) {
    return <AccountDetailView id={params.id} />;
  }

  return <AccountListView />;
}
