import { useEffect, useRef, useState } from "react";
import { Copy, Highlighter, Trash2 } from "lucide-react";
import { REPORT_ICON_BTN } from "./ReportToolbar";
import { isEmail, liveNotes, type ReaderIdentity, type ReportNote } from "@/lib/report-notes";

const SWATCH: Record<ReportNote["c"], string> = { lime: "#C7E738", sky: "#78C4FF", rose: "#FF8FBE" };

interface Props {
  notes: ReportNote[];
  identity: ReaderIdentity | null;
  /** "synced" when the notes are saved to the reader's email on our servers. */
  sync: "local" | "synced" | "saving";
  onOpen: (n: ReportNote) => void;
  onDelete: (n: ReportNote) => void;
  onCopy: () => void;
  onIdentify: (email: string) => void;
}

/** "My notes": the reader's highlights and notes for this report, by page. */
export function ReportNotesPanel(p: Props) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const list = liveNotes(p.notes).sort((a, b) => a.p - b.p || a.at - b.at);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button type="button" className={REPORT_ICON_BTN} aria-expanded={open} aria-haspopup="true" aria-label="My highlights and notes" title="My highlights and notes" onClick={() => setOpen((o) => !o)}>
        <Highlighter className="h-[18px] w-[18px]" />
        {list.length > 0 && <span className="absolute -right-0.5 -top-0.5 min-w-[16px] rounded-full bg-[#C7E738] px-1 py-[3px] text-center text-[10px] font-semibold leading-none text-[#040C09] tabular-nums">{list.length}</span>}
      </button>
      {open && (
        <div className="absolute right-0 top-[calc(100%+8px)] z-40 flex max-h-[min(72vh,600px)] w-[min(400px,calc(100vw-28px))] flex-col overflow-hidden rounded-md bg-[#FAF8F3] text-[#040C09] shadow-2xl">
          <div className="border-b border-[#040C09]/10 px-4 pb-3 pt-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-[.14em] text-[#040C09]/55">My highlights &amp; notes</p>
            <p className="mt-1 text-[12.5px] leading-snug text-[#040C09]/65">
              {p.identity
                ? p.sync === "synced" || p.sync === "saving"
                  ? `Saved to ${p.identity.email}${p.sync === "saving" ? "…" : ""}. They'll be here on any device you open the report with that email.`
                  : `Saved for ${p.identity.email} on this device.`
                : "Select any text in the report to highlight it or add a note."}
            </p>
          </div>

          <div className="min-h-0 flex-1 overflow-auto p-2">
            {list.length === 0 ? (
              <div className="px-3 py-6 text-center text-[13px] text-[#040C09]/60">
                <Highlighter className="mx-auto mb-2 h-5 w-5 text-[#003A30]" />
                Nothing yet. Select a sentence on any page, then pick a color or add a note.
              </div>
            ) : (
              list.map((n) => (
                <div key={n.id} className="group flex items-start gap-2 rounded px-2.5 py-2 hover:bg-[#003A30]/[.07]">
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      p.onOpen(n);
                    }}
                    className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                  >
                    <span className="mt-1 h-3 w-3 shrink-0 rounded-full" style={{ background: SWATCH[n.c] }} aria-hidden />
                    <span className="min-w-0">
                      <span className="block text-[11px] font-semibold uppercase tracking-[.1em] text-[#040C09]/50">Page {n.p}</span>
                      <span className="mt-0.5 line-clamp-3 block text-[13.5px] leading-snug">&ldquo;{n.text.replace(/\s+/g, " ").trim()}&rdquo;</span>
                      {n.note.trim() && <span className="mt-1 line-clamp-3 block border-l-2 border-[#003A30]/30 pl-2 text-[12.5px] leading-snug text-[#040C09]/70">{n.note}</span>}
                    </span>
                  </button>
                  <button type="button" onClick={() => p.onDelete(n)} className="mt-0.5 rounded p-1 text-[#040C09]/35 hover:bg-[#8F184B]/10 hover:text-[#8F184B]" aria-label="Delete highlight" title="Delete">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>

          {!p.identity && (
            <form
              className="flex gap-2 border-t border-[#040C09]/10 px-4 py-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (isEmail(email)) p.onIdentify(email);
              }}
            >
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Your work email, to keep your notes"
                className="min-w-0 flex-1 rounded border border-[#040C09]/20 bg-white px-2.5 py-2 text-[13px] outline-none focus:border-[#003A30]"
              />
              <button type="submit" className="rounded bg-[#003A30] px-3 py-2 text-[13px] font-semibold text-[#FAF8F3] hover:bg-[#0B4A3D]">
                Save
              </button>
            </form>
          )}

          {list.length > 0 && (
            <div className="flex justify-end border-t border-[#040C09]/10 px-3 py-2">
              <button type="button" onClick={p.onCopy} className="inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-[12.5px] font-semibold text-[#003A30] hover:bg-[#003A30]/10">
                <Copy className="h-3.5 w-3.5" /> Copy all
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
