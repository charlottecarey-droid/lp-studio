import { useCallback, useEffect, useState } from "react";
import { ArrowRightLeft, HandHeart, Loader2, Plus, Send, Trophy } from "lucide-react";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type TierId = "premium" | "mid" | "swag";
type Kind = "offer" | "request";
interface Post { id: number; kind: Kind; repEmail: string; repName: string; tier: TierId; qty: number; remaining: number; note: string; createdAt: string; mine: boolean }
interface Balance { tier: TierId; left: number }
interface ToThank { giverEmail: string; giverName: string; gifts: Partial<Record<TierId, number>> }
interface LeaderRow { name: string; pagesSent: number; claimed: number; rate: number; me: boolean }
interface Leaderboard { top: LeaderRow[]; myRank: number | null; mine: LeaderRow | null; ranked: number; minPages: number }
interface ExchangeData { me: string; sheetProblems?: string[]; balances: Balance[]; posts: Post[]; reps?: Array<{ email: string; name: string }>; toThank?: ToThank[]; leaderboard?: Leaderboard; mostClaimed?: Leaderboard }
type FormKind = Kind | "give";

const LABELS: Record<TierId, string> = { premium: "Premium", mid: "Mid-value", swag: "Swag" };

const giftList = (gifts: Partial<Record<TierId, number>>) =>
  (Object.keys(LABELS) as TierId[]).filter((t) => gifts[t]).map((t) => `${gifts[t]} ${LABELS[t]}`).join(" and ");
const pct = (r: number) => `${Math.round(r * 100)}%`;

function ago(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return mins <= 1 ? "just now" : `${mins}m ago`;
  const h = Math.round(mins / 60);
  return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}

/**
 * "Holiday trading post: up for grabs & requests" on the Sales Console gifting page. Reps put gifts
 * from their loot up for grabs or ask for gifts; each Claim / Give moves ONE
 * gift and the post counts down. Always acts as the signed-in rep. Calls
 * `onChange` after any move so the loot card refreshes.
 */
export function GiftExchangeSection({ onChange }: { onChange?: () => void }) {
  const [data, setData] = useState<ExchangeData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | "post" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [thanking, setThanking] = useState<{ giverEmail: string; message: string } | null>(null);
  const [form, setForm] = useState<{ kind: FormKind; tier: TierId; qty: string; note: string; toEmail: string } | null>(null);

  const load = useCallback(() => {
    fetch("/api/lp/gifts/exchange")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: ExchangeData | null) => setData(d))
      .catch(() => setData(null));
  }, []);
  useEffect(() => { load(); }, [load]);

  const call = async (key: number | "post", url: string, init: RequestInit): Promise<false | Record<string, unknown>> => {
    setBusy(key); setError(null); setNotice(null);
    try {
      const r = await fetch(url, { ...init, headers: { "Content-Type": "application/json" } });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) { setError(body?.error || "That didn't work. Try again."); return false; }
      return (body ?? {}) as Record<string, unknown>;
    } catch {
      setError("That didn't work. Try again."); return false;
    } finally {
      setBusy(null); load(); onChange?.();
    }
  };

  if (!data) return null;
  const left = (tier: TierId) => data.balances.find((b) => b.tier === tier)?.left ?? 0;

  const submit = async () => {
    if (!form) return;
    if (form.kind === "give") {
      const ok = await call("post", "/api/lp/gifts/exchange/send", { method: "POST", body: JSON.stringify({ toEmail: form.toEmail, tier: form.tier, qty: Number(form.qty), note: form.note }) });
      if (ok) setForm(null);
      return;
    }
    const res = await call("post", "/api/lp/gifts/exchange/posts", { method: "POST", body: JSON.stringify({ kind: form.kind, tier: form.tier, qty: Number(form.qty), note: form.note }) });
    if (!res) return;
    const filled = (res.filled as Array<{ name: string; qty: number }> | undefined) ?? [];
    const posted = Number(res.posted ?? 0);
    if (form.kind === "request" && filled.length) {
      const got = filled.reduce((n, f) => n + f.qty, 0);
      setNotice(`🎁 Got ${got} ${LABELS[form.tier]} from the pile (from ${filled.map((f) => f.name).join(", ")}).${posted ? ` Posted a request for ${posted} more.` : ""}`);
    }
    setForm(null);
  };

  // While putting gifts up for grabs: reps already hunting for this kind of gift.
  const hunters = form?.kind === "offer" ? data.posts.filter((p) => p.kind === "request" && !p.mine && p.tier === form.tier).slice(0, 2) : [];
  const mineOffered = (tier: TierId) => data.posts.filter((p) => p.mine && p.kind === "offer" && p.tier === tier).reduce((n, p) => n + p.remaining, 0);
  const free = (Object.keys(LABELS) as TierId[]).map((t) => ({ tier: t, qty: Math.max(0, left(t) - mineOffered(t)) })).filter((f) => f.qty > 0);
  const dropAll = async () => {
    const list = free.map((f) => `${f.qty} ${LABELS[f.tier]}`).join(", ");
    if (!window.confirm(`Drop all your free gifts in the pile (${list})? Other reps can claim them right away. You can remove a post later.`)) return;
    const ok = await call("post", "/api/lp/gifts/exchange/drop-all", { method: "POST", body: JSON.stringify({ note: form?.note ?? "" }) });
    if (ok) { setForm(null); setNotice(`🎁 Dropped ${list} in the pile. Thanks for sharing!`); }
  };

  return (
    <div className="space-y-4">
    <Card className="p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold"><ArrowRightLeft className="h-4 w-4" />Holiday trading post: up for grabs &amp; requests</div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setForm({ kind: "give", tier: "mid", qty: "1", note: "", toEmail: "" })}><Send className="h-3.5 w-3.5" />Give to a rep</Button>
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setForm({ kind: "offer", tier: "mid", qty: "1", note: "", toEmail: "" })}><HandHeart className="h-3.5 w-3.5" />Put gifts up for grabs</Button>
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setForm({ kind: "request", tier: "mid", qty: "1", note: "", toEmail: "" })}><Plus className="h-3.5 w-3.5" />Request gifts</Button>
        </div>
      </div>

      {(data.toThank ?? []).length > 0 && (
        <div className="mb-3 space-y-2 rounded-lg border border-amber-200 bg-amber-50/60 p-3">
          {(data.toThank ?? []).map((t) => (
            <div key={t.giverEmail} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>🎉 <span className="font-medium">{t.giverName}</span> gave you {giftList(t.gifts)}</span>
              {thanking?.giverEmail === t.giverEmail ? (
                <div className="flex flex-1 items-center gap-2 sm:max-w-md">
                  <Input value={thanking.message} onChange={(e) => setThanking({ ...thanking, message: e.target.value })} maxLength={200} className="h-8 flex-1" autoFocus />
                  <Button size="sm" disabled={busy === "post" || !thanking.message.trim()} onClick={async () => {
                    const ok = await call("post", "/api/lp/gifts/exchange/thanks", { method: "POST", body: JSON.stringify(thanking) });
                    if (ok) setThanking(null);
                  }}>Send</Button>
                </div>
              ) : (
                <Button size="sm" variant="outline" onClick={() => setThanking({ giverEmail: t.giverEmail, message: "Thank you! 🙏" })}>Say thanks</Button>
              )}
            </div>
          ))}
        </div>
      )}

      <p className="mb-3 text-xs text-muted-foreground">Have gifts you won't use? Give them to a rep or put them up for grabs. Need more? Ask the other reps here.</p>

      {form && (
        <div className="mb-3 space-y-2 rounded-lg border bg-muted/30 p-3">
          <div className="text-xs font-medium">{form.kind === "give" ? "Give gifts from your loot to a rep" : form.kind === "offer" ? "Put gifts from your loot up for grabs" : "Ask other reps for gifts"}</div>
          <div className="flex flex-wrap items-center gap-2">
            {form.kind === "give" && (
              <Select value={form.toEmail} onValueChange={(v) => setForm({ ...form, toEmail: v })}>
                <SelectTrigger className="h-8 w-56"><SelectValue placeholder="Choose a rep" /></SelectTrigger>
                <SelectContent>{(data.reps ?? []).map((r) => <SelectItem key={r.email} value={r.email}>{r.name || r.email}</SelectItem>)}</SelectContent>
              </Select>
            )}
            <Input type="number" min={1} max={50} value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} className="h-8 w-20" aria-label="How many" />
            <Select value={form.tier} onValueChange={(v) => setForm({ ...form, tier: v as TierId })}>
              <SelectTrigger className="h-8 w-44"><SelectValue /></SelectTrigger>
              <SelectContent>{(Object.keys(LABELS) as TierId[]).map((t) => <SelectItem key={t} value={t}>{LABELS[t]}{form.kind !== "request" ? ` (${left(t)} left)` : ""}</SelectItem>)}</SelectContent>
            </Select>
            <Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Note (optional), e.g. which account" className="h-8 min-w-[12rem] flex-1" maxLength={280} />
          </div>
          <div className="flex gap-2">
            <Button size="sm" onClick={submit} disabled={busy === "post" || (form.kind === "give" && !form.toEmail)} className="gap-1.5">{busy === "post" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{form.kind === "give" ? "Give" : "Post"}</Button>
            <Button size="sm" variant="ghost" onClick={() => { setForm(null); setError(null); }}>Cancel</Button>
          </div>
          {hunters.map((h) => {
            const n = Math.max(1, Math.min(Number(form.qty) || 1, h.remaining, left(h.tier)));
            return (
              <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-xs">
                <span>🎯 <span className="font-medium">{h.repName || h.repEmail}</span> is hunting for {h.remaining} {LABELS[h.tier]}. Give to them instead?</span>
                <Button size="sm" variant="outline" disabled={busy === h.id || left(h.tier) < 1} onClick={async () => {
                  const ok = await call(h.id, `/api/lp/gifts/exchange/posts/${h.id}/act`, { method: "POST", body: JSON.stringify({ qty: n }) });
                  if (ok) setForm(null);
                }}>Give {n}</Button>
              </div>
            );
          })}
          {form.kind === "offer" && free.length > 0 && (
            <div className="border-t pt-2 text-xs text-muted-foreground">
              Done gifting?{" "}
              <button type="button" className="font-medium text-foreground underline underline-offset-4" disabled={busy === "post"} onClick={dropAll}>
                Drop all my gifts in the pile
              </button>{" "}({free.map((f) => `${f.qty} ${LABELS[f.tier]}`).join(", ")})
            </div>
          )}
        </div>
      )}

      {notice && <div className="mb-3 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{notice}</div>}
      {error && <div className="mb-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">{error}</div>}

      {data.posts.length === 0 ? (
        <p className="text-xs text-muted-foreground">Nothing on the board yet.</p>
      ) : (
        <ul className="divide-y">
          {data.posts.map((p) => {
            const who = p.mine ? "You" : p.repName || p.repEmail;
            const what = `${p.qty} ${LABELS[p.tier]}`;
            const cantGive = p.kind === "request" && !p.mine && left(p.tier) < 1;
            return (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0 text-sm">
                  {p.kind === "offer"
                    ? <>🎁 <span className="font-medium">{who}</span> dropped <span className="font-medium">{what}</span> in the pile</>
                    : <>🎯 <span className="font-medium">{who}</span> {p.mine ? "are" : "is"} hunting for <span className="font-medium">{what}</span></>}
                  {p.remaining < p.qty && <span className="text-muted-foreground"> · {p.remaining} {p.kind === "offer" ? "left" : "still needed"}</span>}
                  <div className="text-xs text-muted-foreground">{p.note ? `“${p.note}” · ` : ""}{ago(p.createdAt)}</div>
                </div>
                {p.mine ? (
                  <Button size="sm" variant="ghost" disabled={busy === p.id} onClick={() => call(p.id, `/api/lp/gifts/exchange/posts/${p.id}`, { method: "DELETE" })}>Remove</Button>
                ) : (
                  <Button size="sm" variant={p.kind === "offer" ? "default" : "outline"} disabled={busy === p.id || cantGive} title={cantGive ? `You have no ${LABELS[p.tier]} gifts left to give` : undefined}
                    onClick={() => call(p.id, `/api/lp/gifts/exchange/posts/${p.id}/act`, { method: "POST" })} className="gap-1.5">
                    {busy === p.id && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {p.kind === "offer" ? "Claim 1" : "Give 1"}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-3 text-[11px] text-muted-foreground">You're trading as {data.me}. Claim 1 and Give 1 on a post each move one gift.</p>
    </Card>
    {(data.leaderboard || data.mostClaimed) && (
      <div className="grid gap-4 md:grid-cols-2">
        {!!data.sheetProblems?.length && <p className="text-xs text-red-700 md:col-span-2">Leaderboards are paused: the gifting sheet isn't connected (see the note above).</p>}
        {data.mostClaimed && <ClaimLeaderboard board={data.mostClaimed} mode="count" />}
        {data.leaderboard && <ClaimLeaderboard board={data.leaderboard} mode="rate" />}
      </div>
    )}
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
