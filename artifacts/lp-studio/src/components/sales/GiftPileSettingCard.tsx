import { useState } from "react";
import { Layers, Loader2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface GiftPileSetting { enabled: boolean; startsAt: string | null; active: boolean; canEdit: boolean; updatedBy?: string; updatedAt?: string }

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * Admins only: switch holiday gifts from per-rep allocations to one shared
 * pile (first come, first served), right away or from a date and time, and
 * back again (PUT /lp/gifts/pile-setting). Renders nothing for everyone else.
 */
export function GiftPileSettingCard({ setting, onSaved }: { setting: GiftPileSetting | null; onSaved: (s: GiftPileSetting) => void }) {
  const [at, setAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!setting?.canEdit) return null;

  const save = async (body: { enabled: boolean; startsAt?: string | null }) => {
    setBusy(true); setError(null);
    try {
      const r = await fetch("/api/lp/gifts/pile-setting", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) { setError(out?.error || "Couldn't save that. Try again."); return; }
      onSaved(out as GiftPileSetting); setAt("");
    } catch {
      setError("Couldn't save that. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const onNow = () => {
    if (window.confirm("Put every gift in one shared pile now? Reps stop seeing their own allocations, and trading closes. You can switch back.")) void save({ enabled: true });
  };
  const atDate = at ? new Date(at) : null;
  const atOk = !!atDate && !Number.isNaN(atDate.getTime()) && atDate.getTime() > Date.now();
  const scheduled = setting.enabled && !setting.active && setting.startsAt;

  return (
    <Card className="space-y-3 border-dashed p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold"><Layers className="h-4 w-4" />Shared pile <span className="text-xs font-normal text-muted-foreground">(admins only)</span></div>
        <span className="text-xs text-muted-foreground">
          {setting.active ? "On" : scheduled ? `Opens ${when(setting.startsAt!)}` : "Off"}
        </span>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {setting.active
          ? "Every gift left is in one pile for all reps: first come, first served. Per-rep allocations and trading are off."
          : scheduled
            ? `Reps keep their own allocations until ${when(setting.startsAt!)}. Then every gift left goes in one pile: first come, first served.`
            : "Each rep has their own allocation. Switch this on to put every gift left in one pile for all reps: first come, first served."}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {setting.active ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => save({ enabled: false })} className="gap-1.5">{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Go back to allocations</Button>
        ) : (
          <>
            <Button size="sm" disabled={busy} onClick={onNow} className="gap-1.5">{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Switch on now</Button>
            <span className="text-xs text-muted-foreground">or at</span>
            <Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} className="h-8 w-56" aria-label="Date and time to switch on (your time zone)" />
            <Button size="sm" variant="outline" disabled={busy || !atOk} onClick={() => save({ enabled: true, startsAt: atDate!.toISOString() })}>{scheduled ? "Change time" : "Schedule"}</Button>
            {scheduled && <Button size="sm" variant="ghost" disabled={busy} onClick={() => save({ enabled: false })}>Cancel</Button>}
          </>
        )}
      </div>
      {error && <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">{error}</div>}
      {setting.updatedBy && setting.updatedAt && <p className="text-[11px] text-muted-foreground">Last changed by {setting.updatedBy}, {when(setting.updatedAt)}.</p>}
    </Card>
  );
}
