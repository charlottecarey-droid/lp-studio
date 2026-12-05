/**
 * The hub's content, edited on the hub's own page: which sections show and in
 * what order, the team's own Overview sections, the onboarding checklist, the
 * rollout phases, the marketing programs, the kit's items, and the events and
 * meeting notes typed in by hand.
 *
 * The fields are the page builder's own, one part at a time. Each card keeps a
 * draft of just its part and saves just that part, so nothing else on the hub
 * is touched.
 */
import { lazy, Suspense, useContext, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import type { RoomWorkspaceBlockProps } from "@/blocks/BlockRoomWorkspace";
import type { RoomContentPart } from "@/pages/builder/property-panels/RoomWorkspacePanel";
import { UnsavedSettings } from "./RoomAccountSettings";

const RoomWorkspacePanel = lazy(() => import("@/pages/builder/property-panels/RoomWorkspacePanel").then((m) => ({ default: m.RoomWorkspacePanel })));

type Props = RoomWorkspaceBlockProps;
type Key = keyof Props & string;

/** What each part saves. */
export const ROOM_CONTENT_PART_KEYS: Record<RoomContentPart, Key[]> = {
  sections: ["hiddenModules", "moduleOrder"],
  extras: ["overviewExtras", "overviewOrder"],
  checklist: ["onboarding"],
  phases: ["phases"],
  marketing: ["marketing"],
  assets: ["assets"],
  calendar: ["calendar"],
  meetings: ["meetings"],
};

export const roomContentKey = (pageId: number) => ["room-content", pageId] as const;

/** Just this part of the hub, as stored. */
export function pickContent(props: Partial<Props>, keys: readonly Key[]): Partial<Props> {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (props[k] !== undefined) out[k] = props[k];
  return out as Partial<Props>;
}

export function useRoomContent(pageId: number, enabled = true) {
  return useQuery<Props>({
    queryKey: roomContentKey(pageId),
    enabled,
    queryFn: async () => {
      const r = await fetch(`/api/lp/partner-rooms/${pageId}/content`);
      const j = (await r.json().catch(() => ({}))) as { props?: Props; error?: string };
      if (!r.ok || !j.props) throw new Error(j.error ?? "Could not load");
      return j.props;
    },
  });
}

export function RoomContentEditor({ pageId, part, name }: { pageId: number; part: RoomContentPart; /** The section of the hub page this reports unsaved changes under. */ name: string }) {
  const qc = useQueryClient();
  const { data: stored, isLoading, error } = useRoomContent(pageId);
  const keys = ROOM_CONTENT_PART_KEYS[part];
  // The draft holds only this part, and only once something here has been changed.
  const [draft, setDraft] = useState<Partial<Props> | null>(null);
  const base = useRef("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const storedKey = stored ? JSON.stringify(pickContent(stored, keys)) : "";
  const changed = draft !== null && JSON.stringify(pickContent(draft, keys)) !== base.current;
  // Changed somewhere else (the builder, another card) since this draft began: saving would undo that.
  const stale = changed && storedKey !== base.current;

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

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (error || !stored) return <p className="text-sm text-destructive" role="alert">Could not load this section. Reload the page to try again.</p>;

  const shown = { ...stored, ...(draft ?? {}) } as Props;
  const onChange = (next: Props) => {
    if (draft === null) base.current = storedKey;
    setNote("");
    setDraft(pickContent(next, keys));
  };
  const discard = () => {
    setDraft(null);
    setErr("");
  };
  const save = async () => {
    if (!draft) return;
    setBusy(true);
    setErr("");
    try {
      // A part that was emptied still has to be sent, so every key goes, blank where there is nothing.
      const patch: Record<string, unknown> = {};
      for (const k of keys) if (draft[k] !== undefined) patch[k] = draft[k];
      const r = await fetch(`/api/lp/partner-rooms/${pageId}/content`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ patch }) });
      const j = (await r.json().catch(() => ({}))) as { props?: Props; error?: string };
      if (!r.ok || !j.props) setErr(j.error ?? "Could not save");
      else {
        qc.setQueryData(roomContentKey(pageId), j.props);
        setDraft(null);
        setNote("Saved");
        await qc.invalidateQueries({ queryKey: ["page-room", pageId] });
      }
    } catch {
      setErr("Could not save");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3" data-room-content={part}>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <RoomWorkspacePanel props={shown} onChange={onChange} part={part} />
      </Suspense>
      <div className={`flex flex-wrap items-center gap-2 py-2 ${changed ? "sticky bottom-0 z-10 -mx-3 border-t bg-background px-3" : ""}`} data-room-content-save>
        <Button size="sm" variant="brand" disabled={busy || !changed || stale} onClick={save}>{busy ? "Saving…" : "Save changes"}</Button>
        {changed && !busy && <Button size="sm" variant="ghost" onClick={discard}>Discard</Button>}
        {stale && <span className="text-sm text-destructive" role="alert">This was changed somewhere else since you started. Discard to load the latest, then make your change again.</span>}
        {changed && !busy && !err && !stale && <span className="text-xs text-muted-foreground">You have unsaved changes.</span>}
        {note && !changed && <span className="text-sm text-muted-foreground">{note}</span>}
        {err && <span className="text-sm text-destructive" role="alert">{err}</span>}
      </div>
    </div>
  );
}
