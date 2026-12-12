import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { Check, Copy, ExternalLink, Download, Gift, ImageIcon, Loader2, Mail, Pencil, StickyNote } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { useAuth, resolveEffectiveMicrositeDomain } from "@/context/AuthContext";
import { getLpPageUrl } from "@/lib/utils";
import { GiftChangeDialog } from "@/components/sales/GiftChangeDialog";
import { GiftNoteDialog } from "@/components/sales/GiftNoteDialog";
import { GiftPhotoDialog } from "@/components/sales/GiftPhotoDialog";
import { ComposeButtons, useEmailPreviewCopy, useMailClient, useOutreachTemplates } from "@/components/sales/EmailPreviewModal";
import { GiftSendDialog } from "@/components/sales/GiftSendDialog";
import { useGoogleMail } from "@/lib/google-mail";
import { GiftSendHelp } from "@/components/sales/GiftSendHelp";
import { GiftClaimsExport } from "@/components/sales/GiftClaimsExport";
import { GiftRequestsSheet } from "@/components/sales/GiftRequestsSheet";
import { buildEmailPreviewHtml } from "@/lib/email-preview";

interface GiftPageRow {
  id: number; slug: string; title: string; status: string; createdBy: string | null;
  createdAt: string; updatedAt: string; orders: number; url?: string;
  recipientEmail?: string; recipientFirstName?: string; sfContactId?: string; sfAccountId?: string;
}

const STATUS_STYLE: Record<string, string> = {
  published: "bg-emerald-100 text-emerald-800",
  draft: "bg-amber-100 text-amber-800",
  pending_review: "bg-blue-100 text-blue-800",
};
const GIFT_EMAIL_TITLE = "A holiday gift for you";
const statusLabel = (s: string) => (s === "pending_review" ? "In review" : s.charAt(0).toUpperCase() + s.slice(1));

/** Every page the gifting wizard made, with its status, so a rep can see what is live and what still needs publishing. */
export function GiftPagesTab() {
  const { user, domainContext } = useAuth();
  const [rows, setRows] = useState<GiftPageRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string>("all");
  const [onlyMine, setOnlyMine] = useState(true);
  const [copied, setCopied] = useState<number | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [reload, setReload] = useState(0);
  const [changing, setChanging] = useState<GiftPageRow | null>(null);
  const [editingNote, setEditingNote] = useState<GiftPageRow | null>(null);
  const [editingPhoto, setEditingPhoto] = useState<GiftPageRow | null>(null);
  // Send from the rep's own Gmail: offered only once they connected Google with sending on (Settings → Gmail).
  const canSendMail = useGoogleMail().data?.canSendMail ?? false;
  const [sendingTo, setSendingTo] = useState<GiftPageRow | null>(null);
  const [sentIds, setSentIds] = useState<number[]>([]);
  // Same email preview + "open a draft" pair as the wizard's results list.
  const outreach = useOutreachTemplates();
  const { busyKey, copiedKey, copyPreview } = useEmailPreviewCopy(outreach);
  const mailClient = useMailClient();
  // Outreach export: each page's preview picture is made on the server (about
  // ten seconds the first time), so the export fetches them one at a time and
  // keeps what it has for the next export.
  const [outreachFields, setOutreachFields] = useState(false);
  const [exporting, setExporting] = useState<{ done: number; total: number } | null>(null);
  const previews = useRef(new Map<number, { imageUrl: string; linkLabel: string }>());
  const [exportNote, setExportNote] = useState<string | null>(null);
  const me = (user?.email ?? "").toLowerCase();
  const domain = resolveEffectiveMicrositeDomain(domainContext, user);

  useEffect(() => {
    let alive = true;
    fetch("/api/lp/programmatic/gift-pages")
      .then(async (r) => { if (!r.ok) throw new Error(); return (await r.json()) as GiftPageRow[]; })
      .then((d) => { if (alive) { setRows(d); setError(null); } })
      .catch(() => { if (alive) setError("Couldn't load the gift pages."); });
    return () => { alive = false; };
  }, [reload]);

  const linkOf = (r: GiftPageRow) => r.url ?? getLpPageUrl(r.slug, domain ?? null, typeof window !== "undefined" ? window.location.host : "");
  const visible = useMemo(() => (rows ?? []).filter((r) =>
    (status === "all" || r.status === status) && (!onlyMine || (r.createdBy ?? "").toLowerCase() === me),
  ), [rows, status, onlyMine, me]);
  const counts = useMemo(() => {
    const base = (rows ?? []).filter((r) => !onlyMine || (r.createdBy ?? "").toLowerCase() === me);
    const c: Record<string, number> = { all: base.length };
    for (const r of base) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [rows, onlyMine, me]);
  const drafts = visible.filter((r) => r.status === "draft");

  const exportCsv = async () => {
    if (exporting) return;
    const pages = visible;
    setExportNote(null);
    let missing = 0;
    if (outreachFields) {
      setExporting({ done: 0, total: pages.length });
      for (let i = 0; i < pages.length; i++) {
        const r = pages[i];
        if (!previews.current.has(r.id)) {
          try {
            const res = await fetch(`/api/lp/pages/${r.id}/email-preview`, { method: "POST" });
            const d = res.ok ? ((await res.json()) as { imageUrl?: string; linkLabel?: string | null }) : {};
            if (d.imageUrl) previews.current.set(r.id, { imageUrl: new URL(d.imageUrl, window.location.origin).toString(), linkLabel: (d.linkLabel ?? "").trim() });
          } catch { /* that row's preview columns stay blank */ }
        }
        if (!previews.current.has(r.id)) missing++;
        setExporting({ done: i + 1, total: pages.length });
      }
    }
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const head = ["Page", "Status", "Link", "Recipient first name", "Recipient email", "Created", "Last updated", "Orders", "Salesforce Contact ID", "Salesforce Account ID", ...(outreachFields ? ["preview_image", "email_html"] : [])];
    const lines = [head, ...pages.map((r) => {
      const p = previews.current.get(r.id);
      return [
        r.title, statusLabel(r.status), linkOf(r), r.recipientFirstName ?? "", r.recipientEmail ?? "", r.createdAt, r.updatedAt, r.orders, r.sfContactId ?? "", r.sfAccountId ?? "",
        ...(outreachFields ? [p?.imageUrl ?? "", p ? buildEmailPreviewHtml({ pageUrl: linkOf(r), imageUrl: p.imageUrl, title: p.linkLabel || null }) : ""] : []),
      ];
    })];
    const blob = new Blob(["\uFEFF" + lines.map((l) => l.map(esc).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `gift-pages-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    setExporting(null);
    if (missing > 0) setExportNote(`${missing} ${missing === 1 ? "page has" : "pages have"} no preview yet, so ${missing === 1 ? "its" : "their"} Outreach columns are blank. Export again to retry.`);
  };

  const publishDrafts = async () => {
    setPublishing(true);
    try {
      const r = await fetch("/api/lp/programmatic/publish-pages", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pageIds: drafts.map((d) => d.id) }) });
      if (!r.ok) throw new Error();
      setReload((n) => n + 1);
    } catch { setError("Couldn't publish those pages. Open them in the builder to publish."); }
    finally { setPublishing(false); }
  };

  if (!rows && !error) return <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          {(["all", "published", "draft", "pending_review"] as const).filter((s) => s === "all" || (counts[s] ?? 0) > 0).map((s) => (
            <button key={s} type="button" onClick={() => setStatus(s)}
              className={cn("rounded-full border px-3 py-1 transition-colors", status === s ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>
              {s === "all" ? "All" : statusLabel(s)} <span className="opacity-70">{counts[s] ?? 0}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} /> Only mine
          </label>
          <GiftRequestsSheet />
          <GiftClaimsExport />
          <Button size="sm" variant="outline" className="gap-1.5" disabled={visible.length === 0 || exporting !== null} title={outreachFields ? "Download the pages shown here as a CSV, with the Outreach preview columns" : "Download the pages shown here, with their links and details, as a CSV"} onClick={() => void exportCsv()}>
            {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            {exporting ? `Preparing previews ${exporting.done} of ${exporting.total}` : outreachFields ? "Export CSV for Outreach" : "Export CSV"}
          </Button>
        </div>
      </div>
      {visible.length > 0 && (
        <GiftSendHelp
          mailClient={mailClient}
          showSend={canSendMail}
          csvLabel="Export CSV"
          outreachFields={outreachFields}
          onOutreachFields={setOutreachFields}
          progress={outreachFields && visible.length > 3 ? "Each page's picture takes a few seconds to prepare the first time, so a long list takes a little while." : undefined}
        />
      )}
      {error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      {exportNote && <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{exportNote}</div>}
      {drafts.length > 0 && (
        <div className="flex items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <span>{drafts.length} {drafts.length === 1 ? "page is a draft" : "pages are drafts"}: recipients see "not found" until they're published.</span>
          <Button size="sm" variant="outline" disabled={publishing} onClick={() => void publishDrafts()}>{publishing ? "Publishing…" : "Publish drafts"}</Button>
        </div>
      )}
      {visible.length === 0 ? (
        <Card className="px-4 py-10 text-center text-sm text-muted-foreground">No gift pages yet. Pages you build in "Send gifts" show up here.</Card>
      ) : (
        <Card className="divide-y">
          {visible.map((r) => (
            <div key={r.id} className="space-y-2.5 px-4 py-3.5">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium">{r.title}</span>
                  <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", STATUS_STYLE[r.status] ?? "bg-muted text-muted-foreground")}>{statusLabel(r.status)}</span>
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {new Date(r.createdAt).toLocaleDateString()} · {r.createdBy ?? "unknown"} · {r.orders === 0 ? "no order yet" : `${r.orders} order${r.orders === 1 ? "" : "s"}`}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {canSendMail && (sentIds.includes(r.id)
                  ? <span className="inline-flex items-center gap-1 px-1 text-xs font-medium text-emerald-700"><Check className="h-3.5 w-3.5" />Sent</span>
                  : <Button size="sm" className="gap-1.5" disabled={r.status !== "published"} title={r.status === "published" ? "Send this page from your Gmail" : "Publish this page before sending it"} onClick={() => setSendingTo(r)}><Mail className="h-3.5 w-3.5" />Send</Button>)}
                <Button size="sm" variant="outline" className="gap-1.5" onClick={() => { void navigator.clipboard?.writeText(linkOf(r)); setCopied(r.id); setTimeout(() => setCopied(null), 1500); }}>
                  {copied === r.id ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}{copied === r.id ? "Copied" : "Copy link"}
                </Button>
                <Button size="sm" variant="outline" className="gap-1.5" disabled={busyKey !== null} title="Copy a clickable preview of the page to paste into an email" onClick={() => void copyPreview({ key: `p${r.id}`, pageId: r.id, pageUrl: linkOf(r), title: GIFT_EMAIL_TITLE })}>
                  {busyKey === `p${r.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : copiedKey === `p${r.id}` ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedKey === `p${r.id}` ? "Copied" : "Email preview"}
                </Button>
                <ComposeButtons
                  variant="button"
                  disabled={busyKey !== null}
                  name={r.recipientFirstName}
                  email={r.recipientEmail}
                  onCompose={(target) => void copyPreview({ key: `p${r.id}`, pageId: r.id, pageUrl: linkOf(r), title: GIFT_EMAIL_TITLE, compose: { target, to: r.recipientEmail, firstName: r.recipientFirstName } })}
                />
                {r.status === "published" && (
                  <a href={linkOf(r)} target="_blank" rel="noreferrer">
                    <Button size="sm" variant="outline" className="gap-1.5" title="Open the live page in a new tab"><ExternalLink className="h-3.5 w-3.5" />View page</Button>
                  </a>
                )}
                <div className="ml-auto flex items-center gap-1">
                  <Button size="sm" variant="ghost" className="gap-1.5" title="Change your personal note on this page" onClick={() => setEditingNote(r)}><StickyNote className="h-3.5 w-3.5" />Edit note</Button>
                  <Button size="sm" variant="ghost" className="gap-1.5" title="Change the card photo, its shape and what shows in the frame" onClick={() => setEditingPhoto(r)}><ImageIcon className="h-3.5 w-3.5" />Photo</Button>
                  <Button size="sm" variant="ghost" className="gap-1.5" title="Choose different gifts for this page" onClick={() => setChanging(r)}><Gift className="h-3.5 w-3.5" />Change gifts</Button>
                  <Link href={`/builder/${r.id}`}><Button size="sm" variant="ghost" className="gap-1.5"><Pencil className="h-3.5 w-3.5" />Edit</Button></Link>
                </div>
              </div>
            </div>
          ))}
        </Card>
      )}
      <GiftSendDialog
        page={sendingTo ? { id: sendingTo.id, pageUrl: linkOf(sendingTo), recipientFirstName: sendingTo.recipientFirstName, recipientEmail: sendingTo.recipientEmail } : null}
        previews={previews.current}
        onClose={() => setSendingTo(null)}
        onSent={(id) => setSentIds((ids) => [...ids, id])}
      />
      <GiftPhotoDialog page={editingPhoto} onClose={() => setEditingPhoto(null)} onSaved={() => setReload((n) => n + 1)} />
      <GiftNoteDialog page={editingNote} onClose={() => setEditingNote(null)} onSaved={() => setReload((n) => n + 1)} />
      <GiftChangeDialog page={changing} onClose={() => setChanging(null)} onSaved={() => setReload((n) => n + 1)} />
    </div>
  );
}
