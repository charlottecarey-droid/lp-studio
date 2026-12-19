import { useEffect, useState } from "react";
import { Gift } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { GiftSheetProblems } from "./GiftSheetProblems";

type TierId = "premium" | "mid" | "swag";
interface TierRow { tier: TierId; allocated: number; redeemed: number; received: number; given: number; left: number }
export interface GiftAllocation {
  email: string;
  configured: boolean;
  /** Why the gifting sheet can't be read; empty when it's fine. */
  sheetProblems?: string[];
  /** What LP Studio is using in place of the sheet, if anything. */
  sheetBackup?: string[];
  linksSent: number;
  allocated?: boolean;
  name?: string;
  tiers?: TierRow[];
  thanks?: Array<{ from: string; message: string; at: string }>;
  /** True while gifts are one shared pile (no per-rep allocations); then `pile` and `mine` are set instead of `tiers`. */
  shared?: boolean;
  pile?: Array<{ tier: TierId; ordered: number; claimed: number; left: number }>;
  mine?: Array<{ tier: TierId; claimed: number }>;
}

const LABELS: Record<TierId, string> = { premium: "Premium", mid: "Mid-value", swag: "Swag" };

/**
 * The signed-in rep's holiday gift allocation, read from the gifting sheet's
 * Allocations tab plus rep-to-rep transfers (GET /lp/gifts/my-allocation).
 * "Left" counts down as their recipients claim gifts, not as links go out, so
 * reps can send more links than they have gifts. Renders nothing until an allocation sheet is set up.
 * While the shared pile is on (an admin setting) it shows what's left for
 * everyone instead: no allocations, first come, first served.
 */
export function GiftAllocationCard({ version = 0, onTrade }: { version?: number; onTrade?: () => void }) {
  const [data, setData] = useState<GiftAllocation | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/lp/gifts/my-allocation")
      .then(async (r) => {
        if (cancelled) return;
        if (r.ok) { setData((await r.json()) as GiftAllocation); setError(null); return; }
        setError(((await r.json().catch(() => null)) as { error?: string } | null)?.error || "Couldn't load your gift allocation.");
      })
      .catch(() => { if (!cancelled) setError("Couldn't load your gift allocation."); });
    return () => { cancelled = true; };
  }, [version]);

  if (error && !data) return <Card className="p-4 text-sm text-red-700">{error} Try refreshing the page.</Card>;

  // The sheet has a problem and nothing (sheet or backup) gave allocations: say why instead of showing nothing.
  if (data?.sheetProblems?.length && (!data.sheetBackup?.length || !data.configured)) return <GiftSheetProblems problems={data.sheetProblems} backup={data.configured ? data.sheetBackup : undefined} />;
  if (!data || !data.configured) return null;
  const note = <GiftSheetProblems problems={data.sheetProblems} backup={data.sheetBackup} />;

  if (data.shared) {
    const mine = (tier: TierId) => data.mine?.find((m) => m.tier === tier)?.claimed ?? 0;
    return (
      <div className="space-y-3">
        {note}
        <Card className="p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Gift className="h-4 w-4" />
              The shared pile
            </div>
            <div className="text-xs text-muted-foreground">{data.linksSent} gift page{data.linksSent === 1 ? "" : "s"} sent</div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            {(data.pile ?? []).map((t) => (
              <div key={t.tier} className="rounded-lg border p-3">
                <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{LABELS[t.tier]}</div>
                <div className={cn("mt-1 text-2xl font-semibold tabular-nums", t.left <= 0 && "text-muted-foreground")}>
                  {t.left}
                  <span className="ml-1 text-sm font-normal text-muted-foreground">left</span>
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  of {t.ordered} · {mine(t.tier)} claimed from your pages
                </div>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
            All gifts are in one pile for every rep now: first come, first served. A gift is taken when your recipient claims it, not when you send the link.
          </p>
        </Card>
      </div>
    );
  }

  if (!data.allocated) {
    return (
      <div className="space-y-3">
        {note}
        <Card className="flex items-center gap-3 p-4 text-sm text-muted-foreground">
          <Gift className="h-4 w-4 shrink-0" />
          <span>You ({data.email}) don't have a gift allocation yet. Ask marketing to add you to the gifting sheet.</span>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-3">
    {note}
    <Card className="p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Gift className="h-4 w-4" />
          Your loot
        </div>
        <div className="text-xs text-muted-foreground">{data.linksSent} gift page{data.linksSent === 1 ? "" : "s"} sent</div>
      </div>
      <div className="grid grid-cols-3 gap-3">
        {(data.tiers ?? []).map((t) => (
          <div key={t.tier} className="rounded-lg border p-3">
            <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{LABELS[t.tier]}</div>
            <div className={cn("mt-1 text-2xl font-semibold tabular-nums", t.left <= 0 && "text-muted-foreground")}>
              {Math.max(t.left, 0)}
              <span className="ml-1 text-sm font-normal text-muted-foreground">left</span>
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              {t.allocated} allocated · {t.redeemed} claimed
              {t.received ? ` · +${t.received} received` : ""}
              {t.given ? ` · −${t.given} given` : ""}
              {t.left < 0 ? ` · ${-t.left} over` : ""}
            </div>
          </div>
        ))}
      </div>
      {(data.thanks ?? []).length > 0 && (
        <div className="mt-3 space-y-1 rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 text-xs">
          {(data.thanks ?? []).map((t, i) => (
            <div key={i}>🙏 <span className="font-medium">{t.from}</span>: “{t.message}”</div>
          ))}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs leading-relaxed text-muted-foreground">
        <p>A gift only counts once your recipient claims it, so you can send more links than you have gifts left.</p>
        {onTrade && (
          <button type="button" onClick={onTrade} className="font-medium text-foreground underline-offset-4 hover:underline">
            Need more gifts or have extras? Trade with other reps →
          </button>
        )}
      </div>
    </Card>
    </div>
  );
}
