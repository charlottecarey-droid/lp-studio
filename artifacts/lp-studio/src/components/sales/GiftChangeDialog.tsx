import { useEffect, useMemo, useState } from "react";
import { Check, Gift, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useBrandConfig } from "@/context/BrandConfigContext";
import {
  giftBrandOf, giftTiersFor, MAX_PICKED_GIFTS, allGifts, changeGiftsOnPage, majorityTier, pickedKeysOnPage,
  type GiftSourceBlocks, type GiftTierId,
} from "@/lib/gift-wizard";

type GiftSources = Partial<Record<GiftTierId, { pageId: number; title: string; blocks: GiftSourceBlocks }>>;
interface LoadedPage { blocks: unknown[]; blocksVersion?: string }

export interface GiftChangeTarget { id: number; title: string; status: string; orders: number }

/**
 * "Change gifts" for a page the gifting wizard already made: the wizard's
 * pick-your-gifts step, pre-selected with what the page offers now. Saving
 * goes through the normal page save, so a published page updates on the same
 * link and the change lands in the page's version history.
 */
export function GiftChangeDialog({ page, onClose, onSaved }: { page: GiftChangeTarget | null; onClose: () => void; onSaved: () => void }) {
  const { brand: brandConfig } = useBrandConfig();
  const giftBrand = giftBrandOf(brandConfig);
  const GIFT_TIERS = giftTiersFor(giftBrand);
  const [sources, setSources] = useState<GiftSources | null>(null);
  const [loaded, setLoaded] = useState<LoadedPage | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [initial, setInitial] = useState<string[]>([]);
  const [baseOverride, setBaseOverride] = useState<GiftTierId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const pageId = page?.id ?? null;

  useEffect(() => {
    if (pageId === null) return;
    let alive = true;
    setSources(null); setLoaded(null); setPicked([]); setInitial([]); setBaseOverride(null); setError(null);
    Promise.all([
      fetch("/api/lp/programmatic/gift-sources").then((r) => { if (!r.ok) throw new Error(); return r.json() as Promise<GiftSources>; }),
      fetch(`/api/lp/pages/${pageId}`).then((r) => { if (!r.ok) throw new Error(); return r.json() as Promise<LoadedPage>; }),
    ])
      .then(([s, p]) => {
        if (!alive) return;
        const blocks = Array.isArray(p.blocks) ? p.blocks : [];
        const now = pickedKeysOnPage(blocks, allGifts(s));
        setSources(s ?? {}); setLoaded({ blocks, blocksVersion: p.blocksVersion }); setPicked(now); setInitial(now);
      })
      .catch(() => { if (alive) setError("Couldn't load this page's gifts."); });
    return () => { alive = false; };
  }, [pageId]);

  const gifts = useMemo(() => allGifts(sources), [sources]);
  const pickedGifts = gifts.filter((g) => picked.includes(g.key));
  const pickedTiers = GIFT_TIERS.filter((t) => pickedGifts.some((g) => g.tier === t.id));
  const baseTier: GiftTierId = baseOverride && pickedTiers.some((t) => t.id === baseOverride) ? baseOverride : majorityTier(pickedGifts);
  const unchanged = picked.length === initial.length && picked.every((k) => initial.includes(k)) && baseOverride === null;
  const toggle = (key: string) => setPicked((cur) => (cur.includes(key) ? cur.filter((k) => k !== key) : cur.length < MAX_PICKED_GIFTS ? [...cur, key] : cur));

  const save = async () => {
    if (!page || !loaded || !sources) return;
    const blocks = changeGiftsOnPage(loaded.blocks, sources, pickedGifts, baseTier, giftBrand);
    if (!blocks) { setError("This page has no gift picker to change. Open it in the builder instead."); return; }
    setSaving(true); setError(null);
    try {
      const r = await fetch(`/api/lp/pages/${page.id}`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blocks, baseBlocksVersion: loaded.blocksVersion, versionNote: `Changed gifts to ${pickedGifts.map((g) => g.name).join(", ")}` }),
      });
      if (r.status === 409) throw new Error("Someone edited this page while you were choosing. Close this and try again.");
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Couldn't save the new gifts.");
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the new gifts.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={page !== null} onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Change gifts</DialogTitle>
          <DialogDescription>
            {page?.title}. Pick up to {MAX_PICKED_GIFTS} gifts; the recipient chooses one.{" "}
            {page?.status === "published" ? "The live page updates on the same link." : "The page stays a draft until it's published."}
          </DialogDescription>
        </DialogHeader>

        {page && page.orders > 0 && (
          <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            This page already has {page.orders === 1 ? "an order" : `${page.orders} orders`}. Changing the gifts here won't change what was ordered.
          </div>
        )}
        {error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

        {!sources || !loaded ? (
          !error && <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : gifts.length === 0 ? (
          <div className="text-sm text-muted-foreground">The holiday gift pages aren't set up in this workspace.</div>
        ) : (
          <div className="space-y-5">
            {GIFT_TIERS.map((t) => {
              const tierGifts = gifts.filter((g) => g.tier === t.id);
              if (tierGifts.length === 0) return null;
              return (
                <div key={t.id}>
                  <div className="mb-2 text-sm font-semibold">{t.label}</div>
                  <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
                    {tierGifts.map((g) => {
                      const on = picked.includes(g.key);
                      const full = !on && picked.length >= MAX_PICKED_GIFTS;
                      return (
                        <button key={g.key} type="button" disabled={full} aria-pressed={on} onClick={() => toggle(g.key)}
                          className={cn("relative rounded-xl border p-3 text-left transition-colors disabled:opacity-40", on ? "border-foreground ring-1 ring-foreground" : "hover:border-foreground/40")}>
                          <span className={cn("absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full border", on ? "border-foreground bg-foreground text-background" : "bg-background")}>{on && <Check className="h-3 w-3" />}</span>
                          <div className="mb-2 flex h-20 items-center justify-center overflow-hidden rounded-md bg-muted/50">
                            {g.imageUrl ? <img src={g.imageUrl} alt="" className="max-h-full max-w-full object-contain" /> : <Gift className="h-6 w-6 text-muted-foreground" />}
                          </div>
                          <div className="text-sm font-medium leading-snug">{g.name}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="text-muted-foreground">{pickedGifts.length} selected{pickedGifts.length >= MAX_PICKED_GIFTS ? " (the most one page shows)" : ""}</span>
              {pickedTiers.length > 1 && (
                <label className="flex items-center gap-2">Page look based on
                  <Select value={baseTier} onValueChange={(v) => setBaseOverride(v as GiftTierId)}>
                    <SelectTrigger className="h-8 w-40"><SelectValue /></SelectTrigger>
                    <SelectContent>{pickedTiers.map((t) => <SelectItem key={t.id} value={t.id}>{t.label} page</SelectItem>)}</SelectContent>
                  </Select>
                </label>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              This rebuilds the page's top section, gift cards and claim form from the designed gift pages, so text edited by hand in those sections is reset. Your note, the recipient and the link stay as they are.
            </p>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={() => void save()} disabled={saving || !loaded || !sources || pickedGifts.length === 0 || unchanged} className="gap-1.5">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}Save gifts
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
