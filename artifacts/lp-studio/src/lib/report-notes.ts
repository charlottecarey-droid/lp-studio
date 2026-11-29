/**
 * Report reader highlights and notes.
 *
 * A note anchors to a passage on a report page by its exact text plus the few
 * characters before it, so it survives re-renders, view switches and text-size
 * changes. Notes belong to the reader's email: they're kept on the device under
 * that email and, when the reader passed an email gate on this site (so we hold
 * a lead id for them), synced to /api/lp/report-notes so they follow the reader
 * to other devices. Deletes are kept as tombstones so a sync can't revive them.
 */
import { readHubUnlock } from "@/blocks/hub/hub-gate";

export type ReportNoteColor = "lime" | "sky" | "rose";
export const REPORT_NOTE_COLORS: ReportNoteColor[] = ["lime", "sky", "rose"];

export interface ReportNote {
  id: string;
  /** Report page number (as printed), cover = 1. */
  p: number;
  /** The highlighted passage, exactly as it appears on the page. */
  text: string;
  /** Up to 64 characters before the passage, to tell repeats apart. */
  pre: string;
  c: ReportNoteColor;
  note: string;
  at: number;
  del?: true;
}

export const REPORT_NOTES_MAX = 400;

export function sanitizeNotes(raw: unknown): ReportNote[] {
  if (!Array.isArray(raw)) return [];
  const out: ReportNote[] = [];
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
      c: REPORT_NOTE_COLORS.includes(o.c as ReportNoteColor) ? (o.c as ReportNoteColor) : "lime",
      note: !del && typeof o.note === "string" ? o.note.slice(0, 4000) : "",
      at: Number.isFinite(Number(o.at)) ? Math.round(Number(o.at)) : 0,
      ...(del ? { del: true as const } : {}),
    });
    if (out.length >= REPORT_NOTES_MAX) break;
  }
  return out;
}

/** Union by id; the most recent edit (or delete) of each note wins. */
export function mergeNotes(a: ReportNote[], b: ReportNote[]): ReportNote[] {
  const byId = new Map<string, ReportNote>();
  for (const n of [...a, ...b]) {
    const cur = byId.get(n.id);
    if (!cur || n.at >= cur.at) byId.set(n.id, n);
  }
  return sanitizeNotes([...byId.values()].sort((x, y) => x.p - y.p || x.at - y.at));
}

export const liveNotes = (notes: ReportNote[]) => notes.filter((n) => !n.del);

// ── Who is reading ────────────────────────────────────────────────────────
export interface ReaderIdentity {
  email: string;
  leadId?: number;
}

const IDENTITY_KEY = "lp-reader-identity";

/** The email gate unlock first (it carries a lead id), then an email the reader gave us elsewhere. */
export function readReaderIdentity(): ReaderIdentity | null {
  const u = readHubUnlock();
  if (u?.email) return { email: u.email.trim().toLowerCase(), leadId: u.leadId };
  try {
    const raw = typeof window === "undefined" ? null : window.localStorage.getItem(IDENTITY_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as Partial<ReaderIdentity>;
    if (typeof o.email !== "string" || !o.email.includes("@")) return null;
    return { email: o.email.trim().toLowerCase(), leadId: typeof o.leadId === "number" ? o.leadId : undefined };
  } catch {
    return null;
  }
}

export function writeReaderIdentity(id: ReaderIdentity): void {
  try {
    const cur = readReaderIdentity();
    const leadId = id.leadId ?? (cur && cur.email === id.email.trim().toLowerCase() ? cur.leadId : undefined);
    window.localStorage.setItem(IDENTITY_KEY, JSON.stringify({ email: id.email.trim().toLowerCase(), leadId }));
  } catch {
    /* storage blocked */
  }
}

export const isEmail = (s: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.trim());

// ── Device copy ──────────────────────────────────────────────────────────
const localKey = (reportKey: string, email: string | null) => `lp-report-notes:${reportKey}:${email ?? "anon"}`;

export function loadLocalNotes(reportKey: string, email: string | null): ReportNote[] {
  try {
    const raw = window.localStorage.getItem(localKey(reportKey, email));
    return raw ? sanitizeNotes(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

export function saveLocalNotes(reportKey: string, email: string | null, notes: ReportNote[]): void {
  try {
    window.localStorage.setItem(localKey(reportKey, email), JSON.stringify(notes));
  } catch {
    /* storage full or blocked: the notes still last for this visit */
  }
}

export function clearLocalNotes(reportKey: string, email: string | null): void {
  try {
    window.localStorage.removeItem(localKey(reportKey, email));
  } catch {
    /* ignore */
  }
}

// ── Account copy (needs a lead id from an email gate) ─────────────────────
export async function fetchServerNotes(pageId: number, reportKey: string, id: ReaderIdentity): Promise<ReportNote[] | null> {
  if (!id.leadId) return null;
  const q = new URLSearchParams({ pageId: String(pageId), key: reportKey, email: id.email, leadId: String(id.leadId) });
  try {
    const r = await fetch(`/api/lp/report-notes?${q.toString()}`, { credentials: "omit" });
    if (!r.ok) return null;
    const j = (await r.json()) as { notes?: unknown };
    return sanitizeNotes(j.notes);
  } catch {
    return null;
  }
}

export async function pushServerNotes(pageId: number, reportKey: string, id: ReaderIdentity, notes: ReportNote[]): Promise<boolean> {
  if (!id.leadId) return false;
  try {
    const r = await fetch("/api/lp/report-notes", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "omit",
      body: JSON.stringify({ pageId, key: reportKey, email: id.email, leadId: id.leadId, notes }),
    });
    return r.ok;
  } catch {
    return false;
  }
}

/** Notes as plain text, for "Copy all". */
export function notesAsText(title: string, notes: ReportNote[]): string {
  const lines = [title ? `${title}: my highlights` : "My highlights", ""];
  for (const n of liveNotes(notes)) {
    lines.push(`Page ${n.p}: "${n.text.replace(/\s+/g, " ").trim()}"`);
    if (n.note.trim()) lines.push(`  Note: ${n.note.trim()}`);
    lines.push("");
  }
  return lines.join("\n").trim();
}
