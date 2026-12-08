import { useState, useEffect, useMemo, useRef } from "react";
import { useLocation, useSearch } from "wouter";
import { AppLayout } from "@/components/layout/app-layout";
import { Button } from "@/components/ui/button";
import { Plus, BookOpen } from "lucide-react";
import { type PageBlock } from "@/lib/block-types";
import PersonalizedLinksPanel from "@/components/PersonalizedLinksPanel";
import { ContentBriefModal } from "@/components/ContentBriefModal";
import { usePagination } from "@/hooks/use-pagination";
import { fetchBrandConfig, type AudienceSegment } from "@/lib/brand-config";
import { audienceBucket, templateContainsLeadershipContent } from "@/lib/audience-gating";
import { setBriefContext } from "@/lib/brief-context";
import { syncFactFlags } from "@/lib/fact-flags-api";
import type { GenerationRequestBody, GenerationResult } from "@/lib/generationStream";
import { useAuth } from "@/context/AuthContext";

import {
  API_BASE,
  type ApiTemplate,
  type ColumnVisibility,
  COLUMN_VISIBILITY_STORAGE_KEY,
  DEFAULT_COLUMN_VISIBILITY,
  type FilterStatus,
  type Page,
  type PerfScore,
  type PrivacyFilter,
  type SortBy,
} from "./pages-gallery/types";
import { ColumnsMenu } from "./pages-gallery/columns-menu";
import {
  clonePage,
  createPage,
  deletePage,
  fetchPages,
  setPagesPrivate,
  useCommentSummary,
  useRunningTests,
} from "./pages-gallery/api";
import { inferAudienceType, getTemplateBlocks, slugify } from "./pages-gallery/utils";
import { getTemplateById, parseGlobalTemplateId } from "@/lib/templates";
import { ShareModalWrapper } from "./pages-gallery/share-modal-wrapper";
import { CreateTestFromPageModal } from "./pages-gallery/create-test-from-page-modal";
import { FiltersBar } from "./pages-gallery/filters-bar";
import { pageKind } from "./pages-gallery/page-kind";
import { BulkActionBar } from "./pages-gallery/bulk-action-bar";
import {
  GalleryLoadingState,
  NoFilteredPagesEmptyState,
  NoPagesEmptyState,
} from "./pages-gallery/empty-state";
import { ResultsList } from "./pages-gallery/results-list";
import { CreatePageModal } from "./pages-gallery/create-page-modal";

export default function PagesGallery() {
  const [pages, setPages] = useState<Page[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  // `?new=` controls which entry point the gallery should open on mount:
  //   - "brief"            → open ContentBriefModal directly
  //   - "ai" | "template"  → open CreatePageModal pre-selected to that tab
  //   - "1"                → legacy alias for "template" (kept for old links)
  // Anything else means "don't auto-open".
  const initialNewParam = useMemo(() => {
    const v = new URLSearchParams(window.location.search).get("new");
    if (v === "ai" || v === "brief" || v === "template") return v;
    if (v === "1") return "template" as const;
    return null;
  }, []);
  const [createModalMode, setCreateModalMode] = useState<"template" | "ai" | null>(
    initialNewParam === "ai" || initialNewParam === "template" ? initialNewParam : null,
  );
  // Marketing homepage handoff: when the user types a prompt on lpstudio.ai
  // and clicks "Generate page", we land here with `?new=ai&prompt=...`. Read
  // the prompt up-front and pass it to CreatePageModal as `initialAiPrompt`
  // so the AI textarea opens pre-filled. The param is stripped from the URL
  // at the same time `new` is stripped below so refreshes don't re-trigger.
  const [createModalInitialPrompt, setCreateModalInitialPrompt] = useState<string>(() => {
    return new URLSearchParams(window.location.search).get("prompt") ?? "";
  });
  // Marketing Template Library "Customize with AI" handoff: land here with
  // `?new=ai&aiTemplate=<id>` and preselect that template as the AI tab's
  // starting point. Read up-front (mirrors initialPrompt) and stripped from the
  // URL alongside `new`/`prompt` so refreshes don't re-trigger.
  const [createModalInitialAiTemplateId, setCreateModalInitialAiTemplateId] = useState<number | null>(() => {
    const raw = new URLSearchParams(window.location.search).get("aiTemplate");
    const num = raw ? Number(raw) : NaN;
    return Number.isInteger(num) && num > 0 ? num : null;
  });
  const showCreateModal = createModalMode !== null;
  const setShowCreateModal = (v: boolean) => setCreateModalMode(v ? "ai" : null);
  const [sharePageId, setSharePageId] = useState<{ id: number; title: string } | null>(null);
  const [abTestPage, setAbTestPage] = useState<{ id: number; title: string; slug: string } | null>(null);
  // Task #1345 — "Rewrite copy with AI": the existing page chosen as the layout
  // source for an AI copy rewrite. When set, the create modal opens in AI mode
  // locked to this page (no template dropdown) and threads `sourcePageId`.
  const [rewriteSource, setRewriteSource] = useState<{ id: number; title: string } | null>(null);
  const [personalizedLinksPage, setPersonalizedLinksPage] = useState<{ id: number; title: string; slug: string } | null>(null);
  const [briefModalOpen, setBriefModalOpen] = useState(initialNewParam === "brief");
  const [cloningPageId, setCloningPageId] = useState<number | null>(null);
  const [segments, setSegments] = useState<AudienceSegment[]>([]);
  const segmentNameById = useMemo(() => {
    const m: Record<string, string> = {};
    for (const s of segments) m[s.id] = s.name;
    return m;
  }, [segments]);
  const [selectedSegmentId, setSelectedSegmentId] = useState<string>("");
  const [segmentFilterId, setSegmentFilterIdState] = useState<string>(
    () => new URLSearchParams(window.location.search).get("segment") ?? ""
  );
  const setSegmentFilterId = (id: string) => {
    setSegmentFilterIdState(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("segment", id);
    else url.searchParams.delete("segment");
    window.history.replaceState({}, "", url.toString());
  };
  const [, navigate] = useLocation();
  const search = useSearch();

  // React to `?new=` changes after mount so clicking a NewLauncher entry
  // while already on /pages still opens the matching modal/tab. Without
  // this, only the initial mount value (read once via useMemo) would take
  // effect and subsequent in-app navigations would be no-ops.
  useEffect(() => {
    const params = new URLSearchParams(search);
    const v = params.get("new");
    const p = params.get("prompt");
    if (v === "brief") {
      setBriefModalOpen(true);
      setCreateModalMode(null);
    } else if (v === "ai" || v === "template") {
      setCreateModalMode(v);
      setBriefModalOpen(false);
    } else if (v === "1") {
      setCreateModalMode("template");
      setBriefModalOpen(false);
    }
    // Capture the freshly-read prompt (mirrors the initial state) for the AI
    // tab so a navigation-without-mount (in-app push to /pages?new=ai&prompt=…)
    // still seeds the textarea.
    if (v === "ai" && p) {
      setCreateModalInitialPrompt(p);
    }
    // Same for the "Customize with AI" starting-point seed (?aiTemplate=<id>).
    const at = params.get("aiTemplate");
    if (v === "ai" && at) {
      const num = Number(at);
      setCreateModalInitialAiTemplateId(Number.isInteger(num) && num > 0 ? num : null);
    }
    // Strip the `?new=` (and `?prompt=` / `?aiTemplate=`) params after consuming
    // them so that closing the modal and reopening it doesn't immediately
    // re-trigger this effect, and a refresh doesn't re-open / re-prefill.
    if (v !== null || p !== null || at !== null) {
      const url = new URL(window.location.href);
      url.searchParams.delete("new");
      url.searchParams.delete("prompt");
      url.searchParams.delete("aiTemplate");
      window.history.replaceState({}, "", url.toString());
    }
  }, [search]);

  // Marketing homepage handoff: each featured template's "Use this template"
  // button sends the visitor to app.lpstudio.ai/?template={id} (which the root
  // route bridges to /pages?template={id}, surviving login/signup since the
  // query string is preserved across the OAuth/handoff redirects). On arrival
  // we clone that built-in LP_TEMPLATES template into the tenant and open the
  // new page in the builder. Runs exactly once and strips the param so a
  // refresh doesn't re-clone; an unknown/invalid id silently falls back to the
  // normal gallery. We wait for the existing pages to load so the new page's
  // slug can be de-duplicated client-side.
  const templateHandoffRan = useRef(false);
  useEffect(() => {
    if (templateHandoffRan.current || isLoading) return;
    const templateId = new URLSearchParams(window.location.search).get("template");
    if (!templateId) return;
    templateHandoffRan.current = true;
    // Strip `?template=` immediately (leaving any utm_* params intact) so a
    // refresh or a failed clone never re-triggers the handoff.
    const url = new URL(window.location.href);
    url.searchParams.delete("template");
    window.history.replaceState({}, "", url.toString());

    // A featured card can point at a built-in flagship template (string slug)
    // or a DB-backed global template (`global:<id>`). Global templates aren't
    // bundled client-side, so we clone them server-side (the clone endpoint
    // allows cross-tenant global templates); flagship templates clone from the
    // bundled block config.
    const globalDbId = parseGlobalTemplateId(templateId);
    const tpl = globalDbId === null ? getTemplateById(templateId) : null;
    if (globalDbId === null && !tpl) return; // unknown id → just show the gallery, no error state

    void (async () => {
      try {
        if (globalDbId !== null) {
          const page = await clonePage(globalDbId);
          navigate(`/builder/${page.id}`);
          return;
        }
        const existingSlugs = new Set(pages.map((p) => p.slug));
        let slug = slugify(tpl!.name) || "page";
        if (existingSlugs.has(slug)) {
          let i = 2;
          while (existingSlugs.has(`${slug}-${i}`)) i++;
          slug = `${slug}-${i}`;
        }
        const page = await createPage({
          title: tpl!.name,
          slug,
          blocks: getTemplateBlocks(tpl!.id),
          status: "draft",
          segmentId: null,
          audienceType: null,
          fromTemplateId: null,
        });
        navigate(`/builder/${page.id}`);
      } catch (err) {
        // Stay on the gallery — no error screen, no broken state.
        console.error("Template handoff failed:", err);
      }
    })();
  }, [isLoading, pages, navigate]);

  // "Rewrite copy with AI" from inside the page editor: the builder's PAGE
  // ACTIONS menu sends the user back here with `?rewrite=<pageId>`. Once the
  // pages have loaded we find that page and open the same rewrite modal the
  // row's ⋯ menu uses, then strip the param so a refresh/back doesn't re-open.
  const rewriteHandoffRan = useRef(false);
  useEffect(() => {
    if (rewriteHandoffRan.current || isLoading) return;
    const id = parseInt(new URLSearchParams(window.location.search).get("rewrite") ?? "", 10);
    if (!Number.isFinite(id)) return;
    rewriteHandoffRan.current = true;
    const url = new URL(window.location.href);
    url.searchParams.delete("rewrite");
    window.history.replaceState({}, "", url.toString());
    const page = pages.find(p => p.id === id);
    if (page) handleRewriteCopy(page);
  }, [isLoading, pages]);

  const [filterStatus, setFilterStatus] = useState<FilterStatus>("All");
  const [sortBy, setSortBy] = useState<SortBy>("recent");
  const [searchQuery, setSearchQuery] = useState("");
  // Column visibility for the desktop table — all optional columns default to
  // hidden and admins can toggle them via the "Columns" menu. We persist the
  // choice in localStorage so it survives reloads.
  const [columnVisibility, setColumnVisibility] = useState<ColumnVisibility>(() => {
    try {
      const raw = typeof window !== "undefined" ? window.localStorage.getItem(COLUMN_VISIBILITY_STORAGE_KEY) : null;
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<ColumnVisibility>;
        return { ...DEFAULT_COLUMN_VISIBILITY, ...parsed };
      }
    } catch {}
    return DEFAULT_COLUMN_VISIBILITY;
  });
  useEffect(() => {
    try { window.localStorage.setItem(COLUMN_VISIBILITY_STORAGE_KEY, JSON.stringify(columnVisibility)); } catch {}
  }, [columnVisibility]);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  // Private pages (admins only): the private / not private filter, and which
  // bulk privacy change is in flight.
  const [privacyFilter, setPrivacyFilter] = useState<PrivacyFilter>("all");
  const [privacyBusy, setPrivacyBusy] = useState<"private" | "visible" | null>(null);

  // Industry-filtered templates from the API (global + tenant-owned). Drives
  // the "Templates" section of the create dialog so generic tenants see the
  // SaaS starter templates and dental tenants see the dental ones — never
  // the wrong industry's copy.
  const [apiTemplates, setApiTemplates] = useState<ApiTemplate[]>([]);
  // Superadmin homepage template-library ids — the default curated starting
  // points in the create-page modal (a tenant's stars override). Stored as
  // numeric lp_pages ids parsed from the public endpoint's `global:<id>` keys.
  const [homepageDefaultIds, setHomepageDefaultIds] = useState<Set<number> | null>(null);

  const { data: runningTests = [] } = useRunningTests();
  const { data: commentSummary = [] } = useCommentSummary();
  const commentCounts = Object.fromEntries(commentSummary.map(s => [s.pageId, s.unresolvedCount]));

  const [perfScores, setPerfScores] = useState<Record<number, PerfScore>>({});

  const selectedSegment = segments.find(s => s.id === selectedSegmentId) ?? null;
  const { domainContext, user } = useAuth();
  const micrositeDomain = domainContext?.micrositeDomain ?? null;
  const isAdmin = user?.isAdmin ?? false;
  // Mirrors the server's canSeePrivatePages (lib/pagePrivacy.ts): workspace
  // admins and platform superadmins. The server is what enforces it.
  const canManagePrivacy = isAdmin || user?.appUserRole === "superadmin";

  const load = () => {
    setIsLoading(true);
    fetchPages()
      .then(setPages)
      .catch(console.error)
      .finally(() => setIsLoading(false));
  };

  useEffect(() => { load(); }, []);

  // Load brand segments up-front so we can render the "Segment: <name>" badge
  // on every page card without waiting for the create dialog to be opened.
  useEffect(() => {
    fetchBrandConfig().then(b => setSegments(b.segments ?? [])).catch(() => {});
  }, []);

  useEffect(() => {
    if (showCreateModal && segments.length === 0) {
      fetchBrandConfig().then(b => setSegments(b.segments ?? [])).catch(() => {});
    }
  }, [showCreateModal]);

  // Refetch industry-filtered templates each time the dialog opens so newly
  // saved tenant templates / superadmin global-template edits show up
  // immediately. `cache: "no-store"` mirrors the layout-defaults fix.
  useEffect(() => {
    if (!showCreateModal && !briefModalOpen) return;
    fetch(`${API_BASE}/lp/templates/enriched`, { cache: "no-store", credentials: "include" })
      .then(r => (r.ok ? r.json() : []))
      .then((rows: ApiTemplate[]) => setApiTemplates(Array.isArray(rows) ? rows : []))
      .catch(() => setApiTemplates([]));
  }, [showCreateModal, briefModalOpen]);

  // Load the superadmin homepage template library when the create modal opens so
  // its templates drive the default starting points. Empty/failed fetch → the
  // modal falls back to all visible templates (never an empty picker).
  useEffect(() => {
    if (!showCreateModal) return;
    fetch(`${API_BASE}/lp/featured-templates`, { cache: "no-store", credentials: "include" })
      .then(r => (r.ok ? r.json() : { templates: [] }))
      .then((data: { templates?: { id?: string }[] }) => {
        const ids = new Set<number>();
        for (const t of data.templates ?? []) {
          const raw = typeof t.id === "string" ? t.id : "";
          const num = Number(raw.startsWith("global:") ? raw.slice(7) : raw);
          if (Number.isInteger(num) && num > 0) ids.add(num);
        }
        setHomepageDefaultIds(ids);
      })
      .catch(() => setHomepageDefaultIds(new Set()));
  }, [showCreateModal]);

  // The brief modal can be opened directly from the toolbar (skipping the
  // create modal), so also load segments here for audience-aware template
  // filtering inside the brief flow.
  useEffect(() => {
    if (briefModalOpen && segments.length === 0) {
      fetchBrandConfig().then(b => setSegments(b.segments ?? [])).catch(() => {});
    }
  }, [briefModalOpen]);

  // Fetch performance scores once pages load
  useEffect(() => {
    if (pages.length === 0) return;
    const ids = pages.map(p => p.id).join(",");
    fetch(`${API_BASE}/lp/pages/performance/batch?ids=${ids}`)
      .then(r => r.json())
      .then((data: { pageId: number; metrics: { totalVisits: number }; scores: { cvr: number; scroll: number; engagement: number } }[]) => {
        const map: typeof perfScores = {};
        for (const d of data) {
          // Compute composite: behavioral scores only (SEO is shown separately)
          const composite = Math.round(d.scores.cvr * 0.45 + d.scores.scroll * 0.275 + d.scores.engagement * 0.275);
          map[d.pageId] = { ...d.scores, composite, visits: d.metrics.totalVisits };
        }
        setPerfScores(map);
      })
      .catch(() => {});
  }, [pages]);

  const selectedAudienceType = selectedSegment ? inferAudienceType(selectedSegment.name) : null;
  const selectedAudienceBucket = audienceBucket(selectedAudienceType);
  const visibleApiTemplates = useMemo(() => {
    // The leadership-content gate exists to stop Dandy's GLOBAL leadership
    // decks from leaking onto practice-targeted pages. It must NOT hide the
    // tenant's OWN saved templates — those were authored deliberately and the
    // user expects them in the create dialog regardless of the audience.
    const filtered = selectedAudienceBucket !== "practice"
      ? apiTemplates
      : apiTemplates.filter(t => !t.isGlobal || !templateContainsLeadershipContent(t.blockTypes));
    // Tenant-owned templates always appear first, ordered to mirror the
    // Template Library's default sort ("Newest" = createdAt descending), so
    // the user's own saved templates lead the dropdown in a familiar order.
    return [...filtered].sort((a, b) => {
      if (a.isGlobal !== b.isGlobal) return a.isGlobal ? 1 : -1;
      return new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime();
    });
  }, [apiTemplates, selectedAudienceBucket]);

  const handleCreateFromModal = async ({
    title,
    slug,
    blocks,
    fromTemplateId,
  }: {
    title: string;
    slug: string;
    blocks: PageBlock[];
    fromTemplateId: number | null;
  }) => {
    const page = await createPage({
      title,
      slug,
      blocks,
      status: "draft",
      segmentId: selectedSegment?.id ?? null,
      audienceType: selectedSegment ? inferAudienceType(selectedSegment.name) : null,
      fromTemplateId,
    });
    setShowCreateModal(false);
    if (selectedSegment) {
      setBriefContext({
        company: title,
        objective: "",
        valueProps: selectedSegment.valueProps ?? [],
        toneGuidance: selectedSegment.messagingAngle ?? "",
        suggestedHeadline: "",
        segmentContext: {
          id: selectedSegment.id,
          name: selectedSegment.name,
          description: selectedSegment.description,
          messagingAngle: selectedSegment.messagingAngle,
          uniqueContext: selectedSegment.uniqueContext,
          valueProps: selectedSegment.valueProps,
          personas: selectedSegment.personas.map(p => ({ role: p.role, painPoints: p.painPoints })),
          challenges: selectedSegment.challenges.map(c => ({ title: c.title, desc: c.desc })),
        },
      });
    }
    navigate(`/builder/${page.id}`);
  };

  // ── AI generation: request body + save flow (shared by the streaming live
  //    view AND the non-streaming path — extracted June 2026, not duplicated) ──

  /** Build the exact POST /lp/generate-page body for a prompt + selections.
   *  Identical for the streaming (?stream=1) and non-streaming requests. */
  const buildGenerationBody = (
    prompt: string,
    activeSeg: AudienceSegment | null,
    templateId?: number | null,
    referenceUrls?: string[],
    replaceImagery?: boolean,
    screenshotDataUrl?: string,
    sourcePageId?: number | null,
  ): GenerationRequestBody => {
    const segmentContext = activeSeg ? {
      id: activeSeg.id,
      name: activeSeg.name,
      description: activeSeg.description,
      messagingAngle: activeSeg.messagingAngle,
      uniqueContext: activeSeg.uniqueContext,
      valueProps: activeSeg.valueProps,
      personas: activeSeg.personas?.map((p: { role: string; painPoints: string[] }) => ({ role: p.role, painPoints: p.painPoints })),
      challenges: activeSeg.challenges?.map((c: { title: string; desc: string }) => ({ title: c.title, desc: c.desc })),
      ...(activeSeg.micrositeBlockList?.length ? { micrositeBlockList: activeSeg.micrositeBlockList } : {}),
    } : undefined;

    const cleanedRefUrls = (referenceUrls ?? []).map(u => u.trim()).filter(Boolean);

    return {
      prompt: prompt.trim(),
      ...(segmentContext ? { segmentContext } : {}),
      ...(templateId ? { templateId } : {}),
      // Task #1345 — "Rewrite copy with AI": source is an existing page, used
      // only when no explicit template is chosen.
      ...(!templateId && sourcePageId ? { sourcePageId } : {}),
      // replaceImagery is honoured for both template and page-rewrite sources.
      ...((templateId || sourcePageId) && replaceImagery ? { replaceImagery: true } : {}),
      ...(cleanedRefUrls.length > 0 ? { referenceUrls: cleanedRefUrls } : {}),
      ...(screenshotDataUrl ? { screenshotDataUrl } : {}),
    };
  };

  /** Persist a generation result: POST /lp/pages with trusted fact forms,
   *  kick the fact-flags sync, stash critique annotations for the builder's
   *  one-time banner, and record brief context. Returns the new page id —
   *  navigation stays with the caller (the streaming receipt card needs the
   *  id before navigating). */
  const saveGeneratedPage = async (
    generated: GenerationResult,
    activeSeg: AudienceSegment | null,
    prompt: string,
  ): Promise<number> => {
    // Generation-annotation stash (builder UX #6): the advisory image-fit /
    // critique flags land on the page row so the builder's pre-publish check
    // can surface them — previously they died with the receipt card.
    const imageFitFlags = Array.isArray(generated.imageFitFlags) ? generated.imageFitFlags : [];
    const critiqueAnnotations = Array.isArray(generated.critiqueAnnotations) ? generated.critiqueAnnotations : [];
    // Auto style-from-URL: carry the generation's extracted visual tokens
    // into the page row (the server re-filters through its whitelist).
    const styleOverrides =
      generated.styleOverrides && typeof generated.styleOverrides === "object" && Object.keys(generated.styleOverrides).length > 0
        ? generated.styleOverrides
        : undefined;
    const page = await createPage({
      title: generated.title,
      slug: generated.slug,
      blocks: generated.blocks,
      status: "draft",
      segmentId: activeSeg?.id ?? null,
      audienceType: activeSeg ? inferAudienceType(activeSeg.name) : null,
      // Strict Facts — persist trusted (url-sourced) quote forms so the later
      // fact-flags sync never flags quotes that came from the reference URL.
      trustedFactForms: Array.isArray(generated.trustedFactForms) ? generated.trustedFactForms : undefined,
      generationAnnotations: imageFitFlags.length > 0 || critiqueAnnotations.length > 0
        ? { imageFitFlags, critiqueAnnotations }
        : undefined,
      styleOverrides,
    });
    // Task #1138 — detect + persist per-page fact flags so the builder can
    // surface the review banner + publish gate. Best-effort: a failed sync
    // must not block page creation. Task #1295 — the builder no longer depends
    // on this fire-and-forget call winning the race: it re-runs the idempotent
    // sync on load as the source of truth. This stays as a harmless head start.
    void syncFactFlags(page.id).catch(() => {});
    if (activeSeg) {
      setBriefContext({
        company: generated.title,
        objective: prompt.trim(),
        valueProps: activeSeg.valueProps ?? [],
        toneGuidance: activeSeg.messagingAngle ?? "",
        suggestedHeadline: "",
        segmentContext: {
          id: activeSeg.id,
          name: activeSeg.name,
          description: activeSeg.description,
          messagingAngle: activeSeg.messagingAngle,
          uniqueContext: activeSeg.uniqueContext,
          valueProps: activeSeg.valueProps,
          personas: activeSeg.personas.map(p => ({ role: p.role, painPoints: p.painPoints })),
          challenges: activeSeg.challenges.map(c => ({ title: c.title, desc: c.desc })),
        },
      });
    }
    return page.id as number;
  };

  /** Task #1346 — "Update this page" branch of "Rewrite copy with AI": overwrite
   *  the source page's blocks (layout preserved, copy rewritten by the server's
   *  sourcePageId path) instead of creating a new page. Resolves with the source
   *  page id so the caller can open its builder. */
  const updateRewrittenPage = async (
    sourcePageId: number,
    generated: GenerationResult,
  ): Promise<number> => {
    const res = await fetch(`${API_BASE}/lp/pages/${sourcePageId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ blocks: generated.blocks }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: "Failed to update page" }));
      throw new Error((err as { error?: string }).error ?? "Failed to update page");
    }
    // Mirror the new-page save: best-effort fact-flags sync (builder re-runs the
    // idempotent sync on load as the source of truth).
    void syncFactFlags(sourcePageId).catch(() => {});
    return sourcePageId;
  };

  /** NON-STREAMING generation flow — unchanged behavior, now composed from
   *  the extracted body/save helpers. Used by the brief modal and as the
   *  streaming live view's fallback ("Use standard mode" / silent fallback). */
  const generatePageFromPrompt = async (prompt: string, seg?: AudienceSegment | null, templateId?: number | null, referenceUrls?: string[], replaceImagery?: boolean, screenshotDataUrl?: string, sourcePageId?: number | null, updateInPlace?: boolean) => {
    const activeSeg = seg !== undefined ? seg : selectedSegment;

    // AI generation legitimately takes 30–70s, but without an explicit timeout
    // a stalled request (hung upstream LLM call, dropped connection) leaves the
    // modal spinner running forever. Abort after 3min and surface a retryable
    // message instead of an indefinite spinner.
    let genRes: Response;
    try {
      genRes = await fetch(`${API_BASE}/lp/generate-page`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildGenerationBody(prompt, activeSeg, templateId, referenceUrls, replaceImagery, screenshotDataUrl, sourcePageId)),
        signal: AbortSignal.timeout(180_000),
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "TimeoutError") {
        throw new Error("Generation took too long and timed out. Please try again.");
      }
      throw err;
    }
    if (!genRes.ok) {
      const err = await genRes.json().catch(() => ({ error: "Generation failed" }));
      throw new Error((err as { error?: string }).error ?? "Generation failed");
    }
    const generated = await genRes.json() as GenerationResult;
    // Task #1346 — "Update this page" overwrites the source page in place;
    // otherwise (default / no source) save the rewrite as a new page.
    const pageId = updateInPlace && sourcePageId != null
      ? await updateRewrittenPage(sourcePageId, generated)
      : await saveGeneratedPage(generated, activeSeg, prompt);
    navigate(`/builder/${pageId}`);
  };

  const handleAiGenerateFromModal = async (prompt: string, templateId: number | null, referenceUrls: string[], replaceImagery: boolean, screenshotDataUrl?: string, sourcePageId?: number | null, updateInPlace?: boolean) => {
    await generatePageFromPrompt(prompt, selectedSegment, templateId, referenceUrls, replaceImagery, screenshotDataUrl, sourcePageId, updateInPlace);
    setShowCreateModal(false);
  };

  const handleGeneratePageFromBrief = async (prompt: string, seg?: AudienceSegment, templateId?: number | null) => {
    await generatePageFromPrompt(prompt, seg ?? selectedSegment, templateId ?? null);
  };

  const briefTemplateOptions = useMemo(
    () => visibleApiTemplates.map(t => ({
      id: t.id,
      label: t.templateLabel || t.title,
      isGlobal: t.isGlobal,
    })),
    [visibleApiTemplates],
  );

  const handleDelete = async (page: Page) => {
    if (!confirm(`Delete "${page.title}"? This cannot be undone.`)) return;
    await deletePage(page.id);
    setPages(prev => prev.filter(p => p.id !== page.id));
    setSelectedIds(prev => { const next = new Set(prev); next.delete(page.id); return next; });
  };

  const toggleSelect = (id: number) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const handleBulkDelete = async () => {
    const count = selectedIds.size;
    if (!confirm(`Delete ${count} page${count > 1 ? "s" : ""}? This cannot be undone.`)) return;
    setBulkDeleting(true);
    try {
      await Promise.all([...selectedIds].map(id => deletePage(id)));
      setPages(prev => prev.filter(p => !selectedIds.has(p.id)));
      setSelectedIds(new Set());
    } finally {
      setBulkDeleting(false);
    }
  };

  // Mark pages private / visible (admins only; the server enforces it). One
  // request for any number of pages; the list updates from what the server
  // says it actually changed.
  const applyPrivacy = async (ids: number[], isPrivate: boolean) => {
    if (ids.length === 0) return;
    setPrivacyBusy(isPrivate ? "private" : "visible");
    try {
      const updated = new Set(await setPagesPrivate(ids, isPrivate));
      setPages(prev => prev.map(p => (updated.has(p.id) ? { ...p, isPrivate } : p)));
      if (updated.size < ids.length) {
        const missed = ids.length - updated.size;
        alert(`${missed} page${missed > 1 ? "s" : ""} couldn't be changed (shared templates can't be made private).`);
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't update those pages. Please try again.");
    } finally {
      setPrivacyBusy(null);
    }
  };

  const handleBulkPrivacy = async (isPrivate: boolean) => {
    await applyPrivacy([...selectedIds], isPrivate);
    setSelectedIds(new Set());
  };

  const handleTemplateSaved = (updated: Page) => {
    setPages(prev => prev.map(p => p.id === updated.id ? { ...p, ...updated } : p));
  };

  // Task #1345 — "Rewrite copy with AI" on an existing page: open the create
  // modal in AI mode locked to this page as the layout source, with a default
  // editable prompt so it's effectively one click.
  const handleRewriteCopy = (page: Page) => {
    setRewriteSource({ id: page.id, title: page.title });
    setSelectedSegmentId(page.segmentId ?? "");
    setCreateModalInitialPrompt(`Rewrite the copy for "${page.title}" to be sharper and more compelling, keeping the same layout.`);
    setCreateModalMode("ai");
  };

  const handleClone = async (page: Page) => {
    setCloningPageId(page.id);
    try {
      const res = await fetch(`${API_BASE}/lp/pages/${page.id}/clone`, { method: "POST" });
      if (!res.ok) throw new Error("Failed to clone page");
      const cloned = await res.json() as Page;
      setPages(prev => [cloned, ...prev]);
    } catch (err) {
      console.error("Clone error:", err);
      alert("Failed to duplicate the page. Please try again.");
    } finally {
      setCloningPageId(null);
    }
  };

  // Filter pages, then sort. Templates always sort BELOW real pages so the
  // Dandy-employee-authored work surfaces first; within each group we honour
  // the user's chosen sort (recent updated, or by author name A→Z). Switching
  // the explicit "Templates" filter shows only templates and skips the
  // template-last grouping (since there's only one group).
  const filteredPages = pages
    .filter(page => {
      if (filterStatus === "Draft" && page.status !== "draft") return false;
      if (filterStatus === "Published" && page.status !== "published") return false;
      if (filterStatus === "Running" && !runningTests.some(t => t.slug === page.slug)) return false;
      if (filterStatus === "Templates" && !page.isTemplate) return false;
      // Partner Workspaces and practice microsites live on their own tabs so they don't bury marketing's pages.
      // Templates (any kind) stay on Templates, and a search still finds everything.
      const kind = pageKind(page.blocks);
      if (filterStatus === "Hubs" && kind !== "hub") return false;
      if (filterStatus === "Microsites" && kind !== "microsite") return false;
      if (kind !== "page" && filterStatus !== "Hubs" && filterStatus !== "Microsites" && filterStatus !== "Templates" && !searchQuery.trim()) return false;
      if (segmentFilterId && page.segmentId !== segmentFilterId) return false;
      if (canManagePrivacy && privacyFilter === "private" && !page.isPrivate) return false;
      if (canManagePrivacy && privacyFilter === "visible" && page.isPrivate) return false;
      if (filterStatus === "Mine") {
        const me = (user?.name ?? "").trim().toLowerCase();
        if (!me) return false;
        const created = (page.createdByName ?? "").trim().toLowerCase();
        const updated = (page.updatedByName ?? "").trim().toLowerCase();
        if (created !== me && updated !== me) return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const author = (page.createdByName ?? page.updatedByName ?? "").toLowerCase();
        return (
          page.title.toLowerCase().includes(q) ||
          page.slug.toLowerCase().includes(q) ||
          author.includes(q)
        );
      }
      return true;
    })
    .sort((a, b) => {
      // Templates last (except when explicitly viewing the Templates tab).
      if (filterStatus !== "Templates") {
        const aT = a.isTemplate ? 1 : 0;
        const bT = b.isTemplate ? 1 : 0;
        if (aT !== bT) return aT - bT;
      }
      if (sortBy === "author") {
        const aAuthor = (a.createdByName ?? a.updatedByName ?? "").toLowerCase();
        const bAuthor = (b.createdByName ?? b.updatedByName ?? "").toLowerCase();
        // Authored pages first, then unattributed; alphabetical within.
        if (!aAuthor && bAuthor) return 1;
        if (aAuthor && !bAuthor) return -1;
        const cmp = aAuthor.localeCompare(bAuthor);
        if (cmp !== 0) return cmp;
      }
      if (sortBy === "created") {
        // Most recently created first.
        const aCreated = new Date(a.createdAt).getTime();
        const bCreated = new Date(b.createdAt).getTime();
        if (aCreated !== bCreated) return bCreated - aCreated;
      }
      // Default + tiebreaker: most recently updated first (falls back to
      // createdAt for legacy rows that never got an updatedAt stamp).
      const aTime = new Date(a.updatedAt || a.createdAt).getTime();
      const bTime = new Date(b.updatedAt || b.createdAt).getTime();
      return bTime - aTime;
    });

  const pagesPag = usePagination(filteredPages, 12);

  return (
    <AppLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-2">
          <div>
            <h1 className="text-3xl md:text-4xl font-display font-bold text-foreground">Pages</h1>
            <p className="text-muted-foreground mt-1 text-sm">Build and publish landing pages with the drag-and-drop editor.</p>
          </div>
          <div className="flex items-center gap-2">
            {isAdmin && (
              <ColumnsMenu visibility={columnVisibility} setVisibility={setColumnVisibility} />
            )}
            <Button variant="outline" size="sm" className="gap-1.5 text-[13px] rounded-lg" onClick={() => setBriefModalOpen(true)}>
              <BookOpen className="w-3.5 h-3.5" />
              Brief
            </Button>
            <Button size="lg" variant="brand" className="rounded-xl font-semibold px-6 shadow-lg shadow-primary/20 hover:shadow-xl hover:shadow-primary/30 transition-all hover:-translate-y-0.5 shrink-0" onClick={() => setShowCreateModal(true)}>
              <Plus className="w-4 h-4 mr-2" />
              New Page
            </Button>
          </div>
        </div>

        {/* Filter bar */}
        {!isLoading && pages.length > 0 && (
          <FiltersBar
            filterStatus={filterStatus}
            setFilterStatus={setFilterStatus}
            sortBy={sortBy}
            setSortBy={setSortBy}
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            showMine={!!user?.name}
            segments={segments}
            segmentFilterId={segmentFilterId}
            setSegmentFilterId={setSegmentFilterId}
            privacyFilter={canManagePrivacy ? privacyFilter : undefined}
            setPrivacyFilter={canManagePrivacy ? setPrivacyFilter : undefined}
          />
        )}

        {isLoading ? (
          <GalleryLoadingState />
        ) : pages.length === 0 ? (
          <NoPagesEmptyState onCreate={() => setShowCreateModal(true)} />
        ) : filteredPages.length === 0 ? (
          <NoFilteredPagesEmptyState
            filterStatus={filterStatus}
            onReset={() => { setFilterStatus("All"); setPrivacyFilter("all"); }}
            segmentName={segmentFilterId ? segmentNameById[segmentFilterId] ?? null : null}
            onClearSegment={() => setSegmentFilterId("")}
          />
        ) : (
          <>
            {selectedIds.size > 0 && (
              <BulkActionBar
                count={selectedIds.size}
                onClear={() => setSelectedIds(new Set())}
                onDelete={handleBulkDelete}
                deleting={bulkDeleting}
                onSetPrivate={canManagePrivacy ? handleBulkPrivacy : undefined}
                privacyBusy={privacyBusy}
              />
            )}
            <ResultsList
              pagesPag={pagesPag}
              isAdmin={isAdmin}
              columnVisibility={columnVisibility}
              micrositeDomain={micrositeDomain}
              runningTests={runningTests}
              perfScores={perfScores}
              commentCounts={commentCounts}
              segmentNameById={segmentNameById}
              selectedIds={selectedIds}
              setSelectedIds={setSelectedIds}
              onToggleSelect={toggleSelect}
              cloningPageId={cloningPageId}
              onClone={handleClone}
              onRewriteCopy={handleRewriteCopy}
              onAbTest={(page) => setAbTestPage({ id: page.id, title: page.title, slug: page.slug })}
              onLinks={(page) => setPersonalizedLinksPage({ id: page.id, title: page.title, slug: page.slug })}
              onShare={(page) => setSharePageId({ id: page.id, title: page.title })}
              onDelete={handleDelete}
              onTemplateSaved={handleTemplateSaved}
              onSetPrivate={canManagePrivacy ? (page, isPrivate) => void applyPrivacy([page.id], isPrivate) : undefined}
            />
          </>
        )}
      </div>

      {sharePageId && (
        <ShareModalWrapper
          pageId={sharePageId.id}
          pageTitle={sharePageId.title}
          onClose={() => setSharePageId(null)}
        />
      )}

      {abTestPage && (
        <CreateTestFromPageModal
          page={abTestPage}
          onClose={() => setAbTestPage(null)}
        />
      )}

      {personalizedLinksPage && (
        <PersonalizedLinksPanel
          pageId={personalizedLinksPage.id}
          pageSlug={personalizedLinksPage.slug}
          pageTitle={personalizedLinksPage.title}
          onClose={() => setPersonalizedLinksPage(null)}
        />
      )}

      {/* Content Brief Modal */}
      <ContentBriefModal
        open={briefModalOpen}
        onClose={() => setBriefModalOpen(false)}
        onGeneratePage={handleGeneratePageFromBrief}
        templates={briefTemplateOptions}
      />

      <CreatePageModal
        open={showCreateModal}
        initialMode={createModalMode ?? undefined}
        initialAiPrompt={createModalInitialPrompt}
        initialAiTemplateId={createModalInitialAiTemplateId}
        rewriteSource={rewriteSource}
        onClose={() => { setShowCreateModal(false); setSelectedSegmentId(""); setCreateModalInitialPrompt(""); setCreateModalInitialAiTemplateId(null); setRewriteSource(null); }}
        segments={segments}
        selectedSegmentId={selectedSegmentId}
        setSelectedSegmentId={setSelectedSegmentId}
        selectedAudienceBucket={selectedAudienceBucket}
        visibleApiTemplates={visibleApiTemplates}
        tenantIndustry={user?.tenantIndustry}
        onCreate={handleCreateFromModal}
        onAiGenerate={handleAiGenerateFromModal}
        buildAiGenerateBody={(prompt, templateId, referenceUrls, replaceImagery, screenshotDataUrl, sourcePageId) =>
          buildGenerationBody(prompt, selectedSegment, templateId, referenceUrls, replaceImagery, screenshotDataUrl, sourcePageId)}
        saveGeneratedPage={(result, prompt) => saveGeneratedPage(result, selectedSegment, prompt)}
        onUpdateRewrittenPage={(sourcePageId, result) => updateRewrittenPage(sourcePageId, result)}
        onOpenGenerated={(pageId) => {
          setShowCreateModal(false);
          setSelectedSegmentId("");
          setRewriteSource(null);
          navigate(`/builder/${pageId}`);
        }}
        homepageDefaultIds={homepageDefaultIds}
        briefTemplates={briefTemplateOptions}
        onBriefGeneratePage={handleGeneratePageFromBrief}
      />
    </AppLayout>
  );
}
