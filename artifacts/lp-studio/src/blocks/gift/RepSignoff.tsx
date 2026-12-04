import { CalendarDays } from "lucide-react";
import { InlineText } from "@/components/InlineText";
import { cn } from "@/lib/utils";

/**
 * The rep's line under a gift note's signature: their role and an optional
 * link to their own calendar (Chili Piper / Calendly /
 * any booking URL, opened in a new tab). Filled from the rep's Content
 * Library profile by the "From" picker in the note's panel, or typed by hand.
 * Renders nothing on the live page when there's no role or link. The rep's
 * headshot is not shown here: it fills the card's big photo (notePhotoOf).
 */
export function RepSignoff({
  repTitle,
  calendarText,
  calendarUrl,
  ink,
  muted,
  line,
  accent,
  isEditor,
  onTitle,
  onCalendarText,
  className,
}: {
  repTitle?: string;
  /** Unused; kept so existing callers compile. */
  signature?: string;
  calendarText?: string;
  calendarUrl?: string;
  ink: string;
  muted: string;
  line: string;
  accent: string;
  isEditor: boolean;
  onTitle?: (v: string) => void;
  onCalendarText?: (v: string) => void;
  className?: string;
}) {
  const hasCalendar = !!(calendarUrl && calendarUrl.trim());
  const show = !!(repTitle || hasCalendar) || isEditor;
  if (!show) return null;
  const label = calendarText || "Grab time on my calendar";
  return (
    <div data-gift-rep="true" className={cn("flex flex-col gap-4", className)}>
      {(repTitle || isEditor) && (
        <div className="flex items-center gap-3">
          {(repTitle || isEditor) && (
            <span className="text-[11px] font-medium uppercase tracking-[0.22em]" style={{ color: muted }}>
              <InlineText as="span" value={repTitle ?? ""} onUpdate={onTitle} />
            </span>
          )}
        </div>
      )}
      {(hasCalendar || isEditor) && (
        <a
          href={hasCalendar ? calendarUrl : "#"}
          target={hasCalendar ? "_blank" : undefined}
          rel="noreferrer"
          data-gift-calendar={hasCalendar ? "true" : "false"}
          className="inline-flex items-center gap-2 self-start text-[13px] font-semibold underline-offset-4 hover:underline"
          style={{ color: ink }}
        >
          <CalendarDays className="h-4 w-4" aria-hidden style={{ color: accent }} />
          <InlineText as="span" value={label} onUpdate={onCalendarText} />
        </a>
      )}
    </div>
  );
}
