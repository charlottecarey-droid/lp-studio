import { useEffect, useState } from "react";
import { Loader2, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { sendPageEmail } from "@/lib/google-mail";
import { emailDraftForPage } from "@/lib/gift-wizard";

export interface GiftSendTarget { id: number; pageUrl: string; recipientFirstName?: string; recipientEmail?: string }
export type GiftPreview = { imageUrl: string; linkLabel: string };

/**
 * Send one existing gift page from the rep's own Gmail (My gift pages). The
 * same message the wizard's Send button drafts: worded for the page's
 * audience and gift count, editable before it goes, with the page picture and
 * link under it. Offered only when the rep connected Google with sending on.
 */
export function GiftSendDialog({ page, previews, onClose, onSent }: {
  page: GiftSendTarget | null;
  /** Page pictures already made on this screen, shared with the Outreach export. */
  previews: Map<number, GiftPreview>;
  onClose: () => void;
  onSent: (pageId: number) => void;
}) {
  const [draft, setDraft] = useState<{ to: string; subject: string; message: string } | null>(null);
  const [preview, setPreview] = useState<GiftPreview | null | "loading">("loading");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const pageId = page?.id ?? null;

  useEffect(() => {
    if (!page) return;
    let alive = true;
    setDraft(null); setError(""); setPreview(previews.get(page.id) ?? "loading");
    // The page itself says who it is for and how many gifts it offers, which sets the wording.
    fetch(`/api/lp/pages/${page.id}`)
      .then((r) => (r.ok ? (r.json() as Promise<{ blocks?: unknown }>) : { blocks: [] }))
      .catch(() => ({ blocks: [] as unknown }))
      .then((p) => {
        if (!alive) return;
        setDraft({ to: page.recipientEmail ?? "", ...emailDraftForPage(Array.isArray(p.blocks) ? p.blocks : [], page.recipientFirstName) });
      });
    if (!previews.has(page.id)) {
      fetch(`/api/lp/pages/${page.id}/email-preview`, { method: "POST" })
        .then(async (r) => (r.ok ? ((await r.json()) as { imageUrl?: string; linkLabel?: string | null }) : {}))
        .catch(() => ({} as { imageUrl?: string; linkLabel?: string | null }))
        .then((d) => {
          const made = d.imageUrl ? { imageUrl: new URL(d.imageUrl, window.location.origin).toString(), linkLabel: (d.linkLabel ?? "").trim() } : null;
          if (made) previews.set(page.id, made);
          if (alive) setPreview(made);
        });
    }
    return () => { alive = false; };
    // Keyed on the page alone: the caller's row object changes identity on every list reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId]);

  const send = async () => {
    if (!page || !draft || sending) return;
    setSending(true); setError("");
    const p = previews.get(page.id);
    const err = await sendPageEmail({ pageId: page.id, to: draft.to.trim(), subject: draft.subject.trim(), message: draft.message, pageUrl: page.pageUrl, imageUrl: p?.imageUrl ?? "", linkLabel: p?.linkLabel ?? "" });
    setSending(false);
    if (err) { setError(err); return; }
    onSent(page.id);
    onClose();
  };

  return (
    <Dialog open={page !== null} onOpenChange={(open) => { if (!open && !sending) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Send{page?.recipientFirstName ? ` to ${page.recipientFirstName}` : ""}</DialogTitle>
          <DialogDescription>This goes from your own Gmail and shows up in your Sent folder.</DialogDescription>
        </DialogHeader>
        {!draft ? (
          <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : (
          <div className="space-y-3">
            <label className="block space-y-1 text-xs font-medium text-muted-foreground">To<Input type="email" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} placeholder="name@practice.com" /></label>
            <label className="block space-y-1 text-xs font-medium text-muted-foreground">Subject<Input value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} maxLength={200} /></label>
            <label className="block space-y-1 text-xs font-medium text-muted-foreground">Message<Textarea value={draft.message} onChange={(e) => setDraft({ ...draft, message: e.target.value })} rows={8} maxLength={5000} /></label>
            <div className="rounded-lg border bg-muted/40 p-3">
              {preview === "loading"
                ? <div className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />Preparing the page picture. This takes a few seconds the first time.</div>
                : preview
                  ? <img src={preview.imageUrl} alt="" className="w-full max-w-[280px] rounded-md border" />
                  : <div className="text-xs text-muted-foreground">No page picture for this one, so the email carries the link alone.</div>}
              <div className="mt-2 text-xs text-muted-foreground">The picture and a link to their page go under your message.</div>
            </div>
            {error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={sending}>Cancel</Button>
          <Button onClick={() => void send()} disabled={sending || preview === "loading" || !draft?.to.trim() || !draft?.subject.trim()} className="gap-1.5">
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}Send
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
