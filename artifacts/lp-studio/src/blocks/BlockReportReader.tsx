import { useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { ReportReaderBlockProps } from "@/lib/block-types";
import type { BrandConfig } from "@/lib/brand-config";
import { EmailCaptureModal } from "@/components/EmailCaptureModal";
import { usePageContext } from "@/lib/page-context";
import { resolveCtaConfig } from "@/lib/cta/ctaConfig";
import { parseLpCtaMessage, resolveLpCtaAction } from "@/lib/custom-html-cta";
import { resolveHubPalette } from "@/lib/hub-theme";
import { HubAssetViewer } from "./hub/HubAssetViewer";
import { HubGateModal } from "./hub/HubGate";
import { readHubUnlock } from "./hub/hub-gate";
import { REPORT_TEXT_SIZES, ReportToolbar, type ReportFrameState } from "./report/ReportToolbar";
import { ReportNotesPanel } from "./report/ReportNotesPanel";
import {
  fetchServerNotes,
  loadLocalNotes,
  mergeNotes,
  notesAsText,
  pushServerNotes,
  readReaderIdentity,
  sanitizeNotes,
  saveLocalNotes,
  writeReaderIdentity,
  type ReaderIdentity,
  type ReportNote,
} from "@/lib/report-notes";
import { isTrackingSuppressed, type HubAsset } from "./hub/hub-assets";
import {
  buildPdfReportHtml,
  buildReportSrcDoc,
  isAllowedReportSrc,
  looksLikePdfSrc,
  parseReportPageHash,
  REPORT_HEIGHT_KEY,
  REPORT_BACK_COVER_DEFAULTS,
  REPORT_GATE_DEFAULTS,
  REPORT_MAX_HEIGHT,
  type ReportTocEntry,
} from "@/lib/report-reader";
import { parseReportEventMessage, reportAssetKey, trackReportEvent } from "@/lib/report-tracking";

interface Props {
  props: ReportReaderBlockProps;
  brand: BrandConfig;
  blockId?: string;
}

interface DocState {
  status: "idle" | "loading" | "error";
  html: string;
  error?: string;
  pageWidth?: number;
  pageHeight?: number;
  toc?: ReportTocEntry[];
}

/** Readers' text-size choice, shared by every report on this site. */
const TEXT_SIZE_KEY = "lp-report-text-size";
const SANDBOX = "allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation";

function msg<T>(data: unknown, key: string): T | null {
  if (!data || typeof data !== "object") return null;
  const v = (data as Record<string, unknown>)[key];
  return v === undefined ? null : (v as T);
}

/**
 * Report reader block: a paginated HTML report (see lib/report-reader) — or
 * any PDF, rendered with pdf.js — shown as a page-curling magazine or a
 * scrolling read, with contents, share-a-page links, full screen, a personal
 * cover letter, in-report video and assessments, an optional email gate after
 * a few preview pages, and page-level reading analytics (Analytics → Resources). The report renders in the same
 * origin-isolated sandbox as the custom-html block.
 */
export function BlockReportReader({ props, brand, blockId }: Props) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const src = (props.src || "").trim();
  const isPdf = props.source === "pdf" || (props.source !== "html" && looksLikePdfSrc(src));
  const [doc, setDoc] = useState<DocState>({ status: "idle", html: "" });
  const pdfRef = useRef<PDFDocumentProxy | null>(null);
  const suppressed = isTrackingSuppressed();

  // ── Load the report (HTML text, or a PDF opened with pdf.js) ──────────────
  useEffect(() => {
    if (!src) {
      setDoc({ status: "idle", html: "" });
      return;
    }
    if (!isAllowedReportSrc(src)) {
      setDoc({ status: "error", html: "", error: "Report URL must start with https:// or /" });
      return;
    }
    let cancelled = false;
    const ctrl = new AbortController();
    setDoc((d) => ({ ...d, status: "loading" }));
    (async () => {
      const res = await fetch(src, { signal: ctrl.signal, credentials: isPdf ? "same-origin" : "omit" });
      if (!res.ok) throw new Error(`Couldn't load the report (HTTP ${res.status})`);
      if (!isPdf) {
        const html = await res.text();
        if (!cancelled) setDoc({ status: "idle", html });
        return;
      }
      const data = await res.arrayBuffer();
      const { openPdf } = await import("@/lib/report-pdf");
      const opened = await openPdf(data);
      if (cancelled) {
        void opened.pdf.destroy();
        return;
      }
      pdfRef.current = opened.pdf;
      setDoc({ status: "idle", html: buildPdfReportHtml(opened.numPages), pageWidth: opened.pageWidth, pageHeight: opened.pageHeight, toc: opened.toc });
    })().catch((err: unknown) => {
      if (cancelled || ctrl.signal.aborted) return;
      setDoc({ status: "error", html: "", error: err instanceof Error ? err.message : "Couldn't load the report" });
    });
    return () => {
      cancelled = true;
      ctrl.abort();
      const pdf = pdfRef.current;
      pdfRef.current = null;
      if (pdf) void pdf.destroy();
    };
  }, [src, isPdf]);

  // ── Deep link: #report-p7 opens at page 7 ─────────────────────────────────
  const [startPage, setStartPage] = useState<number | null>(() => (typeof window === "undefined" ? null : parseReportPageHash(window.location.hash)));
  useEffect(() => {
    const onHash = () => {
      const p = parseReportPageHash(window.location.hash);
      if (p) setStartPage(p);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // ── Email gate: preview pages, then the Content Hub unlock ───────────────
  const gate = useMemo(() => ({ ...REPORT_GATE_DEFAULTS, ...(props.gate ?? {}) }), [props.gate]);
  const gateOn = !!props.gate?.enabled;
  // A ref, not state: unlocking tells the open frame directly, so the
  // document isn't rebuilt (and the reader keeps their place).
  const unlockedRef = useRef(false);
  const lockedNow = gateOn && !unlockedRef.current && !readHubUnlock();
  const [gateOpen, setGateOpen] = useState(false);
  const unlockRef = useRef<() => void>(() => {});

  const letter = props.coverLetter;
  const back = props.backCover;
  const backOn = back?.enabled !== false;
  const srcDoc = useMemo(
    () =>
      buildReportSrcDoc(doc.html, {
        title: props.title ?? "",
        pdfUrl: props.pdfUrl || (isPdf ? src : ""),
        view: props.view ?? "auto",
        allowViewToggle: props.allowViewToggle ?? true,
        pageWidth: doc.pageWidth,
        pageHeight: doc.pageHeight,
        toc: doc.toc,
        pdfMode: isPdf,
        startPage: startPage ?? undefined,
        externalToolbar: true,
        allowFullscreen: props.allowFullscreen !== false,
        showContents: props.showContents !== false,
        coverLetter: letter?.enabled
          ? {
              eyebrow: letter.eyebrow,
              greeting: letter.greeting,
              body: letter.body,
              signName: letter.signName,
              signTitle: letter.signTitle,
              signImage: letter.signImage,
              showUnresolved: suppressed,
            }
          : null,
        backCover: backOn
          ? {
              brand: back?.brand,
              eyebrow: back?.eyebrow || REPORT_BACK_COVER_DEFAULTS.eyebrow,
              headline: back?.headline || REPORT_BACK_COVER_DEFAULTS.headline,
              body: back?.body || REPORT_BACK_COVER_DEFAULTS.body,
              buttonLabel: back?.buttonLabel || REPORT_BACK_COVER_DEFAULTS.buttonLabel,
              ctaAction: back?.ctaAction || REPORT_BACK_COVER_DEFAULTS.ctaAction,
              ctaUrl: back?.ctaUrl,
              linkLabel: back?.linkLabel,
              linkUrl: back?.linkUrl,
              note: back?.note,
              showUnresolved: suppressed,
            }
          : null,
        gate: lockedNow
          ? { locked: true, previewPages: gate.previewPages ?? 4, eyebrow: gate.eyebrow, title: gate.title, body: gate.body, button: gate.buttonLabel }
          : null,
      }),
    [doc, props.title, props.pdfUrl, props.view, props.allowViewToggle, props.allowFullscreen, props.showContents, letter, back, backOn, isPdf, src, startPage, suppressed, gate, gateOn],
  );

  // ── Tracking context (latest values for the long-lived listeners) ─────────
  const ctx = usePageContext();
  const report = useMemo(
    () => ({ key: reportAssetKey({ trackingKey: props.trackingKey, title: props.title, src }), title: props.title || reportAssetKey({ title: props.title, src }) }),
    [props.trackingKey, props.title, src],
  );
  const [modal, setModal] = useState<{ mode: "chilipiper" | "form"; email: string; url?: string } | null>(null);
  const [video, setVideo] = useState<HubAsset | null>(null);
  const cta = useMemo(() => resolveCtaConfig({ tenantDefault: ctx.tenantDefaultCta, pageOverride: ctx.pageCta }), [ctx.tenantDefaultCta, ctx.pageCta]);
  const latest = useRef({ cta, brandCp: brand?.chilipiperUrl, track: { pageId: ctx.pageId, sessionId: ctx.sessionId, blockId }, report });
  latest.current = { cta, brandCp: brand?.chilipiperUrl, track: { pageId: ctx.pageId, sessionId: ctx.sessionId, blockId }, report };
  const palette = useMemo(() => resolveHubPalette({}, brand, "dark"), [brand]);
  const formPalette = useMemo(() => resolveHubPalette({}, brand, "light"), [brand]);

  // ── Page-side toolbar (sticky; drives the frame with __lpReportCmd) ──────
  const wrapRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [frameState, setFrameState] = useState<ReportFrameState | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [toast, setToast] = useState<{ msg: string; url?: string } | null>(null);
  const toastTimer = useRef<number>(0);

  // ── Highlights & notes (kept per reader email) ───────────────────────────
  // Keyed by the report file, so the gated reader and the open web version of
  // the same report share one set of notes.
  const notesKey = useMemo(() => (src.split(/[?#]/)[0] || "report").slice(0, 200), [src]);
  const notesOn = !isPdf;
  const [notes, setNotes] = useState<ReportNote[]>([]);
  const [identity, setIdentity] = useState<ReaderIdentity | null>(() => (typeof window === "undefined" ? null : readReaderIdentity()));
  const [sync, setSync] = useState<"local" | "synced" | "saving">("local");
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const pushTimer = useRef<number>(0);
  const sendNotesToFrame = (list: ReportNote[]) => iframeRef.current?.contentWindow?.postMessage({ __lpReportNotesLoad: { notes: list } }, "*");
  const persistNotes = (list: ReportNote[]) => {
    const id = identityRef.current;
    saveLocalNotes(notesKey, id?.email ?? null, list);
    if (!id?.leadId || ctx.pageId == null) return;
    const pageId = ctx.pageId;
    setSync("saving");
    window.clearTimeout(pushTimer.current);
    pushTimer.current = window.setTimeout(() => {
      void pushServerNotes(pageId, notesKey, id, notesRef.current).then((ok) => setSync(ok ? "synced" : "local"));
    }, 900);
  };
  const applyNotes = (list: ReportNote[], toFrame: boolean) => {
    setNotes(list);
    notesRef.current = list;
    persistNotes(list);
    if (toFrame) sendNotesToFrame(list);
  };
  // Load: this device's copy (anonymous + this email), then the account copy.
  useEffect(() => {
    if (!notesOn) return;
    let live = true;
    const email = identity?.email ?? null;
    let list = loadLocalNotes(notesKey, email);
    if (email) list = mergeNotes(list, loadLocalNotes(notesKey, null));
    setNotes(list);
    notesRef.current = list;
    sendNotesToFrame(list);
    if (identity?.leadId && ctx.pageId != null) {
      void fetchServerNotes(ctx.pageId, notesKey, identity).then((server) => {
        if (!live || !server) return;
        const merged = mergeNotes(notesRef.current, server);
        setSync("synced");
        applyNotes(merged, true);
      });
    }
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notesOn, notesKey, identity?.email, identity?.leadId, ctx.pageId]);
  const applyNotesRef = useRef((list: ReportNote[]) => applyNotes(list, false));
  applyNotesRef.current = (list: ReportNote[]) => applyNotes(mergeNotes(notesRef.current, list), false);
  const identify = (id: ReaderIdentity) => {
    writeReaderIdentity(id);
    const next = readReaderIdentity();
    if (next) {
      // Carry anything highlighted before we knew who this is.
      saveLocalNotes(notesKey, next.email, mergeNotes(loadLocalNotes(notesKey, next.email), notesRef.current));
      if (next.email !== identityRef.current?.email) saveLocalNotes(notesKey, null, []);
      setIdentity(next);
    }
  };
  const showToast = (t: { msg: string; url?: string }) => {
    setToast(t);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), t.url ? 9000 : 2600);
  };
  const cmd = (c: Record<string, unknown>) => iframeRef.current?.contentWindow?.postMessage({ __lpReportCmd: c }, "*");
  const pdfHref = props.pdfUrl || (isPdf ? src : "");
  const stateRef = useRef(frameState);
  stateRef.current = frameState;

  // ── Reader text size: remembered per browser, pushed to the frame whenever
  // it reports a different size (also after a reload rebuilds the frame).
  const [textLevel, setTextLevel] = useState(() => {
    try {
      if (typeof window === "undefined") return 0;
      const n = Number(window.localStorage.getItem(TEXT_SIZE_KEY));
      return Number.isInteger(n) && n > 0 && n < REPORT_TEXT_SIZES.length ? n : 0;
    } catch {
      return 0;
    }
  });
  const saveTextLevel = (n: number) => {
    const lvl = Math.max(0, Math.min(REPORT_TEXT_SIZES.length - 1, n));
    setTextLevel(lvl);
    try {
      window.localStorage.setItem(TEXT_SIZE_KEY, String(lvl));
    } catch {
      /* storage blocked: the size still applies for this visit */
    }
    return lvl;
  };
  const onTextLevel = (n: number) => {
    const lvl = saveTextLevel(n);
    cmd({ c: "text", z: REPORT_TEXT_SIZES[lvl], manual: true });
  };
  useEffect(() => {
    if (!frameState) return;
    const want = REPORT_TEXT_SIZES[textLevel];
    if ((frameState.ts ?? 100) !== Math.round(want * 100)) cmd({ c: "text", z: want });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameState, textLevel]);

  useEffect(() => {
    const onFs = () => {
      const on = !!wrapRef.current && document.fullscreenElement === wrapRef.current;
      setFullscreen(on);
      cmd({ c: "fs", on, vh: window.innerHeight });
      if (on) trackReportEvent(latest.current.track, latest.current.report, { action: "fullscreen" });
    };
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  // Arrow keys turn pages while the book is on screen (not while typing or in a modal).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (stateRef.current?.mode !== "mag" || e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (document.querySelector('[role="dialog"]')) return;
      const r = iframeRef.current?.getBoundingClientRect();
      if (!r || r.bottom < 120 || r.top > window.innerHeight - 120) return;
      cmd({ c: "key", k: e.key });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onShare = () => {
    const page = stateRef.current?.page ?? 1;
    const url = `${window.location.href.split("#")[0]}#report-p${page}`;
    const done = (ok: boolean) => showToast(ok ? { msg: `Link to page ${page} copied` } : { msg: `Copy this link to page ${page}:`, url });
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(() => done(true), () => done(false));
    else done(false);
    trackReportEvent(latest.current.track, latest.current.report, { action: "share", detail: stateRef.current?.pid || undefined });
  };
  const onFullscreen = () => {
    const el = wrapRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void el.requestFullscreen?.().catch(() => {});
  };
  const onContents = (t: { t: string; n: number; lk: boolean }) => {
    cmd({ c: "goto", n: t.n });
    trackReportEvent(latest.current.track, latest.current.report, { action: "section", detail: t.t });
    if (t.lk && gateOn) {
      setGateOpen(true);
      trackReportEvent(latest.current.track, latest.current.report, { action: "gate", detail: "contents" });
    }
  };
  const onDownload = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (stateRef.current?.locked && gateOn) {
      e.preventDefault();
      setGateOpen(true);
      trackReportEvent(latest.current.track, latest.current.report, { action: "gate", detail: "download" });
      return;
    }
    trackReportEvent(latest.current.track, latest.current.report, { action: "download" });
  };

  // ── Frame ↔ page messaging ────────────────────────────────────────────────
  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe || !srcDoc) return;
    let viewed = false;
    let raf = 0;
    let renderToken = 0;
    let scrolledByFrame = false;
    let notesSent = false;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;

    const sendViewport = () => {
      raf = 0;
      const win = iframe.contentWindow;
      if (!win) return;
      const r = iframe.getBoundingClientRect();
      const bar = barRef.current;
      const barH = bar ? bar.offsetHeight : 0;
      // The sticky toolbar covers the top of the frame once it sticks.
      const barBottom = bar ? bar.getBoundingClientRect().bottom : 0;
      const vh = document.fullscreenElement ? document.fullscreenElement.clientHeight : window.innerHeight;
      const top = Math.max(0, barBottom - r.top);
      const bottom = Math.max(top, Math.min(r.height, vh - r.top));
      win.postMessage({ __lpReportViewport: { top: Math.round(top), bottom: Math.round(bottom), vh: Math.round(vh), bar: barH } }, "*");
      if (!viewed && bottom - top > 120) {
        viewed = true;
        trackReportEvent(latest.current.track, latest.current.report, { action: "view" });
      }
    };
    // ~8 updates a second is plenty for page tracking; per-frame messages
    // to the frame while scrolling only cost smoothness.
    const queueViewport = () => {
      if (!raf) raf = window.setTimeout(sendViewport, 120);
    };

    const rendered = new Set<number>();
    const streamPdfPages = async () => {
      const pdf = pdfRef.current;
      if (!pdf) return;
      const token = ++renderToken;
      // Behind the gate, only the preview pages are rendered and sent.
      const limit = gateOn && !unlockedRef.current && !readHubUnlock() ? Math.max(1, gate.previewPages ?? 4) : pdf.numPages;
      const width = Math.round(816 * Math.min(2, Math.max(1.25, window.devicePixelRatio || 1)));
      // Start where the reader opens (deep link), then the rest in order.
      const first = Math.max(0, Math.min(pdf.numPages - 1, (startPage ?? 1) - 1));
      const order = [...Array(pdf.numPages).keys()].sort((a, b) => (a >= first ? 0 : 1) - (b >= first ? 0 : 1) || a - b);
      const { renderPdfPage } = await import("@/lib/report-pdf");
      for (const i of order) {
        if (token !== renderToken || pdfRef.current !== pdf) return;
        if (i >= limit || rendered.has(i)) continue;
        rendered.add(i);
        try {
          const { blob, links } = await renderPdfPage(pdf, i, width);
          if (token !== renderToken) return;
          iframe.contentWindow?.postMessage({ __lpReportPdfPage: { i, blob, links } }, "*");
        } catch (err) {
          console.warn("[report-reader] page render failed", i + 1, err);
        }
      }
    };

    const onMessage = (e: MessageEvent) => {
      if (e.source !== iframe.contentWindow) return;
      const ctaReq = parseLpCtaMessage(e.data);
      if (ctaReq) {
        const action = resolveLpCtaAction(ctaReq, latest.current.cta, latest.current.brandCp);
        if (action.kind === "chilipiper") setModal({ mode: "chilipiper", email: action.email, url: action.url });
        else if (action.kind === "form") setModal({ mode: "form", email: action.email });
        else if (action.kind === "navigate") window.location.assign(action.url);
        else console.warn("[report-reader] __lpOpenCta ignored:", action.reason);
        return;
      }
      const h = msg<number>(e.data, REPORT_HEIGHT_KEY);
      if (typeof h === "number" && h > 0) {
        iframe.style.height = Math.min(h, REPORT_MAX_HEIGHT) + "px";
        queueViewport();
        return;
      }
      const ev = parseReportEventMessage(e.data);
      if (ev) {
        trackReportEvent(latest.current.track, latest.current.report, ev);
        return;
      }
      const vid = msg<{ url?: unknown; title?: unknown }>(e.data, "__lpReportVideo");
      if (vid && typeof vid.url === "string" && /^https:\/\//i.test(vid.url.trim())) {
        setVideo({ kind: "video", title: typeof vid.title === "string" && vid.title.trim() ? vid.title.trim().slice(0, 160) : "Video", videoUrl: vid.url.trim(), downloadable: false });
        return;
      }
      const sc = msg<{ y?: unknown }>(e.data, "__lpReportScroll");
      if (sc && typeof sc.y === "number" && Number.isFinite(sc.y)) {
        scrolledByFrame = true;
        const barH = barRef.current?.offsetHeight ?? 0;
        const top = iframe.getBoundingClientRect().top + window.scrollY + Math.max(0, Math.min(sc.y, REPORT_MAX_HEIGHT)) - (sc.y > 0 ? barH + 8 : barH);
        window.scrollTo({ top, behavior: reduced ? "auto" : "smooth" });
        return;
      }
      const st = msg<ReportFrameState>(e.data, "__lpReportState");
      if (st && typeof st === "object" && (st.mode === "mag" || st.mode === "scroll") && Array.isArray(st.toc)) {
        // First word from a fresh frame: hand it this reader's highlights.
        if (!notesSent) {
          notesSent = true;
          if (notesRef.current.length) sendNotesToFrame(notesRef.current);
        }
        setFrameState(st);
        return;
      }
      const nt = msg<{ notes?: unknown }>(e.data, "__lpReportNotes");
      if (nt && typeof nt === "object") {
        applyNotesRef.current(sanitizeNotes(nt.notes));
        return;
      }
      const tst = msg<{ msg?: unknown }>(e.data, "__lpReportToast");
      if (tst && typeof tst.msg === "string") {
        showToast({ msg: tst.msg.slice(0, 160) });
        return;
      }
      if (msg(e.data, "__lpReportGate") != null) {
        setGateOpen(true);
        return;
      }
      if (msg(e.data, "__lpReportReady") != null) void streamPdfPages();
    };

    unlockRef.current = () => {
      if (unlockedRef.current) return;
      unlockedRef.current = true;
      // The gate just told us who this is: their notes follow them now.
      const who = readReaderIdentity();
      if (who && (who.email !== identityRef.current?.email || who.leadId !== identityRef.current?.leadId)) identify(who);
      iframe.contentWindow?.postMessage({ __lpReportUnlock: 1 }, "*");
      trackReportEvent(latest.current.track, latest.current.report, { action: "unlock" });
      if (pdfRef.current) void streamPdfPages();
    };

    const onLoad = () => {
      notesSent = false;
      queueViewport();
      // A deep link in magazine view flips the book but can't scroll the page.
      if (startPage) setTimeout(() => !scrolledByFrame && iframe.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" }), 350);
    };

    window.addEventListener("message", onMessage);
    window.addEventListener("scroll", queueViewport, { passive: true });
    window.addEventListener("resize", queueViewport);
    const wrap = wrapRef.current; // scrolls itself in full screen
    wrap?.addEventListener("scroll", queueViewport, { passive: true });
    iframe.addEventListener("load", onLoad);
    return () => {
      renderToken++;
      if (raf) window.clearTimeout(raf);
      window.removeEventListener("message", onMessage);
      window.removeEventListener("scroll", queueViewport);
      window.removeEventListener("resize", queueViewport);
      wrap?.removeEventListener("scroll", queueViewport);
      iframe.removeEventListener("load", onLoad);
    };
  }, [srcDoc, startPage]);

  if (!src) {
    return (
      <div className="py-12 px-8 text-center text-muted-foreground text-sm italic">
        Report reader — add a report URL (HTML report or PDF) in the properties panel
      </div>
    );
  }
  if (doc.status === "error") {
    return <div className="py-12 px-8 text-center text-sm text-destructive">{doc.error}</div>;
  }
  if (!srcDoc) {
    return <div className="py-16 px-8 text-center text-muted-foreground text-sm">Loading report…</div>;
  }

  return (
    // No overflow-hidden here: it would stop the toolbar from sticking.
    <div ref={wrapRef} className={`report-reader-block relative w-full ${fullscreen ? "overflow-auto bg-[#040C09]" : ""}`}>
      <ReportToolbar
        ref={barRef}
        title={props.title ?? ""}
        state={frameState}
        showContents={props.showContents !== false}
        allowShare={props.allowShare !== false && !suppressed}
        allowFullscreen={props.allowFullscreen !== false}
        allowViewToggle={props.allowViewToggle ?? true}
        pdfHref={pdfHref}
        fullscreen={fullscreen}
        toast={toast}
        onContents={onContents}
        onShare={onShare}
        onFullscreen={onFullscreen}
        onView={(m) => {
          // The magazine keeps the designed layout: it can show one step larger
          // (an enlarged spread); anything bigger reads in the scroll view.
          if (m === "mag" && textLevel > 1) {
            saveTextLevel(1);
            cmd({ c: "text", z: REPORT_TEXT_SIZES[1] });
          }
          cmd({ c: "view", v: m });
        }}
        textLevel={textLevel}
        onTextLevel={onTextLevel}
        onDownload={onDownload}
        notesControl={
          notesOn && frameState?.notes ? (
            <ReportNotesPanel
              notes={notes}
              identity={identity}
              sync={sync}
              onOpen={(n) => cmd({ c: "note", id: n.id, n: n.p })}
              onDelete={(n) => applyNotes(notes.map((x) => (x.id === n.id ? { ...x, del: true, at: Date.now() } : x)), true)}
              onCopy={() => {
                void navigator.clipboard?.writeText(notesAsText(props.title ?? "", notes)).then(
                  () => showToast({ msg: "Your highlights are copied." }),
                  () => showToast({ msg: "Couldn't copy. Try again." }),
                );
              }}
              onIdentify={(email) => identify({ email })}
            />
          ) : null
        }
      />
      <iframe
        ref={iframeRef}
        title={props.title || "Report"}
        // SECURITY: same contract as BlockCustomHtml — never add allow-same-origin.
        sandbox={SANDBOX}
        allow="fullscreen; clipboard-write"
        allowFullScreen
        srcDoc={srcDoc}
        className="w-full border-0"
        style={{ minHeight: "480px", display: "block" }}
        scrolling="no"
      />
      <HubAssetViewer asset={video} onClose={() => setVideo(null)} palette={palette} />
      {gateOn && (
        <HubGateModal
          gate={{ ...gate, enabled: true, mode: "first-open" }}
          open={gateOpen}
          onClose={() => setGateOpen(false)}
          onUnlocked={() => {
            setGateOpen(false);
            unlockRef.current();
          }}
          palette={formPalette}
          brand={brand}
        />
      )}
      {modal && (
        <EmailCaptureModal
          open
          onClose={() => setModal(null)}
          email={modal.email}
          mode={modal.mode}
          chilipiperUrl={modal.url}
          formSource={cta.modalFormSource ?? "simple"}
          linkedFormId={cta.modalFormId}
          marketoBaseUrl={cta.modalMarketoBaseUrl}
          marketoMunchkinId={cta.modalMarketoMunchkinId}
          marketoFormId={cta.modalMarketoFormId}
          chiliPiperConfig={
            cta.modalChiliPiperHandoffUrl
              ? { url: cta.modalChiliPiperHandoffUrl, mode: cta.modalChiliPiperHandoffMode ?? "modal", fieldMap: cta.modalChiliPiperHandoffFieldMap }
              : null
          }
          formConfig={{
            headline: cta.modalHeadline,
            subheadline: cta.modalSubheadline,
            submitText: cta.modalSubmitText,
            successMessage: cta.modalSuccessMessage,
            disclaimer: cta.modalDisclaimer,
            showFirstName: cta.modalShowFirstName,
            showLastName: cta.modalShowLastName,
            showPhone: cta.modalShowPhone,
            showCompany: cta.modalShowCompany,
          }}
          brand={brand}
          pageId={ctx.pageId ?? undefined}
          variantId={ctx.variantId ?? undefined}
          source="report-reader"
          theme={brand?.modalTheme ?? undefined}
        />
      )}
    </div>
  );
}
