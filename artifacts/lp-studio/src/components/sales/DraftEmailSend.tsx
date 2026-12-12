/**
 * Shared bits for the two AI Draft Email surfaces (the Draft Email page and
 * the contact/account modal): the page-link picker, the "Send from Gmail"
 * button, the rich copy, and the one-line summary of what research found.
 *
 * The email body stays plain text in the composer. The page link sits on its
 * own line; on send (and on copy) that line becomes the same picture + link
 * card a gift send carries.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, ExternalLink, FileText, Globe, Loader2, Send, X } from "lucide-react";
import { allowGmailDrafts, saveDraftEmail, sendDraftEmail, useGoogleMail } from "@/lib/google-mail";
import { buildEmailPreviewHtml } from "@/lib/email-preview";
import { removeLink, setLink } from "@/lib/draft-link";

function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ""); }
  catch { return url; }
}

/** What research turned up and whether the email is actually personalized with it. */
export function researchSummary(r: {
  researchUsed: boolean;
  sourceCount: number;
  hookSource: string | null;
  personalization: string | null;
}): string {
  const found = r.researchUsed || r.sourceCount > 0;
  const count = r.sourceCount > 0 ? ` · ${r.sourceCount} source${r.sourceCount !== 1 ? "s" : ""} found` : "";
  if (r.personalization) return `Personalized with: ${r.personalization}${count}`;
  if (r.hookSource && r.hookSource !== "pain point") return `Hook sourced from ${hostOf(r.hookSource)}${count}`;
  if (found) return `Research found, but nothing specific enough to use — written from a role-based pain point${count}`;
  return "No research found — written from a role-based pain point";
}

/** "today", "yesterday", "3 days ago" for when saved research was gathered. */
export function researchAge(iso: string | null, now = Date.now()): string {
  if (!iso) return "";
  const days = Math.floor((now - new Date(iso).getTime()) / 86_400_000);
  return days <= 0 ? "earlier today" : days === 1 ? "yesterday" : `${days} days ago`;
}

/**
 * The contact brief is written on the server alongside the email. When it
 * wasn't finished in time for the draft reply, wait for the saved copy:
 * resolves with the brief text, or "" if it never shows up (the caller then
 * offers the manual Generate button).
 */
export async function waitForSavedBrief(contactId: number, since: number, isCancelled: () => boolean): Promise<string> {
  for (let i = 0; i < 24 && !isCancelled(); i++) {
    await new Promise((r) => setTimeout(r, 2500));
    if (isCancelled()) return "";
    try {
      const r = await fetch(`/api/sales/contacts/${contactId}/brief`);
      const row = r.ok ? ((await r.json()) as { briefText?: string; updatedAt?: string } | null) : null;
      // 5s of slack for clock differences between the browser and the server.
      if (row?.briefText && row.updatedAt && new Date(row.updatedAt).getTime() >= since - 5000) return row.briefText;
    } catch { /* keep waiting */ }
  }
  return "";
}

// ─── Page link ───────────────────────────────────────────────

export interface DraftLink { url: string; pageId: number; hotlinkId: number }
export interface DraftLinkPreview { imageUrl: string; linkLabel: string }
interface PageOption { pageId: number; title: string }

/**
 * Which page the drafted email links to. Starts on the link the draft came
 * with; the rep can switch to any other published page for the account (a
 * tracked link for this contact is made on the spot) or remove the link.
 */
export function useDraftLink(args: {
  accountId: number | null;
  contactId: number | null;
  /** Prospect-facing account name, for the lead-in written when a link is added back. */
  accountName: string;
  initial: DraftLink | null;
  /** Origin tenant links live on, e.g. https://partners.example.com. */
  origin: string;
  /** Changes whenever a new draft arrives; the picker starts over from `initial`. */
  resetKey: string;
  /** Rewrite the composer's body text. */
  applyBody: (fn: (body: string) => string) => void;
}) {
  const { accountId, contactId, accountName, initial, origin, resetKey, applyBody } = args;
  const [link, setLinkState] = useState<DraftLink | null>(initial);
  const [options, setOptions] = useState<PageOption[]>([]);
  const [preview, setPreview] = useState<DraftLinkPreview | null | "loading">(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const previews = useRef(new Map<number, DraftLinkPreview | null>());

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setLinkState(initial); setError(""); }, [resetKey]);

  // Published pages for this account.
  useEffect(() => {
    if (!accountId) { setOptions([]); return; }
    let alive = true;
    fetch(`/api/sales/accounts/${accountId}/microsites`)
      .then(async (r): Promise<Array<{ pageId: number; title: string; status: string }>> => (r.ok ? await r.json() : []))
      .catch((): Array<{ pageId: number; title: string; status: string }> => [])
      .then((rows) => { if (alive) setOptions(rows.filter((p) => p.status === "published").map((p) => ({ pageId: p.pageId, title: p.title }))); });
    return () => { alive = false; };
  }, [accountId]);

  // The picture for the linked page (made on first use; a few seconds).
  const pageId = link?.pageId ?? null;
  useEffect(() => {
    if (pageId == null) { setPreview(null); return; }
    if (previews.current.has(pageId)) { setPreview(previews.current.get(pageId) ?? null); return; }
    let alive = true;
    setPreview("loading");
    fetch(`/api/lp/pages/${pageId}/email-preview`, { method: "POST" })
      .then(async (r) => (r.ok ? ((await r.json()) as { imageUrl?: string; linkLabel?: string | null }) : {}))
      .catch(() => ({} as { imageUrl?: string; linkLabel?: string | null }))
      .then((d) => {
        const made = d.imageUrl ? { imageUrl: new URL(d.imageUrl, window.location.origin).toString(), linkLabel: (d.linkLabel ?? "").trim() } : null;
        previews.current.set(pageId, made);
        if (alive) setPreview(made);
      });
    return () => { alive = false; };
  }, [pageId]);

  const choose = useCallback(async (nextPageId: number | null) => {
    setError("");
    if (nextPageId == null) {
      if (link) applyBody((b) => removeLink(b, link.url));
      setLinkState(null);
      return;
    }
    if (!contactId || nextPageId === link?.pageId) return;
    setBusy(true);
    try {
      // Get (or make) this contact's own tracked link for that page.
      const r = await fetch("/api/sales/hotlinks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ contactId, pageId: nextPageId }) });
      const hl = (await r.json().catch(() => ({}))) as { id?: number; token?: string; isActive?: boolean; error?: string };
      if (!r.ok || !hl.id || !hl.token) throw new Error(hl.error ?? "Couldn't make a link for that page.");
      if (hl.isActive === false) throw new Error("This contact's link to that page was turned off. Turn it back on from the page's links first.");
      const next: DraftLink = { url: `${origin}/p/${hl.token}`, pageId: nextPageId, hotlinkId: hl.id };
      const leadIn = accountName ? `I put together a quick look at how this could work for ${accountName}:` : "I put together a quick page for you:";
      applyBody((b) => setLink(b, link?.url ?? null, next.url, leadIn));
      setLinkState(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't switch the link.");
    } finally {
      setBusy(false);
    }
  }, [link, contactId, origin, accountName, applyBody]);

  // The current page is always offered, even if the account list doesn't carry it.
  const allOptions = link && !options.some((o) => o.pageId === link.pageId)
    ? [{ pageId: link.pageId, title: "Current page" }, ...options]
    : options;

  return { link, options: allOptions, preview, busy, error, choose };
}

export type DraftLinkState = ReturnType<typeof useDraftLink>;

/** The picker + picture, shown above the email. Renders nothing when the account has no published page. */
export function DraftLinkPanel({ state }: { state: DraftLinkState }) {
  const { link, options, preview, busy, error, choose } = state;
  if (!link && options.length === 0) return null;
  return (
    <div className="rounded-lg border px-3 py-2.5 space-y-2" style={{ background: "rgba(199,231,56,0.12)", borderColor: "rgba(199,231,56,0.35)" }}>
      <div className="flex items-center gap-2">
        <Globe className="w-3.5 h-3.5 shrink-0" style={{ color: "#5a6e00" }} />
        <label className="text-[12px] font-medium shrink-0" style={{ color: "#3d4c00" }} htmlFor="draft-link-page">Page link</label>
        <select
          id="draft-link-page"
          value={link ? String(link.pageId) : ""}
          disabled={busy}
          onChange={(e) => void choose(e.target.value ? Number(e.target.value) : null)}
          className="flex-1 min-w-0 text-[12px] rounded-md border border-border bg-card text-foreground px-2 py-1.5 disabled:opacity-60"
        >
          <option value="">No link</option>
          {options.map((o) => <option key={o.pageId} value={o.pageId}>{o.title}</option>)}
        </select>
        {busy && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-muted-foreground" />}
        {link && !busy && (
          <button onClick={() => void choose(null)} title="Remove the link from this email" className="shrink-0 text-[11px] font-medium underline" style={{ color: "#5a6e00" }}>
            Remove
          </button>
        )}
      </div>
      {error && <p className="text-[11px] text-destructive">{error}</p>}
      {link && (
        <div className="flex items-start gap-3">
          {preview === "loading"
            ? <div className="flex items-center gap-2 text-[11px] text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />Preparing the page picture. This takes a few seconds the first time.</div>
            : preview
              ? <img src={preview.imageUrl} alt="" className="w-40 shrink-0 rounded-md border border-border" />
              : null}
          <p className="text-[11px] leading-relaxed" style={{ color: "#3d4c00" }}>
            {preview === "loading" ? null : preview
              ? "The link line in the email is sent as this picture with a link under it. It is this contact's own tracked link, so opens and visits show up on their activity."
              : "No page picture for this one, so the email carries the link alone. It is this contact's own tracked link."}
            <span className="block font-mono truncate mt-1 opacity-80" title={link.url}>{link.url}</span>
          </p>
        </div>
      )}
    </div>
  );
}

// ─── Copy ────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The email as rich HTML for pasting into a compose window: the link line becomes the picture card. */
export function buildDraftClipboardHtml(body: string, link: DraftLink | null, preview: DraftLinkPreview | null): string {
  const paras = body.trim().split(/\n[ \t]*\n/).map((p) => p.trim()).filter(Boolean);
  const parts = paras.map((p) => {
    if (link && preview && p.replace(/[.,;:]+$/, "") === link.url) {
      return buildEmailPreviewHtml({ pageUrl: link.url, imageUrl: preview.imageUrl, title: preview.linkLabel || null });
    }
    const html = esc(p).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)\]]/g, (u) => `<a href="${u}">${u}</a>`).replace(/\n/g, "<br>");
    return `<p style="margin:0 0 14px;">${html}</p>`;
  });
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;">${parts.join("")}</div>`;
}

/** Copy the body as rich text (picture card included) with a plain-text fallback. */
export async function copyDraftBody(body: string, link: DraftLink | null, preview: DraftLinkPreview | null): Promise<void> {
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        "text/html": new Blob([buildDraftClipboardHtml(body, link, preview)], { type: "text/html" }),
        "text/plain": new Blob([body], { type: "text/plain" }),
      })]);
      return;
    } catch { /* fall through to plain text */ }
  }
  await navigator.clipboard.writeText(body);
}

// ─── Send ────────────────────────────────────────────────────

/**
 * Sends the draft straight from the member's connected Gmail. Renders nothing
 * unless Google is connected with "Send email" allowed. Asks once before
 * sending, since a sent email can't be taken back.
 */
export function GmailSendButton({ contactId, toEmail, getSubject, getBody, link, preview, size = "md" }: {
  contactId: number;
  toEmail: string;
  getSubject: () => string;
  getBody: () => string;
  link: DraftLink | null;
  preview: DraftLinkPreview | null | "loading";
  size?: "sm" | "md";
}) {
  const { data } = useGoogleMail();
  const [state, setState] = useState<"idle" | "confirm" | "sending" | "sent">("idle");
  const [error, setError] = useState("");

  // A different contact starts over.
  useEffect(() => { setState("idle"); setError(""); }, [contactId]);

  if (!data?.canSendMail) return null;

  const pad = size === "sm" ? "px-3 py-2 text-[12px]" : "px-4 py-2 text-sm";
  const icon = size === "sm" ? "w-3.5 h-3.5" : "w-4 h-4";
  const base = `inline-flex items-center gap-2 font-semibold rounded-lg transition-colors ${pad}`;
  const waiting = !!link && preview === "loading";

  async function send() {
    setState("sending");
    setError("");
    const p = preview && preview !== "loading" ? preview : null;
    const err = await sendDraftEmail({
      contactId, subject: getSubject(), body: getBody(),
      hotlinkId: link?.hotlinkId ?? null, imageUrl: link ? p?.imageUrl ?? "" : "", linkLabel: link ? p?.linkLabel ?? "" : "",
    });
    if (err) { setError(err); setState("idle"); return; }
    setState("sent");
  }

  if (state === "sent") {
    return (
      <span className={`${base} border border-green-300 bg-green-50 text-green-800`}>
        <Check className={icon} />
        Sent to {toEmail}
      </span>
    );
  }

  if (state === "confirm" || state === "sending") {
    return (
      <span className="inline-flex items-center gap-2">
        <button onClick={send} disabled={state === "sending"} className={`${base} bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-60`}>
          {state === "sending" ? <Loader2 className={`${icon} animate-spin`} /> : <Send className={icon} />}
          {state === "sending" ? "Sending…" : `Send to ${toEmail}?`}
        </button>
        {state === "confirm" && (
          <button onClick={() => setState("idle")} title="Cancel" className={`${base} border border-border bg-card text-foreground hover:bg-muted/50`}>
            <X className={icon} />
          </button>
        )}
      </span>
    );
  }

  return (
    <span className="inline-flex flex-col gap-1">
      <button
        onClick={() => setState("confirm")}
        disabled={waiting}
        title={waiting ? "Preparing the page picture…" : `Send now from ${data.connection?.googleEmail ?? "your Gmail"}`}
        className={`${base} bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-60`}
      >
        <Send className={icon} />
        Send from Gmail
      </button>
      {error && <span className="text-[11px] text-destructive max-w-[280px]">{error}</span>}
    </span>
  );
}

/**
 * Leaves the email, unsent, in the member's Gmail Drafts (picture card
 * included) so they can review and send it from Gmail. Shown only when Google
 * is connected for sending; the first use asks Google for the extra drafts
 * permission.
 */
export function GmailDraftButton({ contactId, getSubject, getBody, link, preview, size = "md" }: {
  contactId: number;
  getSubject: () => string;
  getBody: () => string;
  link: DraftLink | null;
  preview: DraftLinkPreview | null | "loading";
  size?: "sm" | "md";
}) {
  const { data } = useGoogleMail();
  const [state, setState] = useState<"idle" | "saving" | "needs">("idle");
  const [openUrl, setOpenUrl] = useState("");
  const [error, setError] = useState("");

  useEffect(() => { setState("idle"); setOpenUrl(""); setError(""); }, [contactId]);

  if (!data?.canSendMail) return null;

  const pad = size === "sm" ? "px-3 py-2 text-[12px]" : "px-4 py-2 text-sm";
  const icon = size === "sm" ? "w-3.5 h-3.5" : "w-4 h-4";
  const base = `inline-flex items-center gap-2 font-semibold rounded-lg transition-colors border border-border bg-card text-foreground hover:bg-muted/50 disabled:opacity-60 ${pad}`;
  const waiting = !!link && preview === "loading";

  async function allow() {
    setError("");
    const err = await allowGmailDrafts();
    if (err) setError(err);
  }

  async function save() {
    if (!data?.canDraftMail) { setState("needs"); return; }
    setState("saving");
    setError("");
    const p = preview && preview !== "loading" ? preview : null;
    const r = await saveDraftEmail({
      contactId, subject: getSubject(), body: getBody(),
      hotlinkId: link?.hotlinkId ?? null, imageUrl: link ? p?.imageUrl ?? "" : "", linkLabel: link ? p?.linkLabel ?? "" : "",
    });
    if (r.ok) { setOpenUrl(r.openUrl); setState("idle"); return; }
    setError(r.error);
    setState(r.needsDrafts ? "needs" : "idle");
  }

  if (openUrl) {
    return (
      <a href={openUrl} target="_blank" rel="noopener noreferrer" className={`${base} border-green-300 bg-green-50 text-green-800`}>
        <Check className={icon} />
        Saved. Open in Gmail
        <ExternalLink className={icon} />
      </a>
    );
  }

  return (
    <span className="inline-flex flex-col gap-1">
      {state === "needs" ? (
        <button onClick={() => void allow()} className={base} title="Google will ask you to allow LP Studio to create drafts">
          <FileText className={icon} />
          Allow Gmail drafts
        </button>
      ) : (
        <button onClick={() => void save()} disabled={state === "saving" || waiting} className={base} title={waiting ? "Preparing the page picture…" : "Save to your Gmail Drafts to review and send from Gmail"}>
          {state === "saving" ? <Loader2 className={`${icon} animate-spin`} /> : <FileText className={icon} />}
          {state === "saving" ? "Saving…" : "Save as Gmail draft"}
        </button>
      )}
      {state === "needs" && !error && <span className="text-[11px] text-muted-foreground max-w-[280px]">One-time step: Google needs your OK before LP Studio can save drafts.</span>}
      {error && <span className="text-[11px] text-destructive max-w-[280px]">{error}</span>}
    </span>
  );
}

/** True when the member can't send through Google, i.e. the plain "Open in Gmail" / "Email client" fallbacks are worth showing. */
export function useNoGoogleConnection(): boolean {
  const { data } = useGoogleMail();
  return !!data && !data.canSendMail;
}
