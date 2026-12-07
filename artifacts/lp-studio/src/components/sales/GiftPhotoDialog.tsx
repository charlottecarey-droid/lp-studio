import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ImagePicker } from "@/components/ImagePicker";
import { PhotoFramer } from "@/components/PhotoFramer";
import { photoOnPage, setPhotoOnPage } from "@/lib/gift-wizard";

interface LoadedPage { blocks: unknown[]; blocksVersion?: string }
interface PhotoState { src: string; alt: string; shape: string; focus: string }

export interface GiftPhotoTarget { id: number; title: string; status: string }

/**
 * "Photo" for a gift page that already exists: swap the card's picture, pick
 * its shape (a family photo usually wants landscape) and drag it so the right
 * part shows. Saving goes through the normal page save, so a published page
 * updates on the same link and the change lands in the page's version history.
 */
export function GiftPhotoDialog({ page, onClose, onSaved }: { page: GiftPhotoTarget | null; onClose: () => void; onSaved: () => void }) {
  const [loaded, setLoaded] = useState<LoadedPage | null>(null);
  const [photo, setPhoto] = useState<PhotoState | null>(null);
  const [initial, setInitial] = useState<PhotoState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const pageId = page?.id ?? null;

  useEffect(() => {
    if (pageId === null) return;
    let alive = true;
    setLoaded(null); setPhoto(null); setInitial(null); setError(null);
    fetch(`/api/lp/pages/${pageId}`)
      .then((r) => { if (!r.ok) throw new Error(); return r.json() as Promise<LoadedPage>; })
      .then((p) => {
        if (!alive) return;
        const blocks = Array.isArray(p.blocks) ? p.blocks : [];
        const now = photoOnPage(blocks);
        if (!now) { setError("This page has no note card. Open it in the builder instead."); return; }
        setLoaded({ blocks, blocksVersion: p.blocksVersion });
        setPhoto(now); setInitial(now);
      })
      .catch(() => { if (alive) setError("Couldn't load this page's photo."); });
    return () => { alive = false; };
  }, [pageId]);

  const unchanged = !photo || !initial || (photo.src === initial.src && photo.shape === initial.shape && photo.focus === initial.focus);

  const save = async () => {
    if (!page || !loaded || !photo) return;
    const blocks = setPhotoOnPage(loaded.blocks, photo);
    if (!blocks) return;
    setSaving(true); setError(null);
    try {
      const r = await fetch(`/api/lp/pages/${page.id}`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blocks, baseBlocksVersion: loaded.blocksVersion, versionNote: "Adjusted the card photo" }),
      });
      if (r.status === 409) throw new Error("Someone edited this page while you were working. Close this and try again.");
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Couldn't save the photo.");
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the photo.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={page !== null} onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Card photo</DialogTitle>
          <DialogDescription>
            {page?.title}. {page?.status === "published" ? "The live page updates on the same link." : "The page stays a draft until it's published."}
          </DialogDescription>
        </DialogHeader>

        {error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

        {!photo ? (
          !error && <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : (
          <div className="space-y-4">
            <div>
              <label className="text-xs font-medium">Photo</label>
              <ImagePicker value={photo.src} onChange={(v) => setPhoto({ ...photo, src: v, focus: v !== photo.src ? "50% 50%" : photo.focus })} placeholder="Upload a headshot or family photo" allowAiGenerate={false} libraryTag="team-photo" />
            </div>
            <div>
              <label className="text-xs font-medium">Shape and framing</label>
              <p className="mb-2 text-xs text-muted-foreground">Pick a shape, then drag the photo so everyone's in the frame. Landscape suits a family or group photo.</p>
              <PhotoFramer src={photo.src} shape={photo.shape} focus={photo.focus} onShape={(v) => setPhoto({ ...photo, shape: v })} onFocus={(v) => setPhoto({ ...photo, focus: v })} previewWidth={300} />
            </div>
            <p className="text-xs text-muted-foreground">This changes this page only. To use it on every new page, update your photo in Send a gift → Who is sending it.</p>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={() => void save()} disabled={saving || !loaded || unchanged} className="gap-1.5">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}Save photo
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
