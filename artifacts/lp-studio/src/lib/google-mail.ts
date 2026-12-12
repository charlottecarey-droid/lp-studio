/**
 * The signed-in member's own Google connection, as far as sending email goes.
 * Sending from Gmail is set up in Settings → Gmail; surfaces that offer a Send
 * button show it only when `canSendMail` is true.
 * Server: artifacts/api-server/src/routes/lp/googleConnect.ts.
 */
import { useQuery } from "@tanstack/react-query";

export interface GoogleMailStatus {
  /** Google is set up on this server at all. */
  configured: boolean;
  connection: { googleEmail: string; status: string; lastError: string | null } | null;
  /** Connected AND the member allowed "Send email". */
  canSendMail: boolean;
  /** Also allowed LP Studio to save drafts in their Gmail. */
  canDraftMail: boolean;
}

export function useGoogleMail() {
  return useQuery({
    queryKey: ["google-connection"],
    queryFn: async (): Promise<GoogleMailStatus> => {
      const r = await fetch("/api/lp/google/status");
      if (!r.ok) throw new Error("status");
      const j = (await r.json()) as Partial<GoogleMailStatus>;
      return { configured: !!j.configured, connection: j.connection ?? null, canSendMail: !!j.canSendMail, canDraftMail: !!j.canDraftMail, ...j } as GoogleMailStatus;
    },
    staleTime: 60_000,
  });
}

export interface PageEmailInput {
  pageId: number;
  to: string;
  subject: string;
  message: string;
  pageUrl: string;
  imageUrl: string;
  linkLabel: string;
}

/** Send one page email from the member's Gmail. Resolves to an error message, or null when it went out. */
export async function sendPageEmail(input: PageEmailInput): Promise<string | null> {
  try {
    const r = await fetch("/api/lp/google/send-page-email", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
    if (r.ok) return null;
    const j = (await r.json().catch(() => ({}))) as { error?: string };
    return j.error ?? "Couldn't send the email. Try again.";
  } catch {
    return "Couldn't reach LP Studio. Check your connection and try again.";
  }
}

/** Send a drafted email to a contact (their address on file) from the member's Gmail, as rich text; with a hotlink, the page link line becomes the picture + link card. Resolves to an error message, or null when it went out. */
export async function sendDraftEmail(input: { contactId: number; subject: string; body: string; hotlinkId?: number | null; imageUrl?: string; linkLabel?: string }): Promise<string | null> {
  try {
    const r = await fetch("/api/lp/google/send-draft-email", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
    if (r.ok) return null;
    const j = (await r.json().catch(() => ({}))) as { error?: string };
    return j.error ?? "Couldn't send the email. Try again.";
  } catch {
    return "Couldn't reach LP Studio. Check your connection and try again.";
  }
}

export type SaveDraftResult = { ok: true; openUrl: string } | { ok: false; error: string; needsDrafts: boolean };

/** Leave the drafted email, unsent, in the member's Gmail Drafts. */
export async function saveDraftEmail(input: { contactId: number; subject: string; body: string; hotlinkId?: number | null; imageUrl?: string; linkLabel?: string }): Promise<SaveDraftResult> {
  try {
    const r = await fetch("/api/lp/google/save-draft-email", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
    const j = (await r.json().catch(() => ({}))) as { error?: string; needsDrafts?: boolean; openUrl?: string };
    if (r.ok) return { ok: true, openUrl: j.openUrl ?? "https://mail.google.com/mail/#drafts" };
    return { ok: false, error: j.error ?? "Couldn't save the draft. Try again.", needsDrafts: !!j.needsDrafts };
  } catch {
    return { ok: false, error: "Couldn't reach LP Studio. Check your connection and try again.", needsDrafts: false };
  }
}

/** Send the member to Google to add the drafts permission, returning to the page they are on. */
export async function allowGmailDrafts(): Promise<string | null> {
  const returnTo = window.location.pathname + window.location.search;
  const r = await fetch(`/api/lp/google/auth-url?mail=1&drafts=1&returnTo=${encodeURIComponent(returnTo)}`).catch(() => null);
  const j = r ? ((await r.json().catch(() => ({}))) as { url?: string; error?: string }) : {};
  if (!r?.ok || !j.url) return j.error ?? "Couldn't start the Google connection.";
  window.location.href = j.url;
  return null;
}
