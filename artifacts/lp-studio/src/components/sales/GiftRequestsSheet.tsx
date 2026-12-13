import { useEffect, useState, type ReactNode } from "react";
import { AlertCircle, CheckCircle2, ExternalLink, Loader2, RefreshCw, Sheet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useAuth } from "@/context/AuthContext";
import { useBrandConfig } from "@/context/BrandConfigContext";
import { allGifts, buildGiftProps, composeSource, giftBrandOf, type GiftAudience, type GiftLayoutChoice, type GiftSourceBlocks, type GiftTierId } from "@/lib/gift-wizard";

const API = "/api/lp/programmatic/gift-requests";
const TIERS: Array<{ id: GiftTierId; label: string }> = [{ id: "premium", label: "Premium" }, { id: "mid", label: "Mid" }, { id: "swag", label: "Swag" }];

interface Run { at: string; created: number; linked: number; flagged: number; waiting: number; sent?: number; notSent?: number; pushed?: number; tracked?: number; trackedClaims?: number; trackedShipped?: number; trackedDelivered?: number; newInMarketo?: string[]; repAlerts?: number; recipientAlerts?: number; problems: string[] }
interface Setup {
  enabled: boolean; sheetUrl: string; tabs: string[]; defaultTier: GiftTierId; perRun: number; dayLimit: number; repDayLimit: number; sendVia: SendVia; sendPerRun: number; repAlerts?: boolean; recipientAlerts?: boolean; marketo: MarketoTarget; marketoConnected: boolean; shareWith: string | null;
  presets: Record<GiftTierId, { gifts: string[]; savedBy: string | null; savedAt: string } | null>;
  lastRun: Run | null;
}

type SendVia = "off" | "email" | "marketo";
interface MarketoTarget { listId: string; linkField: string; repNameField: string; repEmailField: string; tierField: string; pageListId: string; claimedListId: string; shippedListId: string; deliveredListId: string; giftField: string; claimedDateField: string; shipDateField: string; deliveredDateField: string }
const NO_MARKETO: MarketoTarget = { listId: "", linkField: "", repNameField: "", repEmailField: "", tierField: "", pageListId: "", claimedListId: "", shippedListId: "", deliveredListId: "", giftField: "", claimedDateField: "", shipDateField: "", deliveredDateField: "" };
const TRACK_FIELDS: Array<[keyof MarketoTarget, string, string]> = [
  ["pageListId", "List for everyone a gift page was made for", "Static list ID, e.g. 1043"],
  ["claimedListId", "List for everyone who claimed a gift", "Static list ID, e.g. 1044"],
  ["shippedListId", "List for everyone whose gift has shipped", "Static list ID, e.g. 1045"],
  ["deliveredListId", "List for everyone whose gift was delivered", "Static list ID, e.g. 1046"],
];
/** Lead fields (REST API names) the details go in with each push. */
const DETAIL_FIELDS: Array<[keyof MarketoTarget, string, string]> = [
  ["giftField", "Field for the gift they chose", "e.g. holidayGiftChosen"],
  ["claimedDateField", "Field for the date claimed", "e.g. holidayGiftClaimedDate"],
  ["shipDateField", "Field for the ship date", "e.g. holidayGiftShipDate"],
  ["deliveredDateField", "Field for the delivered date", "e.g. holidayGiftDeliveredDate"],
  ["repNameField", "Field for the sending rep's name", "e.g. holidayGiftRepName"],
  ["repEmailField", "Field for the sending rep's email", "e.g. holidayGiftRepEmail"],
];
const ALL_TRACK = [...TRACK_FIELDS, ...DETAIL_FIELDS];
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
  if (r.tracked) parts.push(`${plural(r.tracked, "person", "people")} added to the Marketo "page made" list`);
  if (r.trackedClaims) parts.push(`${plural(r.trackedClaims, "person", "people")} added to the Marketo "claimed" list`);
  if (r.trackedShipped) parts.push(`${plural(r.trackedShipped, "person", "people")} added to the Marketo "shipped" list`);
  if (r.trackedDelivered) parts.push(`${plural(r.trackedDelivered, "person", "people")} added to the Marketo "delivered" list`);
  if (r.repAlerts) parts.push(`reps emailed about ${plural(r.repAlerts, "gift", "gifts")} that shipped or arrived`);
  if (r.recipientAlerts) parts.push(`${plural(r.recipientAlerts, "recipient", "recipients")} emailed that their gift shipped or arrived`);
  if (r.newInMarketo?.length) parts.push(`${plural(r.newInMarketo.length, "person", "people")} weren't in Marketo and were added as new (${r.newInMarketo.slice(0, 5).join(", ")}${r.newInMarketo.length > 5 ? "…" : ""})`);
  if (r.notSent) parts.push(`${plural(r.notSent, "row")} not sent (see the sheet's Email sent column)`);
  if (r.waiting) parts.push(`${r.waiting} waiting for the next check`);
  return parts.join(" · ");
}

const SEND_OPTIONS: Array<{ id: SendVia; title: string; blurb: string }> = [
  { id: "off", title: "Don't send", blurb: "Pages and links only. Approved rows wait until you choose a way to send." },
  { id: "email", title: "Email from LP Studio", blurb: "From the rep's own Gmail when connected, otherwise under their name with replies going to them." },
  { id: "marketo", title: "Push to Marketo", blurb: "Adds each person to a static list with their link. A Marketo campaign sends the email." },
];
const LOOK_KEY = "lp.giftRequests.look";
const readLook = (): { layout: GiftLayoutChoice; envelope: boolean } => {
  try {
    const v = JSON.parse(localStorage.getItem(LOOK_KEY) ?? "null") as { layout?: unknown; envelope?: unknown } | null;
    return { layout: v?.layout === "atelier" ? "atelier" : "classic", envelope: v?.envelope === true };
  } catch { return { layout: "classic", envelope: false }; }
};
const sameSet = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        {hint && <p className="text-sm text-muted-foreground mt-0.5">{hint}</p>}
      </div>
      {children}
    </section>
  );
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
  const [layout, setLayout] = useState<GiftLayoutChoice>(() => readLook().layout);
  const [envelope, setEnvelope] = useState(() => readLook().envelope);
  /** Gift names ticked for each tier; null until the saved setup and the gift pages have both loaded. */
  const [picks, setPicks] = useState<Record<GiftTierId, string[]> | null>(null);
  const [lookChanged, setLookChanged] = useState(false);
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
  useEffect(() => { try { localStorage.setItem(LOOK_KEY, JSON.stringify({ layout, envelope })); } catch { /* private mode */ } }, [layout, envelope]);
  // Start from what's saved for each tier; a tier with nothing saved starts with all its gifts.
  useEffect(() => {
    if (!open) { setPicks(null); setLookChanged(false); return; }
    if (picks || !setup || !sources) return;
    const all = allGifts(sources);
    setPicks(Object.fromEntries(TIERS.map((t) => {
      const names = all.filter((g) => g.tier === t.id).map((g) => g.name);
      const saved = (setup.presets[t.id]?.gifts ?? []).filter((n) => names.includes(n));
      return [t.id, saved.length ? saved : names];
    })) as Record<GiftTierId, string[]>);
  }, [open, setup, sources, picks]);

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
  const pickedFor = (tier: GiftTierId) => gifts.filter((g) => g.tier === tier && (picks?.[tier] ?? []).includes(g.name));
  const tierChanged = (tier: GiftTierId): boolean => !!picks && !sameSet(picks[tier], setup?.presets[tier]?.gifts ?? []);
  const toSave = tiersWithGifts.filter((t) => lookChanged || tierChanged(t.id));
  const emptyTier = tiersWithGifts.find((t) => pickedFor(t.id).length === 0);
  const toggleGift = (tier: GiftTierId, name: string) => setPicks((p) => (p ? { ...p, [tier]: p[tier].includes(name) ? p[tier].filter((n) => n !== name) : [...p[tier], name] } : p));
  /** Save each changed tier's ticked gifts, in the look chosen here, for both audiences. */
  const saveGifts = async () => {
    for (const t of toSave) {
      const picked = pickedFor(t.id);
      const design = (audience: GiftAudience) => buildGiftProps(composeSource(sources ?? {}, picked, t.id, giftBrand), { tier: t.id, audience, layout, envelope, brand: giftBrand });
      const ok = await call("preset", `/presets/${t.id}`, "PUT", { templateId: sources![t.id]!.pageId, customer: design("customer"), prospect: design("prospect"), gifts: picked.map((g) => g.name) });
      if (!ok) return;
    }
    setLookChanged(false);
  };

  const trigger = <DialogTrigger asChild><Button size="sm" variant="outline" className="gap-1.5"><Sheet className="h-3.5 w-3.5" />Sheet requests</Button></DialogTrigger>;
  if (!setup) return <Dialog open={open} onOpenChange={setOpen}>{trigger}<DialogContent><DialogHeader><DialogTitle>Requests from a Google Sheet</DialogTitle><DialogDescription>Loading…</DialogDescription></DialogHeader></DialogContent></Dialog>;
  const ready = TIERS.filter((t) => setup.presets[t.id]);
  const run = setup.lastRun;

  const limitsChanged = limits.rep !== String(setup.repDayLimit) || limits.day !== String(setup.dayLimit);
  const marketoChanged = !MARKETO_FIELDS.every(([k]) => mk[k].trim() === (setup.marketo?.[k] ?? ""));
  const trackChanged = !ALL_TRACK.every(([k]) => mk[k].trim() === (setup.marketo?.[k] ?? ""));
  const spin = (what: string) => busy === what && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger}
      <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto p-0 gap-0">
        <DialogHeader className="px-7 pt-7 pb-5">
          <DialogTitle className="text-lg">Requests from a Google Sheet</DialogTitle>
          <DialogDescription>Reps tick "Create page?" on the shared sheet. LP Studio makes each person's gift page and writes the link on their row.</DialogDescription>
        </DialogHeader>

        <div className="mx-7 rounded-lg border bg-muted/40 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <label className="flex items-center gap-3">
              <Switch checked={setup.enabled} disabled={busy !== null || !setup.sheetUrl} onCheckedChange={(v) => void call("toggle", "", "PUT", { enabled: v })} />
              <span>
                <span className="block text-sm font-medium">{setup.enabled ? "On: checking the sheet every 5 minutes" : "Off: the sheet isn't being checked"}</span>
                <span className="block text-sm text-muted-foreground">{run ? `Last check ${when(run.at)}: ${runLine(run)}` : "No check has run yet."}</span>
              </span>
            </label>
            <Button variant="outline" className="gap-2" disabled={busy !== null || !setup.sheetUrl || ready.length === 0} onClick={() => call("run", "/run", "POST")}>
              {busy === "run" ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}Check now
            </Button>
          </div>
          {run?.problems.map((p, i) => <p key={i} className="text-sm text-red-700 flex items-start gap-2"><AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />{p}</p>)}
          {error && <p className="text-sm text-red-700 flex items-start gap-2"><AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />{error}</p>}
        </div>

        <Tabs defaultValue={setup.sheetUrl ? "gifts" : "sheet"} className="px-7 pt-5 pb-7">
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="sheet">Sheet</TabsTrigger>
            <TabsTrigger value="gifts">Gifts</TabsTrigger>
            <TabsTrigger value="sending">Sending</TabsTrigger>
          </TabsList>

          <TabsContent value="sheet" className="pt-6 space-y-8">
            <Section title="The reps' sheet" hint="Paste the link to the Google Sheet reps fill in.">
              <div className="flex gap-2">
                <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" />
                <Button variant="outline" disabled={busy !== null || url.trim() === setup.sheetUrl} onClick={() => call("link", "", "PUT", { sheetUrl: url })}>{spin("link")}Save</Button>
                {setup.sheetUrl && <Button variant="ghost" asChild><a href={setup.sheetUrl} target="_blank" rel="noreferrer" aria-label="Open the sheet"><ExternalLink className="w-4 h-4" /></a></Button>}
              </div>
              {setup.shareWith
                ? <div className="rounded-md border p-3 text-sm space-y-1"><p>Share the sheet as an <span className="font-medium">Editor</span> with:</p><p className="font-mono text-xs select-all break-all">{setup.shareWith}</p></div>
                : <p className="text-sm text-amber-700 flex items-start gap-2"><AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />Google Sheets isn't connected for this workspace yet (Settings → Integrations).</p>}
              <p className="text-sm text-muted-foreground">LP Studio reads the {setup.tabs.map((t) => `"${t}"`).join(" and ")} tab{setup.tabs.length === 1 ? "" : "s"}. It only writes in its own four columns: LP Studio status, Gift link, Page created and Email sent.</p>
            </Section>

            <Section title="Daily limits" hint='Counted over the last 24 hours, for pages and separately for emails. Rows over a limit say "Queued" on the sheet and are done when there is room.'>
              <div className="flex flex-wrap items-end gap-4">
                <label className="space-y-1.5 text-sm"><span className="block">Per rep</span><Input type="number" min={1} max={5000} value={limits.rep} onChange={(e) => setLimits({ ...limits, rep: e.target.value })} className="w-28" /></label>
                <label className="space-y-1.5 text-sm"><span className="block">Whole workspace</span><Input type="number" min={1} max={5000} value={limits.day} onChange={(e) => setLimits({ ...limits, day: e.target.value })} className="w-28" /></label>
                <Button variant="outline" disabled={busy !== null || !limitsChanged} onClick={() => call("limits", "", "PUT", { repDayLimit: Number(limits.rep), dayLimit: Number(limits.day) })}>{spin("limits")}Save limits</Button>
              </div>
            </Section>
          </TabsContent>

          <TabsContent value="gifts" className="pt-6 space-y-8">
            <Section title="Gifts on each tier's pages" hint="Tick the gifts a recipient can choose from. Pages already made keep the gifts they were made with.">
              {sources === null || !picks
                ? <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />Loading the gifts…</p>
                : <div className="grid gap-4 sm:grid-cols-3">
                    {TIERS.map((t) => {
                      const saved = setup.presets[t.id];
                      const tierGifts = gifts.filter((g) => g.tier === t.id);
                      return (
                        <div key={t.id} className="rounded-lg border p-4 space-y-3">
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium">{t.label}</span>
                              {!saved ? <span className="text-xs text-amber-700">Not saved</span> : tierChanged(t.id) ? <span className="text-xs text-amber-700">Unsaved changes</span> : <CheckCircle2 className="w-4 h-4 text-green-600" aria-label="Saved" />}
                            </div>
                            <p className="text-xs text-muted-foreground mt-0.5">{saved ? `Saved ${when(saved.savedAt)}` : "Rows asking for this tier wait until it is saved."}</p>
                          </div>
                          {tierGifts.length === 0
                            ? <p className="text-sm text-muted-foreground">This tier's gift page has no gifts on it.</p>
                            : <ul className="space-y-2.5">
                                {tierGifts.map((g) => (
                                  <li key={g.key}>
                                    <label className="flex items-center gap-2.5 text-sm cursor-pointer">
                                      <input type="checkbox" className="h-4 w-4 shrink-0" checked={picks[t.id].includes(g.name)} onChange={() => toggleGift(t.id, g.name)} />
                                      {g.imageUrl && <img src={g.imageUrl} alt="" className="h-9 w-9 shrink-0 rounded object-cover bg-muted" />}
                                      <span className="leading-snug">{g.name}</span>
                                    </label>
                                  </li>
                                ))}
                              </ul>}
                        </div>
                      );
                    })}
                  </div>}
              <p className="text-sm text-muted-foreground">To add a gift that isn't listed, or change a gift's name or photo, edit that tier's gift page in the builder, then come back and save here.</p>
            </Section>

            <Section title="How the pages look">
              <div className="flex flex-wrap items-center gap-x-8 gap-y-3 text-sm">
                <label className="flex items-center gap-2.5">Look
                  <select className="h-9 rounded-md border bg-background px-2.5 text-sm" value={layout} onChange={(e) => { setLayout(e.target.value as GiftLayoutChoice); setLookChanged(true); }}>
                    <option value="classic">Dark</option>
                    <option value="atelier">Atelier</option>
                  </select>
                </label>
                <label className="flex items-center gap-2.5 cursor-pointer"><input type="checkbox" className="h-4 w-4" checked={envelope} onChange={(e) => { setEnvelope(e.target.checked); setLookChanged(true); }} />Open on an envelope</label>
                <label className="flex items-center gap-2.5">Rows with no gift tier get
                  <select className="h-9 rounded-md border bg-background px-2.5 text-sm" value={setup.defaultTier} disabled={busy !== null} onChange={(e) => call("tier", "", "PUT", { defaultTier: e.target.value })}>
                    {TIERS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                  </select>
                </label>
              </div>
            </Section>

            <div className="flex flex-wrap items-center gap-3 border-t pt-5">
              <Button disabled={busy !== null || !picks || toSave.length === 0 || !!emptyTier} onClick={() => void saveGifts()}>{spin("preset")}Save gifts</Button>
              <span className="text-sm text-muted-foreground">
                {emptyTier ? `Tick at least one ${emptyTier.label} gift.` : toSave.length === 0 ? "Everything is saved." : `Will save ${toSave.map((t) => t.label).join(", ")}${lookChanged ? " with the new look" : ""}.`}
              </span>
            </div>
          </TabsContent>

          <TabsContent value="sending" className="pt-6 space-y-8">
            <Section title={'When a row says "Approved to send?" = Yes'} hint="Changing this applies from the next check, including to rows approved earlier.">
              <div className="grid gap-3 sm:grid-cols-3">
                {SEND_OPTIONS.map((o) => {
                  const on = setup.sendVia === o.id;
                  return (
                    <button key={o.id} type="button" aria-pressed={on} disabled={busy !== null || !setup.sheetUrl}
                      onClick={() => { if (!on && (o.id === "off" || window.confirm(SEND_CONFIRM[o.id]))) void call("send", "", "PUT", { sendVia: o.id }); }}
                      className={`rounded-lg border p-4 text-left transition-colors disabled:opacity-60 ${on ? "border-primary ring-1 ring-primary bg-primary/5" : "hover:bg-muted/50"}`}>
                      <span className="flex items-center justify-between gap-2 font-medium text-sm">{o.title}{on && <CheckCircle2 className="w-4 h-4 text-primary shrink-0" />}</span>
                      <span className="block text-sm text-muted-foreground mt-1.5">{o.blurb}</span>
                    </button>
                  );
                })}
              </div>
              {setup.sendVia === "email" && <p className="text-sm text-muted-foreground">The wording comes from the sheet's "Email templates" tab. Reps connect Gmail under Settings → Gmail. The daily limits apply to emails too.</p>}
              {setup.sendVia === "marketo" && <p className="text-sm text-muted-foreground">LP Studio sends no email in this mode. The sheet's email template and personal note aren't passed to Marketo.</p>}
            </Section>

            {setup.sendVia === "marketo" && (
              <Section title="Marketo list and fields" hint="Field names are the REST API names from Marketo's field management, not the labels.">
                {!setup.marketoConnected && <p className="text-sm text-red-700 flex items-start gap-2"><AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />Marketo isn't connected for this workspace.</p>}
                {(!setup.marketo.listId || !setup.marketo.linkField) && <p className="text-sm text-amber-700 flex items-start gap-2"><AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />Nothing is pushed until the list ID and the gift link field are saved.</p>}
                <div className="grid gap-4 sm:grid-cols-2">
                  {MARKETO_FIELDS.map(([k, label, hint]) => (
                    <label key={k} className="space-y-1.5 text-sm"><span className="block">{label}</span><Input value={mk[k]} placeholder={hint} onChange={(e) => setMk({ ...mk, [k]: e.target.value })} /></label>
                  ))}
                </div>
                <Button variant="outline" disabled={busy !== null || !marketoChanged} onClick={() => call("marketo", "", "PUT", { marketo: Object.fromEntries(MARKETO_FIELDS.map(([k]) => [k, mk[k]])) })}>{spin("marketo")}Save Marketo settings</Button>
              </Section>
            )}

            <Section title="Tell the sending rep" hint="The rep on a gift page already gets an email when their gift is redeemed. This adds one when it ships and one when it's delivered, using the dates on the gifting sheet.">
              <p className="text-sm">{setup.repAlerts ? "On. Reps are emailed when their gifts ship and when they're delivered." : "Off. Reps hear about redemptions only."}</p>
              <p className="text-sm text-muted-foreground">One email per rep covers everything new since the last check. Only reps in the Sales Reps library are emailed.</p>
              <Button variant="outline" disabled={busy !== null} onClick={() => { if (setup.repAlerts || window.confirm("Turn on shipped and delivered emails to reps? At the next check, each rep gets one email listing every gift of theirs that has already shipped, and one for those already delivered.")) void call("repAlerts", "", "PUT", { repAlerts: !setup.repAlerts }); }}>{spin("repAlerts")}{setup.repAlerts ? "Turn off" : "Turn on"}</Button>
            </Section>

            <Section title="Tell the recipient" hint="An email to the person receiving the gift when it ships, and another when it's delivered, using the dates on the gifting sheet. It's an automated, branded email from your workspace's sending address, not from the rep. Replies go to the rep.">
              <p className="text-sm">{setup.recipientAlerts ? "On. Recipients are emailed when their gift ships and when it's delivered." : "Off. Recipients aren't emailed about shipping."}</p>
              <p className="text-sm text-muted-foreground">Only dates entered after this is turned on send an email: gifts already shipped or delivered are skipped. People who unsubscribed or whose email bounced are never written to. The cell has to hold a real date: a note like "pending" emails nobody.</p>
              <Button variant="outline" disabled={busy !== null} onClick={() => { if (setup.recipientAlerts || window.confirm("Turn on shipped and delivered emails to gift recipients? These go to customers. From now on, entering a ship or delivered date on the gifting sheet emails that person within a few minutes. Gifts that already have a date are skipped.")) void call("recipientAlerts", "", "PUT", { recipientAlerts: !setup.recipientAlerts }); }}>{spin("recipientAlerts")}{setup.recipientAlerts ? "Turn off" : "Turn on"}</Button>
            </Section>

            <Section title="Track in Marketo" hint="Optional, and separate from sending. LP Studio adds people to these static lists by itself; a Marketo campaign triggered by each list can add them to a Salesforce campaign. No email is sent from here.">
              {!setup.marketoConnected && <p className="text-sm text-red-700 flex items-start gap-2"><AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />Marketo isn't connected for this workspace.</p>}
              <div className="grid gap-4 sm:grid-cols-2">
                {TRACK_FIELDS.map(([k, label, hint]) => (
                  <label key={k} className="space-y-1.5 text-sm"><span className="block">{label}</span><Input value={mk[k]} placeholder={hint} onChange={(e) => setMk({ ...mk, [k]: e.target.value })} /></label>
                ))}
              </div>
              <p className="text-sm text-muted-foreground">Saving a list adds everyone it already applies to on the next checks, up to 300 per check, then keeps it up to date. Ship and delivered dates come from the gifting sheet. Test pages are left out.</p>
              <div className="space-y-1.5 pt-2">
                <p className="text-sm font-medium">Details on the lead (optional)</p>
                <p className="text-sm text-muted-foreground">Name a Marketo lead field by its API name and LP Studio fills it when it adds the person to the matching list: the gift and date claimed with the claimed list, each date with its own list. Dates are sent as YYYY-MM-DD. Use them as tokens in a Salesforce task.</p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                {DETAIL_FIELDS.map(([k, label, hint]) => (
                  <label key={k} className="space-y-1.5 text-sm"><span className="block">{label}</span><Input value={mk[k]} placeholder={hint} onChange={(e) => setMk({ ...mk, [k]: e.target.value })} /></label>
                ))}
              </div>
              <p className="text-sm text-muted-foreground">Adding the gift or claimed-date field later fills it for people already on the claimed list too, without running your Marketo campaign for them again. The same goes for the sending rep and the page-made list. The sending rep is the rep on the gift page, who isn't always the account's owner in Salesforce.</p>
              <Button variant="outline" disabled={busy !== null || !trackChanged} onClick={() => { if (window.confirm("Save the Marketo tracking settings? From the next check, everyone a list already applies to is added to it. If a Marketo campaign is triggered by these lists, it will run for all of them.")) void call("track", "", "PUT", { marketo: Object.fromEntries(ALL_TRACK.map(([k]) => [k, mk[k]])) }); }}>{spin("track")}Save tracking settings</Button>
            </Section>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
