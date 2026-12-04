import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { MAX_GIFT_NOTE, noteOnPage, setNoteOnPage } from "@/lib/gift-wizard";

interface LoadedPage { blocks: unknown[]; blocksVersion?: string; pageVariables?: unknown }

export interface GiftNoteTarget { id: number; title: string; status: string }

/**
 * "Edit note" for a gift page that already exists: the rep's own words on the
 * card. Saving goes through the normal page save, so a published page updates
 * on the same link and the change lands in the page's version history.
 */
export function GiftNoteDialog({ page, onClose, onSaved }: { page: GiftNoteTarget | null; onClose: () => void; onSaved: () => void }) {
  const [loaded, setLoaded] = useState<LoadedPage | null>(null);
  const [note, setNote] = useState("");
  const [initial, setInitial] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const pageId = page?.id ?? null;

  useEffect(() => {
    if (pageId === null) return;
    let alive = true;
    setLoaded(null); setNote(""); setInitial(""); setError(null);
    fetch(`/api/lp/pages/${pageId}`)
      .then((r) => { if (!r.ok) throw new Error(); return r.json() as Promise<LoadedPage>; })
      .then((p) => {
        if (!alive) return;
        const blocks = Array.isArray(p.blocks) ? p.blocks : [];
        const now = noteOnPage(blocks, p.pageVariables);
        if (!now) { setError("This page has no note card. Open it in the builder instead."); return; }
        setLoaded({ blocks, blocksVersion: p.blocksVersion, pageVariables: p.pageVariables });
        setNote(now.note); setInitial(now.note);
      })
      .catch(() => { if (alive) setError("Couldn't load this page's note."); });
    return () => { alive = false; };
  }, [pageId]);

  const save = async () => {
    if (!page || !loaded) return;
    const change = setNoteOnPage(loaded.blocks, loaded.pageVariables, note);
    if (!change) return;
    setSaving(true); setError(null);
    try {
      const r = await fetch(`/api/lp/pages/${page.id}`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...change, ...(change.blocks ? { baseBlocksVersion: loaded.blocksVersion } : {}), versionNote: note.trim() ? "Edited the personal note" : "Removed the personal note" }),
      });
      if (r.status === 409) throw new Error("Someone edited this page while you were writing. Copy your note, close this and try again.");
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Couldn't save the note.");
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the note.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={page !== null} onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit note</DialogTitle>
          <DialogDescription>
            {page?.title}. {page?.status === "published" ? "The live page updates on the same link." : "The page stays a draft until it's published."}
          </DialogDescription>
        </DialogHeader>

        {error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

        {!loaded ? (
          !error && <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : (
          <div className="space-y-2">
            <Textarea autoFocus aria-label="Your note" value={note} onChange={(e) => setNote(e.target.value)} rows={7} maxLength={MAX_GIFT_NOTE}
              placeholder="Thank you for trusting us with your labs this year. Wishing you and your team a great holiday season." />
            <div className="flex items-start justify-between gap-3 text-xs text-muted-foreground">
              <span>Your note is the message on the card, after the greeting. Leave it blank to show the standard message instead.</span>
              <span className="shrink-0">{note.length}/{MAX_GIFT_NOTE}</span>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={() => void save()} disabled={saving || !loaded || note.trim() === initial} className="gap-1.5">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}Save note
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
