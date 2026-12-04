import { ChevronRight, Copy, Mail, Send, SquarePen } from "lucide-react";
import type { ComposeTarget } from "@/components/sales/EmailPreviewModal";

/**
 * "How to send these": what each button on a gift page row does, plus the
 * opt-in that adds the Outreach columns to the CSV. Shared by the wizard's
 * results screen and the My gift pages tab so the two never describe the same
 * buttons differently.
 */
export function GiftSendHelp({ mailClient, showSend, csvLabel, outreachFields, onOutreachFields, progress }: {
  mailClient: ComposeTarget;
  /** The row has a Send button (the rep connected Gmail with sending on). */
  showSend: boolean;
  /** What the CSV button on this screen is called. */
  csvLabel: string;
  outreachFields: boolean;
  onOutreachFields: (on: boolean) => void;
  /** Shown after the Outreach explanation while previews are still being made. */
  progress?: string;
}) {
  const gmail = mailClient === "gmail";
  return (
    <div className="rounded-xl border bg-muted/40 px-4 py-3.5">
      <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">How to send these</div>
      <ul className="mt-2.5 space-y-2 text-sm leading-relaxed text-muted-foreground">
        <li className="flex gap-2.5"><Copy className="mt-1 h-3.5 w-3.5 shrink-0" /><span><span className="font-medium text-foreground">Email preview</span> copies a clickable screenshot of the page that you can paste into your email (⌘V). Clicking the screenshot opens their private link.</span></li>
        <li className="flex gap-2.5">{gmail ? <Send className="mt-1 h-3.5 w-3.5 shrink-0" /> : <SquarePen className="mt-1 h-3.5 w-3.5 shrink-0" />}<span><span className="font-medium text-foreground">{gmail ? "Open in Gmail" : "Open in email"}</span> opens a new email in {gmail ? "Gmail" : "your email app"} addressed to the recipient, ready for you to paste the preview into.</span></li>
        {showSend && <li className="flex gap-2.5"><Mail className="mt-1 h-3.5 w-3.5 shrink-0" /><span><span className="font-medium text-foreground">Send button</span> emails the page from your own Gmail, right here. You can edit the message before it goes.</span></li>}
      </ul>
      <details className="group mt-3 border-t pt-3 text-sm text-muted-foreground" open={outreachFields || undefined}>
        <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs font-medium uppercase tracking-wider hover:text-foreground [&::-webkit-details-marker]:hidden"><ChevronRight className="h-3.5 w-3.5 transition-transform group-open:rotate-90" />Sending with Outreach</summary>
        <label className="mt-2.5 flex cursor-pointer items-start gap-2.5 leading-relaxed">
          <input type="checkbox" checked={outreachFields} onChange={(e) => onOutreachFields(e.target.checked)} className="mt-1 h-3.5 w-3.5 shrink-0 accent-foreground" />
          <span><span className="font-medium text-foreground">Add Outreach fields to the CSV.</span> {csvLabel} then includes <span className="font-mono text-xs">preview_image</span> and <span className="font-mono text-xs">email_html</span> columns that carry the preview into Outreach.{progress ? ` ${progress}` : ""}</span>
        </label>
        <ol className="ml-6 mt-2 list-decimal space-y-1 pl-4 leading-relaxed">
          <li>Tick the box above, then use {csvLabel}.</li>
          <li>Import the CSV into Outreach and map <span className="font-mono text-xs">email_html</span> (and <span className="font-mono text-xs">preview_image</span>, if you want the picture on its own) to prospect custom fields.</li>
          <li>Put that custom field in your sequence email. Each prospect gets their own page picture, linked to their private page.</li>
        </ol>
      </details>
    </div>
  );
}
