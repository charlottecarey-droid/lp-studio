/**
 * Validation for report reader notes (shared shape with
 * artifacts/lp-studio/src/lib/report-notes.ts). Anything malformed is dropped,
 * text is clipped and the list is capped, so a reader's row stays small.
 */
export interface ReportNoteRecord {
  id: string;
  p: number;
  text: string;
  pre: string;
  c: "lime" | "sky" | "rose";
  note: string;
  at: number;
  del?: true;
}

export const REPORT_NOTES_MAX = 400;
const COLORS = new Set(["lime", "sky", "rose"]);

export function sanitizeReportNotes(raw: unknown): ReportNoteRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: ReportNoteRecord[] = [];
  const seen = new Set<string>();
  for (const x of raw) {
    if (!x || typeof x !== "object") continue;
    const o = x as Record<string, unknown>;
    const id = typeof o.id === "string" ? o.id.slice(0, 40) : "";
    const p = Number(o.p);
    const text = typeof o.text === "string" ? o.text.slice(0, 2000) : "";
    if (!id || seen.has(id) || !Number.isInteger(p) || p < 0 || p > 5000) continue;
    const del = o.del === true;
    if (!del && !text.trim()) continue;
    seen.add(id);
    out.push({
      id,
      p,
      text: del ? "" : text,
      pre: !del && typeof o.pre === "string" ? o.pre.slice(-64) : "",
      c: typeof o.c === "string" && COLORS.has(o.c) ? (o.c as ReportNoteRecord["c"]) : "lime",
      note: !del && typeof o.note === "string" ? o.note.slice(0, 4000) : "",
      at: Number.isFinite(Number(o.at)) ? Math.round(Number(o.at)) : 0,
      ...(del ? { del: true as const } : {}),
    });
    if (out.length >= REPORT_NOTES_MAX) break;
  }
  return out;
}

/** Union by id; the newer edit (or delete) of the same note wins. */
export function mergeReportNotes(a: ReportNoteRecord[], b: ReportNoteRecord[]): ReportNoteRecord[] {
  const byId = new Map<string, ReportNoteRecord>();
  for (const n of [...a, ...b]) {
    const cur = byId.get(n.id);
    if (!cur || n.at >= cur.at) byId.set(n.id, n);
  }
  return [...byId.values()].slice(-REPORT_NOTES_MAX);
}
