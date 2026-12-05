import { createContext, useContext, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useBrandConfig } from "@/components/BrandSwatches";
import { roomHeadlineDefault, type RoomTeamGroup } from "@/blocks/BlockRoomWorkspace";
import { RoomAccountFields, RoomTeamFields, type RoomAccountGroup, type RoomAccountProps, type RoomTeamProps } from "./RoomAccountEditor";

type Saved = { patch?: Record<string, unknown>; error?: string };

/** Lets whatever holds these sections know one has unsaved changes, so it can say so where the rep is looking. */
export const UnsavedSettings = createContext<((section: string, unsaved: boolean) => void) | null>(null);

/** Keep a draft of some settings, and save it to the hub. The same fields as the page builder, without opening it. */
function useDraft<T extends object>(name: string, pageId: number, stored: T, body: (draft: T) => Record<string, unknown>, onSaved: (patch: Record<string, unknown>) => void | Promise<void>) {
  const [draft, setDraft] = useState<T>(stored);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const key = JSON.stringify(stored);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setDraft(stored), [key]);
  const changed = JSON.stringify(draft) !== key;
  // Unsaved work is flagged to the page, and closing or reloading the browser tab asks first.
  const report = useContext(UnsavedSettings);
  useEffect(() => {
    report?.(name, changed);
    if (!changed) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      report?.(name, false);
    };
  }, [changed, name, report]);
  const save = async () => {
    setBusy(true);
    setErr("");
    setNote("");
    try {
      const r = await fetch(`/api/lp/partner-rooms/${pageId}/account`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body(draft)) });
      const j = (await r.json().catch(() => ({}))) as Saved;
      if (!r.ok || !j.patch) setErr(j.error ?? "Could not save");
      else {
        setNote("Saved");
        await onSaved(j.patch);
      }
    } catch {
      setErr("Could not save");
    } finally {
      setBusy(false);
    }
  };
  // Stays in view at the foot of the pop-up while there is something to save, so a long form never hides the button.
  const bar = (
    <div className={`flex flex-wrap items-center gap-2 py-2 ${changed ? "sticky bottom-0 z-10 -mx-3 border-t bg-background px-3" : ""}`} data-room-settings-save>
      <Button size="sm" variant="brand" disabled={busy || !changed} onClick={save}>{busy ? "Saving…" : "Save changes"}</Button>
      {changed && !busy && <Button size="sm" variant="ghost" onClick={() => setDraft(stored)}>Discard</Button>}
      {changed && !busy && !err && <span className="text-xs text-muted-foreground">You have unsaved changes.</span>}
      {note && !changed && <span className="text-sm text-muted-foreground">{note}</span>}
      {err && <span className="text-sm text-destructive" role="alert">{err}</span>}
    </div>
  );
  return { draft, setDraft, bar };
}

/** Who the hub is for, how it opens, the logos, the "Schedule" button, the kickoff date and the cover. */
export function RoomAccountSettings({ pageId, account, team, onSaved, groups, name = "account" }: { /** Only these parts of the form (the hub page shows each under its own section). */ groups?: RoomAccountGroup[]; /** The section this copy reports unsaved changes under. */ name?: string; pageId: number; account: Partial<RoomAccountProps>; team: RoomTeamGroup[]; onSaved: (patch: Record<string, unknown>) => void | Promise<void> }) {
  const brand = useBrandConfig();
  const fallback = roomHeadlineDefault(brand?.brandName);
  // A headline left as the default is stored blank, so it keeps following the brand name.
  const { draft, setDraft, bar } = useDraft(name, pageId, account, (d) => ({ account: { ...d, headline: (d.headline ?? "").trim() === fallback ? "" : (d.headline ?? "") } }), onSaved);
  return (
    <section className="max-w-2xl space-y-3" data-room-account-settings>
      <RoomAccountFields groups={groups} props={draft} update={(patch) => setDraft((d) => ({ ...d, ...patch }))} team={team} brandName={brand?.brandName} note="The social graphics, one-pager and media kit follow these logo sizes. After you save, they are remade the next time the launch files are opened." />
      {bar}
    </section>
  );
}

/** The named people on both sides. */
export function RoomTeamSettings({ pageId, team, onSaved }: { pageId: number; team: RoomTeamProps; onSaved: (patch: Record<string, unknown>) => void | Promise<void> }) {
  const { draft, setDraft, bar } = useDraft("team", pageId, team, (d) => ({ team: d }), onSaved);
  return (
    <section className="max-w-2xl space-y-3" data-room-team-settings>
      <RoomTeamFields props={draft} update={(patch) => setDraft((d) => ({ ...d, ...patch }))} pageId={pageId} />
      {bar}
    </section>
  );
}

/** What the folded "Team" row says while closed. */
export function teamHint(team: RoomTeamGroup[]): string {
  const parts = team.map((g) => `${g.title || "Group"}: ${(g.members ?? []).length}${g.hidden ? " (hidden)" : ""}`);
  return parts.join(" · ") || "Nobody added yet";
}

/** What the folded "Account" row says while closed: who it is for and when it kicked off. */
export function accountHint(account: Partial<RoomAccountProps>): string {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(account.kickoffDate ?? "") ? new Date(`${account.kickoffDate}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "";
  return [account.partnerName, day ? `Kickoff ${day}` : "No kickoff date yet"].filter(Boolean).join(" · ");
}
