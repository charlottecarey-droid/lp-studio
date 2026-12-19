import { useCallback, useEffect, useState } from "react";
import { Loader2, Package } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type TierId = "premium" | "mid" | "swag";
interface StockGift { name: string; tier: TierId; ordered: number; claimed: number; left: number }

const LABELS: Record<TierId, string> = { premium: "Premium", mid: "Mid-value", swag: "Swag" };

/**
 * Admins only: every gift with how many were ordered, claimed and are left,
 * and a box to add more when extra stock is bought (POST /lp/gifts/stock).
 * The number is written to the gifting sheet's Inventory tab, which stays the
 * one place quantities live. Calls `onChange` after a change so the cards
 * above refresh.
 */
export function GiftStockCard({ show, onChange }: { show: boolean; onChange?: () => void }) {
  const [gifts, setGifts] = useState<StockGift[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [add, setAdd] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(() => {
    fetch("/api/lp/gifts/stock")
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) { setProblem(body?.error || "Couldn't load gift stock."); return; }
        setGifts((body.gifts ?? []) as StockGift[]); setProblem(body.problem ?? null);
      })
      .catch(() => setProblem("Couldn't load gift stock."));
  }, []);
  useEffect(() => { if (show) load(); }, [show, load]);

  if (!show) return null;

  const restock = async (g: StockGift) => {
    const n = Number(add[g.name]);
    setBusy(g.name); setError(null); setNotice(null);
    try {
      const r = await fetch("/api/lp/gifts/stock", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ gift: g.name, add: n }) });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) { setError(body?.error || "Couldn't change that. Try again."); return; }
      setAdd((a) => ({ ...a, [g.name]: "" }));
      setNotice(`${g.name}: ${n > 0 ? `added ${n}` : `took away ${-n}`}, now ${body.ordered} ordered. Saved to the gifting sheet.`);
      load(); onChange?.();
    } catch {
      setError("Couldn't change that. Try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="space-y-3 border-dashed p-4 sm:p-5">
      <div className="flex items-center gap-2 text-sm font-semibold"><Package className="h-4 w-4" />Gift stock <span className="text-xs font-normal text-muted-foreground">(admins only)</span></div>
      <p className="text-xs leading-relaxed text-muted-foreground">Bought more of a gift? Type how many and choose Add. It's saved to the Ordered column on the gifting sheet's Inventory tab, and a sold-out gift opens up again within a minute. Use a minus number to take some away.</p>
      {problem && <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">{problem}</div>}
      {notice && <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{notice}</div>}
      {error && <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">{error}</div>}
      {!gifts && !problem && <div className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />Loading stock</div>}
      {(Object.keys(LABELS) as TierId[]).map((tier) => {
        const rows = (gifts ?? []).filter((g) => g.tier === tier);
        if (!rows.length) return null;
        return (
          <div key={tier}>
            <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{LABELS[tier]}</div>
            <ul className="divide-y rounded-lg border">
              {rows.map((g) => {
                const n = Number(add[g.name]);
                const ok = Number.isInteger(n) && n !== 0 && g.ordered + n >= 0;
                return (
                  <li key={g.name} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0 text-sm">
                      <div className="truncate font-medium">{g.name}</div>
                      <div className={cn("text-xs tabular-nums text-muted-foreground", g.left === 0 && "text-red-700")}>
                        {g.left === 0 ? "Sold out" : `${g.left} left`} · {g.claimed} claimed of {g.ordered}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Input type="number" step={1} value={add[g.name] ?? ""} onChange={(e) => setAdd((a) => ({ ...a, [g.name]: e.target.value }))} placeholder="+20" className="h-8 w-20" aria-label={`How many ${g.name} to add`} />
                      <Button size="sm" variant="outline" disabled={!ok || busy === g.name} onClick={() => restock(g)} className="gap-1.5">{busy === g.name && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Add</Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </Card>
  );
}
