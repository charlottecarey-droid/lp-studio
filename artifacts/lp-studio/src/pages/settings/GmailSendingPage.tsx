/**
 * Settings → Gmail — a member connects their own Google account so LP Studio
 * can send page emails (gift pages first) from their Gmail. Personal, like the
 * Claude tab: every member sets up their own.
 *
 * It is the same Google connection hubs use for calendars, with one optional
 * extra permission ("Send email"). Server: routes/lp/googleConnect.ts.
 */
import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { CheckCircle2, Loader2, Mail } from "lucide-react";
import { SettingsSectionHeader } from "@/pages/settings/SettingsUi";
import { useGoogleMail } from "@/lib/google-mail";

const OUTCOME: Record<string, string> = {
  declined: "Google wasn't connected: the request was cancelled.",
  missing_access: "Google wasn't connected: the calendar and docs permissions need to stay ticked along with Send email.",
  failed: "Google couldn't be connected. Try again.",
};

export function GmailSendingContent() {
  const { data, isLoading, refetch } = useGoogleMail();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  /** Just back from Google: checked once the status has loaded, to say whether sending was allowed. */
  const [justConnected, setJustConnected] = useState(false);

  // Back from Google's consent screen: say how it went, then tidy the address bar.
  useEffect(() => {
    const u = new URL(window.location.href);
    const outcome = u.searchParams.get("google");
    if (!outcome) return;
    if (outcome === "connected") setJustConnected(true);
    else setErr(OUTCOME[outcome] ?? OUTCOME.failed);
    u.searchParams.delete("google");
    window.history.replaceState(null, "", u.toString());
  }, []);
  useEffect(() => {
    if (!justConnected || !data) return;
    setJustConnected(false);
    if (data.canSendMail) setNote("Gmail is connected. You can now send gift pages from LP Studio.");
    else setErr("Google connected, but Send email wasn't allowed. Connect again and keep Send email ticked.");
  }, [justConnected, data]);

  const connect = async () => {
    setBusy(true); setErr(""); setNote("");
    const r = await fetch(`/api/lp/google/auth-url?mail=1&returnTo=${encodeURIComponent("/settings/gmail")}`).catch(() => null);
    const j = r ? ((await r.json().catch(() => ({}))) as { url?: string; error?: string }) : {};
    if (r?.ok && j.url) window.location.href = j.url;
    else { setErr(j.error ?? "Could not start the Google connection."); setBusy(false); }
  };
  const disconnect = async () => {
    setBusy(true); setErr(""); setNote("");
    const r = await fetch("/api/lp/google/connection", { method: "DELETE" }).catch(() => null);
    if (r?.ok) setNote("Google disconnected. Workspaces that were reading your calendar through it have stopped too.");
    else setErr("Could not disconnect Google.");
    setBusy(false);
    await refetch();
  };

  const conn = data?.connection?.status === "connected" ? data.connection : null;
  return (
    <div className="space-y-4" data-testid="settings-gmail">
      <SettingsSectionHeader title="Send from your Gmail" description="Connect your Google account to send gift pages straight from LP Studio. Emails go from your own address, land in your Sent folder, and replies come back to you." />
      <Card className="p-5">
        {isLoading ? <Skeleton className="h-10 w-full" /> : !data?.configured ? (
          <p className="text-sm text-muted-foreground">Google isn't set up on this workspace yet. Ask an admin.</p>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex min-w-0 items-start gap-3">
              {data.canSendMail ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" /> : <Mail className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />}
              <div className="min-w-0">
                <div className="text-sm font-medium">{data.canSendMail ? "Sending is on" : conn ? "Connected, but sending is off" : "Not connected"}</div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {data.canSendMail ? `Emails go from ${conn?.googleEmail}.`
                    : conn ? `${conn.googleEmail} is connected for calendars only. Connect again and keep Send email ticked.`
                    : data.connection?.lastError ?? "LP Studio can only send email you ask it to. It can't read your inbox."}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 gap-2">
              {!data.canSendMail && <Button onClick={connect} disabled={busy} className="gap-1.5" data-testid="gmail-connect">{busy && <Loader2 className="h-4 w-4 animate-spin" />}{conn ? "Turn on sending" : "Connect Google"}</Button>}
              {conn && <Button variant="outline" onClick={disconnect} disabled={busy}>Disconnect</Button>}
            </div>
          </div>
        )}
      </Card>
      {note && <p className="text-sm text-emerald-700">{note}</p>}
      {err && <p className="text-sm text-destructive">{err}</p>}
      <p className="text-xs text-muted-foreground">Google will also ask for read-only calendar and docs access, which partner workspaces use. Once connected, a Send button appears on your gift pages.</p>
    </div>
  );
}
