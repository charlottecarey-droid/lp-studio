/**
 * Shared bits for the two AI Draft Email surfaces (the Draft Email page and
 * the contact/account modal): the "Send from Gmail" button and the one-line
 * summary of what research found and whether the email used it.
 */
import { useEffect, useState } from "react";
import { Check, Loader2, Send, X } from "lucide-react";
import { sendDraftEmail, useGoogleMail } from "@/lib/google-mail";

function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ""); }
  catch { return url; }
}

/** What research turned up and whether the email is actually personalized with it. */
export function researchSummary(r: {
  researchUsed: boolean;
  sourceCount: number;
  hookSource: string | null;
  personalization: string | null;
}): string {
  const found = r.researchUsed || r.sourceCount > 0;
  const count = r.sourceCount > 0 ? ` · ${r.sourceCount} source${r.sourceCount !== 1 ? "s" : ""} found` : "";
  if (r.personalization) return `Personalized with: ${r.personalization}${count}`;
  if (r.hookSource && r.hookSource !== "pain point") return `Hook sourced from ${hostOf(r.hookSource)}${count}`;
  if (found) return `Research found, but nothing specific enough to use — written from a role-based pain point${count}`;
  return "No research found — written from a role-based pain point";
}

/**
 * Sends the draft straight from the member's connected Gmail. Renders nothing
 * unless Google is connected with "Send email" allowed. Asks once before
 * sending, since a sent email can't be taken back.
 */
export function GmailSendButton({ contactId, toEmail, getSubject, getBody, size = "md" }: {
  contactId: number;
  toEmail: string;
  getSubject: () => string;
  getBody: () => string;
  size?: "sm" | "md";
}) {
  const { data } = useGoogleMail();
  const [state, setState] = useState<"idle" | "confirm" | "sending" | "sent">("idle");
  const [error, setError] = useState("");

  // A new draft or a different contact starts over.
  useEffect(() => { setState("idle"); setError(""); }, [contactId]);

  if (!data?.canSendMail) return null;

  const pad = size === "sm" ? "px-3 py-2 text-[12px]" : "px-4 py-2 text-sm";
  const icon = size === "sm" ? "w-3.5 h-3.5" : "w-4 h-4";
  const base = `inline-flex items-center gap-2 font-semibold rounded-lg transition-colors ${pad}`;

  async function send() {
    setState("sending");
    setError("");
    const err = await sendDraftEmail({ contactId, subject: getSubject(), body: getBody() });
    if (err) { setError(err); setState("idle"); return; }
    setState("sent");
  }

  if (state === "sent") {
    return (
      <span className={`${base} border border-green-300 bg-green-50 text-green-800`}>
        <Check className={icon} />
        Sent to {toEmail}
      </span>
    );
  }

  if (state === "confirm" || state === "sending") {
    return (
      <span className="inline-flex items-center gap-2">
        <button onClick={send} disabled={state === "sending"} className={`${base} bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-60`}>
          {state === "sending" ? <Loader2 className={`${icon} animate-spin`} /> : <Send className={icon} />}
          {state === "sending" ? "Sending…" : `Send to ${toEmail}?`}
        </button>
        {state === "confirm" && (
          <button onClick={() => setState("idle")} title="Cancel" className={`${base} border border-border bg-card text-foreground hover:bg-muted/50`}>
            <X className={icon} />
          </button>
        )}
      </span>
    );
  }

  return (
    <span className="inline-flex flex-col gap-1">
      <button
        onClick={() => setState("confirm")}
        title={`Send now from ${data.connection?.googleEmail ?? "your Gmail"}`}
        className={`${base} bg-primary text-primary-foreground hover:opacity-90`}
      >
        <Send className={icon} />
        Send from Gmail
      </button>
      {error && <span className="text-[11px] text-destructive max-w-[280px]">{error}</span>}
    </span>
  );
}
