import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, ExternalLink, Loader2, RefreshCw, Sheet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useAuth } from "@/context/AuthContext";
import { useBrandConfig } from "@/context/BrandConfigContext";
import { allGifts, buildGiftProps, composeSource, giftBrandOf, type GiftAudience, type GiftLayoutChoice, type GiftSourceBlocks, type GiftTierId } from "@/lib/gift-wizard";

const API = "/api/lp/programmatic/gift-requests";
const TIERS: Array<{ id: GiftTierId; label: string }> = [{ id: "premium", label: "Premium" }, { id: "mid", label: "Mid" }, { id: "swag", label: "Swag" }];

interface Run { at: string; created: number; linked: number; flagged: number; waiting: number; sent?: number; notSent?: number; pushed?: number; problems: string[] }
interface Setup {
  enabled: boolean; sheetUrl: string; tabs: string[]; defaultTier: GiftTierId; perRun: number; dayLimit: number; repDayLimit: number; sendVia: SendVia; sendPerRun: number; marketo: MarketoTarget; marketoConnected: boolean; shareWith: string | null;
  presets: Record<GiftTierId, { gifts: string[]; savedBy: string | null; savedAt: string } | null>;
  lastRun: Run | null;
}

type SendVia = "off" | "email" | "marketo";
interface MarketoTarget { listId: string; linkField: string; repNameField: string; repEmailField: string; tierField: string }
const NO_MARKETO: MarketoTarget = { listId: "", linkField: "", repNameField: "", repEmailField: "", tierField: "" };
const MARKETO_FIELDS: Array<[keyof MarketoTarget, string, string]> = [
  ["listId", "Static list ID", "e.g. 1042"],
  ["linkField", "Field for the gift link", "e.g. holidayGiftLink"],
  ["repNameField", "Field for the rep's name (optional)", ""],
  ["repEmailField", "Field for the rep's email (optional)", ""],
  ["tierField", "Field for the gift tier (optional)", ""],
];
const SEND_CONFIRM: Record<SendVia, string> = {
  off: "",
  email: "Email from LP Studio? From the next check, every row with a gift link and \"Approved to send?\" = Yes is emailed its gift link, including rows approved earlier.",
  marketo: "Push to Marketo? From the next check, every row with a gift link and \"Approved to send?\" = Yes is added to the Marketo list, including rows approved earlier. Any Marketo campaign triggered by that list will email them.",
};
const when = (iso: string): string => { const d = new Date(iso); return Number.isFinite(d.getTime()) ? d.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : ""; };
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

function runLine(r: Run): string {
  const parts = [plural(r.created, "page") + " made"];
  if (r.linked) parts.push(`${plural(r.linked, "row")} already had a page`);
  if (r.flagged) parts.push(`${plural(r.flagged, "row")} need fixing (see the sheet's LP Studio status column)`);
  if (r.sent) parts.push(`${plural(r.sent, "email")} sent`);
  if (r.pushed) parts.push(`${plural(r.pushed, "person", "people")} added to the Marketo list`);
  if (r.notSent) parts.push(`${plural(r.notSent, "row")} not sent (see the sheet's Email sent column)`);
  if (r.waiting) parts.push(`${r.waiting} waiting for the next check`);
  return parts.join(" · ");
}

type GiftSources = Partial<Record<GiftTierId, { pageId: number; title: string; blocks: GiftSourceBlocks }>>;

/**
 * Gift requests from a Google Sheet (workspace admins only): link the reps'
 * sheet, save which gifts each tier gets, and LP Studio makes a page for
 * every row marked "Create page?", writes the link back and (when switched
 * on) emails rows marked "Approved to send?". A button on the Gift pages tab
 * that opens the setup.
 */
export function GiftRequestsSheet() {
  const { user } = useAuth();
  if (!user?.isAdmin) return null;
  return <GiftRequestsSetup />;
}

function GiftRequestsSetup() {
  const { brand: brandConfig } = useBrandConfig();
  const giftBrand = giftBrandOf(brandConfig);
  const [open, setOpen] = useState(false);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [sources, setSources] = useState<GiftSources | null>(null);
  const [layout, setLayout] = useState<GiftLayoutChoice>("classic");
  const [envelope, setEnvelope] = useState(false);
  const [url, setUrl] = useState("");
  const [limits, setLimits] = useState({ rep: "", day: "" });
  const [mk, setMk] = useState<MarketoTarget>(NO_MARKETO);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const take = (s: Setup) => { setSetup(s); setUrl(s.sheetUrl); setLimits({ rep: String(s.repDayLimit), day: String(s.dayLimit) }); setMk({ ...NO_MARKETO, ...s.marketo }); };
  useEffect(() => {
    if (!open) return;
    fetch(API).then((r) => (r.ok ? r.json() : null)).then((s: Setup | null) => { if (s) take(s); }).catch(() => {});
    fetch("/api/lp/programmatic/gift-sources").then((r) => (r.ok ? r.json() : {})).then((d: GiftSources) => setSources(d && typeof d === "object" ? d : {})).catch(() => setSources({}));
  }, [open]);

  const call = async (what: string, path: string, method: "PUT" | "POST", body?: unknown): Promise<boolean> => {
    setBusy(what); setError(null);
    try {
      const r = await fetch(API + path, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      const data = (await r.json().catch(() => null)) as (Setup & { error?: string }) | null;
      if (!r.ok || !data) { setError(data?.error || "That didn't work. Try again."); return false; }
      take(data);
      return true;
    } catch {
      setError("That didn't work. Try again.");
      return false;
    } finally {
      setBusy(null);
    }
  };

  const gifts = allGifts(sources);
  const tiersWithGifts = TIERS.filter((t) => sources?.[t.id] && gifts.some((g) => g.tier === t.id));
  /** Every tier at once: each tier's whole set of gifts, in the look chosen here, for both audiences. */
  const saveAllTiers = async () => {
    for (const t of tiersWithGifts) {
      const picked = gifts.filter((g) => g.tier === t.id);
      const design = (audience: GiftAudience) => buildGiftProps(composeSource(sources ?? {}, picked, t.id, giftBrand), { tier: t.id, audience, layout, envelope, brand: giftBrand });
      const ok = await call("preset", `/presets/${t.id}`, "PUT", { templateId: sources![t.id]!.pageId, customer: design("customer"), prospect: design("prospect"), gifts: picked.map((g) => g.name) });
      if (!ok) return;
    }
  };

  const trigger = <DialogTrigger asChild><Button size="sm" variant="outline" className="gap-1.5"><Sheet className="h-3.5 w-3.5" />Sheet requests</Button></DialogTrigger>;
  if (!setup) return <Dialog open={open} onOpenChange={setOpen}>{trigger}<DialogContent><DialogHeader><DialogTitle>Requests from a Google Sheet</DialogTitle><DialogDescription>Loading…</DialogDescription></DialogHeader></DialogContent></Dialog>;
  const ready = TIERS.filter((t) => setup.presets[t.id]);
  const run = setup.lastRun;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger}
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto text-sm space-y-3">
        <DialogHeader>
          <DialogTitle>Requests from a Google Sheet</DialogTitle>
          <DialogDescription>Reps set "Create page?" to Yes on the shared sheet. Every 5 minutes LP Studio makes a published gift page for each of those rows and writes the link on the row. It never makes a second page for the same email. Emailing the link is a separate switch below.</DialogDescription>
        </DialogHeader>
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
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex items-center gap-1.5">Look
            <select className="h-7 rounded border bg-background px-1.5 text-xs" value={layout} onChange={(e) => setLayout(e.target.value as GiftLayoutChoice)}>
              <option value="classic">Dark</option>
              <option value="atelier">Atelier</option>
            </select>
          </label>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={envelope} onChange={(e) => setEnvelope(e.target.checked)} />Open on an envelope</label>
          <Button size="sm" variant="outline" disabled={busy !== null || tiersWithGifts.length === 0} onClick={() => void saveAllTiers()}>
            {busy === "preset" && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}Save gifts for {tiersWithGifts.length === TIERS.length ? "all three tiers" : tiersWithGifts.map((t) => t.label).join(" and ") || "each tier"}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">Saves each tier's full set of gifts as they are on its gift page now, in the look chosen here. Save again after changing a tier's gifts or to change the look.</p>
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
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span>Daily limits:</span>
          <label className="flex items-center gap-1.5"><Input type="number" min={1} max={5000} value={limits.rep} onChange={(e) => setLimits({ ...limits, rep: e.target.value })} className="h-7 w-20 text-xs" />per rep</label>
          <label className="flex items-center gap-1.5"><Input type="number" min={1} max={5000} value={limits.day} onChange={(e) => setLimits({ ...limits, day: e.target.value })} className="h-7 w-20 text-xs" />for the workspace</label>
          <Button size="sm" variant="outline" disabled={busy !== null || (limits.rep === String(setup.repDayLimit) && limits.day === String(setup.dayLimit))} onClick={() => call("limits", "", "PUT", { repDayLimit: Number(limits.rep), dayLimit: Number(limits.day) })}>{busy === "limits" && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}Save</Button>
        </div>
        <p className="text-xs text-muted-foreground">Counted over the last 24 hours, for pages and (separately) for emails. Rows over a daily limit say "Queued" on the sheet and are done automatically when there's room. Each check does up to {setup.perRun}.</p>
        <div className="space-y-1.5 text-xs">
          <label className="flex flex-wrap items-center gap-2">
            <span>When "Approved to send?" is Yes:</span>
            <select className="h-7 rounded border bg-background px-1.5 text-xs" value={setup.sendVia} disabled={busy !== null || !setup.sheetUrl}
              onChange={(e) => { const v = e.target.value as SendVia; if (v === "off" || window.confirm(SEND_CONFIRM[v])) void call("send", "", "PUT", { sendVia: v }); }}>
              <option value="off">Don't send (pages and links only)</option>
              <option value="email">Email from LP Studio</option>
              <option value="marketo">Push to Marketo</option>
            </select>
          </label>
          {setup.sendVia === "off" && <p className="text-muted-foreground">Approved rows wait. Choose a way to send and they go out on the next check.</p>}
          {setup.sendVia === "email" && <p className="text-muted-foreground">The gift link is emailed from the rep's own Gmail when they've connected it with sending on (Settings → Gmail); otherwise from this workspace's sending address under the rep's name, with replies going to the rep. The wording comes from the sheet's "Email templates" tab. The daily limits above apply to emails too.</p>}
          {setup.sendVia === "marketo" && <p className="text-muted-foreground">Each approved person is created or updated in Marketo with their gift link, then added to the static list. LP Studio sends no email: a Marketo campaign triggered by the list does. The sheet's email template and personal note aren't passed on.</p>}
          {setup.sendVia === "marketo" && !setup.marketoConnected && <p className="text-red-700 flex items-start gap-1.5"><AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />Marketo isn't connected for this workspace.</p>}
          {setup.sendVia === "marketo" && (!setup.marketo.listId || !setup.marketo.linkField) && <p className="text-amber-700 flex items-start gap-1.5"><AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />Nothing is pushed until the list ID and the gift link field are filled in below.</p>}
          <details open={setup.sendVia === "marketo"}>
            <summary className="cursor-pointer text-muted-foreground">Marketo list and fields</summary>
            <div className="mt-1.5 space-y-1.5">
              {MARKETO_FIELDS.map(([k, label, hint]) => (
                <label key={k} className="flex items-center gap-2"><span className="w-56 shrink-0">{label}</span><Input value={mk[k]} placeholder={hint} onChange={(e) => setMk({ ...mk, [k]: e.target.value })} className="h-7 text-xs" /></label>
              ))}
              <p className="text-muted-foreground">Fields are the REST API names from Marketo's field management, not the labels.</p>
              <Button size="sm" variant="outline" disabled={busy !== null || MARKETO_FIELDS.every(([k]) => mk[k].trim() === (setup.marketo?.[k] ?? ""))} onClick={() => call("marketo", "", "PUT", { marketo: mk })}>{busy === "marketo" && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}Save</Button>
            </div>
          </details>
        </div>
        {run && <p className="text-xs">Last check {when(run.at)}: {runLine(run)}</p>}
        {run?.problems.map((p, i) => <p key={i} className="text-xs text-red-700 flex items-start gap-1.5"><AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />{p}</p>)}
        {error && <p className="text-xs text-red-700">{error}</p>}
      </div>
      </DialogContent>
    </Dialog>
  );
}
