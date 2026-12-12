import { useEffect, useState } from "react";
import { Trophy } from "lucide-react";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";

interface LeaderRow { name: string; pagesSent: number; claimed: number; rate: number; me: boolean }
interface Leaderboard { top: LeaderRow[]; myRank: number | null; mine: LeaderRow | null; ranked: number; minPages: number }
interface Boards { leaderboard?: Leaderboard; mostClaimed?: Leaderboard }

const pct = (r: number) => `${Math.round(r * 100)}%`;

/**
 * "Most gifts claimed" and "Best claim rate" side by side on the Trade gifts
 * tab (GET /lp/gifts/leaderboard, built from LP Studio's own pages and
 * claims). Loads on its own and says so when it can't, rather than vanishing.
 */
export function GiftLeaderboards({ version = 0 }: { version?: number }) {
  const [data, setData] = useState<Boards | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/lp/gifts/leaderboard")
      .then(async (r) => {
        if (cancelled) return;
        if (r.ok) { setData((await r.json()) as Boards); setError(null); return; }
        setError(((await r.json().catch(() => null)) as { error?: string } | null)?.error || "Couldn't load the leaderboards.");
      })
      .catch(() => { if (!cancelled) setError("Couldn't load the leaderboards."); });
    return () => { cancelled = true; };
  }, [version]);

  if (error) return <Card className="p-4 text-sm text-red-700">{error} Try refreshing the page.</Card>;
  if (!data) return null;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {data.mostClaimed && <ClaimLeaderboard board={data.mostClaimed} mode="count" />}
      {data.leaderboard && <ClaimLeaderboard board={data.leaderboard} mode="rate" />}
    </div>
  );
}

/** Most gifts claimed (quantity) or claim rate (quality), side by side on the Trade gifts tab. */
function ClaimLeaderboard({ board, mode }: { board: Leaderboard; mode: "count" | "rate" }) {
  const medal = (i: number) => ["🥇", "🥈", "🥉"][i] ?? `${i + 1}`;
  const rate = mode === "rate";
  const score = (r: LeaderRow) => (rate ? pct(r.rate) : String(r.claimed));
  const detail = (r: LeaderRow) => (rate ? `${r.claimed} of ${r.pagesSent}` : `${r.pagesSent} sent`);
  return (
    <Card className="p-4 sm:p-5">
      <div className="mb-1 flex items-center gap-2 text-sm font-semibold"><Trophy className="h-4 w-4" />{rate ? "Best claim rate" : "Most gifts claimed"}</div>
      <p className="mb-3 text-xs text-muted-foreground">
        {rate ? `Share of each rep's gift pages that recipients claimed. You're ranked once you've sent ${board.minPages} pages.` : "How many recipients claimed a gift from each rep's pages."}
      </p>
      {board.top.length === 0 ? (
        <p className="text-xs text-muted-foreground">{rate ? "No one's on the board yet." : "No gifts claimed yet. Be the first."}</p>
      ) : (
        <ol className="space-y-1">
          {board.top.map((r, i) => (
            <li key={`${r.name}-${i}`} className={cn("flex items-center gap-3 rounded-md px-2 py-1.5 text-sm", r.me && "bg-muted font-medium")}>
              <span className="w-6 shrink-0 text-center tabular-nums">{medal(i)}</span>
              <span className="min-w-0 flex-1 truncate">{r.me ? `${r.name} (you)` : r.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{detail(r)}</span>
              <span className="w-10 shrink-0 text-right font-semibold tabular-nums">{score(r)}</span>
            </li>
          ))}
        </ol>
      )}
      {board.mine && board.myRank && board.myRank > board.top.length && (
        <p className="mt-2 text-xs text-muted-foreground">You're #{board.myRank} of {board.ranked} with {score(board.mine)}.</p>
      )}
      {!board.mine && board.top.length > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">{rate ? `Send ${board.minPages} gift pages to get ranked.` : "Get your first gift claimed to get on the board."}</p>
      )}
    </Card>
  );
}
