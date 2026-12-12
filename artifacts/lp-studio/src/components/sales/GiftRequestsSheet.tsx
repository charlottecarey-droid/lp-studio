import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, ExternalLink, Loader2, RefreshCw, Sheet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { GiftAudience, GiftTierId } from "@/lib/gift-wizard";

const API = "/api/lp/programmatic/gift-requests";
const TIERS: Array<{ id: GiftTierId; label: string }> = [{ id: "premium", label: "Premium" }, { id: "mid", label: "Mid" }, { id: "swag", label: "Swag" }];

interface Run { at: string; created: number; linked: number; flagged: number; waiting: number; sent?: number; notSent?: number; problems: string[] }
interface Setup {
  enabled: boolean; sheetUrl: string; tabs: string[]; defaultTier: GiftTierId; perRun: number; perDay: number; sendEnabled: boolean; sendPerRun: number; sendPerDay: number; shareWith: string | null;
  presets: Record<GiftTierId, { gifts: string[]; savedBy: string | null; savedAt: string } | null>;
  lastRun: Run | null;
}

const when = (iso: string): string => { const d = new Date(iso); return Number.isFinite(d.getTime()) ? d.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : ""; };
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

function runLine(r: Run): string {
  const parts = [plural(r.created, "page") + " made"];
  if (r.linked) parts.push(`${plural(r.linked, "row")} already had a page`);
  if (r.flagged) parts.push(`${plural(r.flagged, "row")} need fixing (see the sheet's LP Studio status column)`);
  if (r.sent) parts.push(`${plural(r.sent, "email")} sent`);
  if (r.notSent) parts.push(`${plural(r.notSent, "email")} not sent (see the sheet's Email sent column)`);
  if (r.waiting) parts.push(`${r.waiting} waiting for the next check`);
  return parts.join(" · ");
}

/**
 * Gift requests from a Google Sheet: link the reps' sheet, save which gifts
 * each tier gets (from what the wizard is showing), and LP Studio makes a page
 * for every row marked "Create page?", writes the link back and (when
 * switched on) emails rows marked "Approved to send?". Workspace admins only.
 */
export function GiftRequestsSheet({ tier, templateId, giftNames, propsFor }: {
  /** The tier the wizard is building from. */
  tier: GiftTierId;
  templateId: number | null;
  giftNames: string[];
  /** The wizard's gift design for an audience, as it stands now. */
  propsFor: (audience: GiftAudience) => unknown;
}) {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const take = (s: Setup) => { setSetup(s); setUrl(s.sheetUrl); };
  useEffect(() => {
    fetch(API).then((r) => (r.ok ? r.json() : null)).then((s: Setup | null) => { if (s) take(s); }).catch(() => {});
  }, []);

  const call = async (what: string, path: string, method: "PUT" | "POST", body?: unknown) => {
    setBusy(what); setError(null);
    try {
      const r = await fetch(API + path, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      const data = (await r.json().catch(() => null)) as (Setup & { error?: string }) | null;
      if (!r.ok || !data) { setError(data?.error || "That didn't work. Try again."); return; }
      take(data);
    } catch {
      setError("That didn't work. Try again.");
    } finally {
      setBusy(null);
    }
  };

  if (!setup) return null;
  const tierLabel = TIERS.find((t) => t.id === tier)?.label ?? tier;
  const ready = TIERS.filter((t) => setup.presets[t.id]);
  const run = setup.lastRun;

  return (
    <Card className="p-4 text-sm space-y-3">
      <div>
        <div className="font-medium flex items-center gap-1.5"><Sheet className="w-4 h-4" />Requests from a Google Sheet</div>
        <p className="mt-1 text-xs text-muted-foreground">Reps set "Create page?" to Yes on the shared sheet. Every 5 minutes LP Studio makes a published gift page for each of those rows and writes the link on the row. It never makes a second page for the same email. Emailing the link is a separate switch below.</p>
      </div>

      <div className="space-y-1.5">
        <div className="text-xs font-medium">1. Link the sheet</div>
        <div className="flex gap-2">
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Paste the Google Sheets link" className="h-8 text-xs" />
          <Button size="sm" variant="outline" disabled={busy !== null || url.trim() === setup.sheetUrl} onClick={() => call("link", "", "PUT", { sheetUrl: url })}>{busy === "link" && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}Save</Button>
          {setup.sheetUrl && <Button size="sm" variant="ghost" asChild><a href={setup.sheetUrl} target="_blank" rel="noreferrer"><ExternalLink className="w-3.5 h-3.5" /></a></Button>}
        </div>
        {setup.shareWith
          ? <p className="text-xs text-muted-foreground">Share the sheet with <span className="font-mono select-all">{setup.shareWith}</span> as an Editor. LP Studio reads the {setup.tabs.map((t) => `"${t}"`).join(" and ")} tab{setup.tabs.length === 1 ? "" : "s"} and only writes four columns it adds on the right: LP Studio status, Gift link, Page created and Email sent.</p>
          : <p className="text-xs text-amber-700">Google Sheets isn't connected for this workspace yet (Settings → Integrations).</p>}
      </div>

      <div className="space-y-1.5">
        <div className="text-xs font-medium">2. Save the gifts for each tier</div>
        <ul className="text-xs space-y-0.5">
          {TIERS.map((t) => {
            const p = setup.presets[t.id];
            return <li key={t.id} className="flex items-start gap-1.5">{p ? <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0 text-green-600" /> : <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-amber-600" />}<span><span className="font-medium">{t.label}:</span> {p ? `${p.gifts.join(", ") || "saved"} (saved ${when(p.savedAt)}${p.savedBy ? ` by ${p.savedBy}` : ""})` : "not saved yet, so rows asking for this tier wait"}</span></li>;
          })}
        </ul>
        <Button size="sm" variant="outline" disabled={busy !== null || !templateId || giftNames.length === 0}
          onClick={() => call("preset", `/presets/${tier}`, "PUT", { templateId, customer: propsFor("customer"), prospect: propsFor("prospect"), gifts: giftNames })}>
          {busy === "preset" && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}Use the gifts and style above for {tierLabel} requests
        </Button>
        <p className="text-xs text-muted-foreground">Saves what the wizard is showing now ({giftNames.join(", ") || "no gifts picked"}; the layout and envelope from the Style step). Pick another tier's gifts in step 1 and save again to set that tier.</p>
        <label className="flex items-center gap-2 text-xs">
          Rows with no gift tier get
          <select className="h-7 rounded border bg-background px-1.5 text-xs" value={setup.defaultTier} disabled={busy !== null} onChange={(e) => call("tier", "", "PUT", { defaultTier: e.target.value })}>
            {TIERS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </label>
      </div>

      <div className="space-y-1.5">
        <div className="text-xs font-medium">3. Switch it on</div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={setup.enabled} disabled={busy !== null || !setup.sheetUrl} onChange={(e) => call("toggle", "", "PUT", { enabled: e.target.checked })} />
            Check the sheet every 5 minutes
          </label>
          <Button size="sm" variant="outline" className="gap-1.5" disabled={busy !== null || !setup.sheetUrl || ready.length === 0} onClick={() => call("run", "/run", "POST")}>
            {busy === "run" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}Check now
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">Up to {setup.perRun} pages per check and {setup.perDay} a day.</p>
        <label className="flex items-start gap-2 text-xs">
          <input type="checkbox" className="mt-0.5" checked={setup.sendEnabled} disabled={busy !== null || !setup.sheetUrl}
            onChange={(e) => { if (!e.target.checked || window.confirm("Turn on emailing? From the next check, every row with a gift link and \"Approved to send?\" = Yes is emailed its gift link.")) void call("send", "", "PUT", { sendEnabled: e.target.checked }); }} />
          <span>Email the gift link to rows where "Approved to send?" is Yes. It goes from the rep's own Gmail when they've connected it with sending on (Settings → Gmail); otherwise from this workspace's sending address under the rep's name, with replies going to the rep. The wording comes from the sheet's "Email templates" tab. Up to {setup.sendPerRun} emails per check and {setup.sendPerDay} a day.</span>
        </label>
        {run && <p className="text-xs">Last check {when(run.at)}: {runLine(run)}</p>}
        {run?.problems.map((p, i) => <p key={i} className="text-xs text-red-700 flex items-start gap-1.5"><AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />{p}</p>)}
        {error && <p className="text-xs text-red-700">{error}</p>}
      </div>
    </Card>
  );
}
