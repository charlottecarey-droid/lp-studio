import { useEffect, useRef, useState } from "react";
import type { BriefingItem, BriefingPublication, BriefingRoomBlockProps, BriefingStatus } from "@/lib/block-types";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field as KitField, PanelSection } from "./glow/GlowPanelKit";
import { BRIEFING_PUBLICATION_DEFAULTS } from "@/lib/briefing-publication";

/**
 * Builder controls for the Briefing Room's publication layout: the layout
 * switch, the editor's briefing slots, the subscribe gate, and per-item
 * topics, roles, format label, date and status. Topics, role briefings and
 * the site navigation are structured lists, edited as JSON for now.
 */

const STATUSES: { value: BriefingStatus; label: string }[] = [
  { value: "published", label: "Published (visitors see it)" },
  { value: "scheduled", label: "Scheduled (hidden until published)" },
  { value: "draft", label: "Draft (hidden)" },
  { value: "archived", label: "Archived (hidden everywhere)" },
];

function Chips({ options, value, onChange }: { options: { id: string; label: string }[]; value: string[]; onChange: (next: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-1">
      {options.map((o) => {
        const on = value.includes(o.id);
        return (
          <button
            key={o.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((v) => v !== o.id) : [...value, o.id])}
            className={`rounded-full border px-2 py-0.5 text-[11px] transition-colors ${on ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:text-foreground"}`}
          >
            {o.label}
            {on && value[0] === o.id && value.length > 1 ? " · main" : ""}
          </button>
        );
      })}
    </div>
  );
}

/** Per-item fields that only the publication layout reads. */
export function ItemPublicationFields({ item, publication, onChange }: { item: BriefingItem; publication: BriefingPublication | undefined; onChange: (patch: Partial<BriefingItem>) => void }) {
  const topics = (publication?.topics ?? []).map((t) => ({ id: t.id, label: t.label }));
  const roles = (publication?.roles ?? []).map((r) => ({ id: r.id, label: r.label }));
  return (
    <div className="space-y-2 rounded-md border border-dashed p-2" data-briefing-publication-fields>
      <p className="text-[11px] font-semibold">Publication</p>
      {topics.length ? (
        <KitField label="Topics (the first one picked is the main topic)">
          <Chips options={topics} value={item.topics ?? []} onChange={(v) => onChange({ topics: v })} />
        </KitField>
      ) : null}
      {roles.length ? (
        <KitField label="Relevant roles">
          <Chips options={roles} value={item.roles ?? []} onChange={(v) => onChange({ roles: v })} />
        </KitField>
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        <KitField label="Format label">
          <Input value={item.kind ?? ""} onChange={(e) => onChange({ kind: e.target.value })} className="h-8 text-xs" placeholder="Customer story" />
        </KitField>
        <KitField label="Published on (real date only)">
          <Input type="date" value={item.date ?? ""} onChange={(e) => onChange({ date: e.target.value })} className="h-8 text-xs" />
        </KitField>
      </div>
      <KitField label="Editorial headline (optional; the title above stays on the record)">
        <Input value={item.displayTitle ?? ""} onChange={(e) => onChange({ displayTitle: e.target.value })} className="h-8 text-xs" />
      </KitField>
      <div className="grid grid-cols-2 gap-2">
        <KitField label="Featured executive or guest">
          <Input value={item.guest ?? ""} onChange={(e) => onChange({ guest: e.target.value })} className="h-8 text-xs" />
        </KitField>
        <KitField label="Extra search words">
          <Input value={item.keywords ?? ""} onChange={(e) => onChange({ keywords: e.target.value })} className="h-8 text-xs" placeholder="remakes, chair time" />
        </KitField>
      </div>
      <KitField label="Status">
        <Select value={item.status ?? "published"} onValueChange={(v) => onChange({ status: v as BriefingStatus })}>
          <SelectTrigger className="h-8 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATUSES.map((s) => (
              <SelectItem key={s.value} value={s.value} className="text-xs">
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </KitField>
    </div>
  );
}

function KeySelect({ label, value, items, onChange, auto }: { label: string; value: string | undefined; items: BriefingItem[]; onChange: (key: string) => void; auto: string }) {
  return (
    <KitField label={label}>
      <Select value={value && items.some((i) => i.key === value) ? value : "__auto"} onValueChange={(v) => onChange(v === "__auto" ? "" : v)}>
        <SelectTrigger className="h-8 text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__auto" className="text-xs">
            {auto}
          </SelectItem>
          {items
            .filter((i) => i.key)
            .map((i) => (
              <SelectItem key={i.key} value={i.key} className="text-xs">
                {i.title || i.key}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
    </KitField>
  );
}

/** Layout switch plus the publication's own settings. */
export function PublicationSettings({ props, onChange }: { props: BriefingRoomBlockProps; onChange: (props: BriefingRoomBlockProps) => void }) {
  const pub = props.publication ?? {};
  const items = props.items ?? [];
  const isPub = props.layout === "publication";
  const setPub = (patch: Partial<BriefingPublication>) => onChange({ ...props, publication: { ...pub, ...patch } });
  const support = pub.supportKeys ?? [];

  const structure = () => JSON.stringify({ siteLabel: pub.siteLabel ?? "", siteNav: pub.siteNav ?? [], topics: pub.topics ?? [], roles: pub.roles ?? [], latestKeys: pub.latestKeys ?? [], footerLinks: pub.footerLinks ?? [], footerNote: pub.footerNote ?? "" }, null, 2);
  const [json, setJson] = useState(structure);
  const [error, setError] = useState("");
  const typing = useRef(false);
  useEffect(() => {
    if (!typing.current) setJson(structure());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.publication]);
  const applyJson = (text: string) => {
    setJson(text);
    typing.current = true;
    try {
      const parsed = JSON.parse(text) as Partial<BriefingPublication>;
      for (const k of ["siteNav", "topics", "roles", "latestKeys", "footerLinks"] as const) {
        if (parsed[k] !== undefined && !Array.isArray(parsed[k])) throw new Error(`"${k}" must be a list.`);
      }
      for (const t of parsed.topics ?? []) if (!t || typeof t.id !== "string" || typeof t.label !== "string") throw new Error("Every topic needs an id and a label.");
      for (const r of parsed.roles ?? []) if (!r || typeof r.id !== "string" || !Array.isArray(r.itemKeys)) throw new Error("Every role needs an id and an itemKeys list.");
      setError("");
      setPub({ siteLabel: parsed.siteLabel, siteNav: parsed.siteNav, topics: parsed.topics, roles: parsed.roles, latestKeys: parsed.latestKeys, footerLinks: parsed.footerLinks, footerNote: parsed.footerNote });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Invalid JSON");
    }
    setTimeout(() => {
      typing.current = false;
    }, 0);
  };

  return (
    <>
      <PanelSection title="Layout" hint={isPub ? "Publication: organised by topic" : "Library: organised by collection"} defaultOpen>
        <KitField label="Layout">
          <Select value={isPub ? "publication" : "library"} onValueChange={(v) => onChange({ ...props, layout: v === "publication" ? "publication" : "library" })}>
            <SelectTrigger className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="library" className="text-xs">
                Library (collections grid)
              </SelectItem>
              <SelectItem value="publication" className="text-xs">
                Publication (topics, search, role briefings)
              </SelectItem>
            </SelectContent>
          </Select>
        </KitField>
        {isPub ? (
          <p className="text-[11px] text-muted-foreground">
            The same items, organised by business topic. Each item&apos;s topics, roles, date and status are under its row in Items. Topic pages, the library and role briefings are views of this page, e.g. <code className="rounded bg-muted px-1">?topic=growth</code>,{" "}
            <code className="rounded bg-muted px-1">?view=library</code>, <code className="rounded bg-muted px-1">?role=cfo</code>.
          </p>
        ) : null}
      </PanelSection>

      {isPub ? (
        <>
          <PanelSection title="Editor's briefing" hint="The lead story and two supporting stories" defaultOpen>
            <KeySelect label="Lead story" value={pub.leadKey} items={items} onChange={(k) => setPub({ leadKey: k })} auto="Automatic (the featured item)" />
            <KeySelect label="Supporting story 1" value={support[0]} items={items} onChange={(k) => setPub({ supportKeys: [k, support[1] ?? ""].filter(Boolean) })} auto="Automatic" />
            <KeySelect label="Supporting story 2" value={support[1]} items={items} onChange={(k) => setPub({ supportKeys: [support[0] ?? "", k].filter(Boolean) })} auto="Automatic" />
            <KitField label="Line under the publication name">
              <Textarea rows={2} value={pub.tagline ?? ""} onChange={(e) => setPub({ tagline: e.target.value })} className="text-xs" placeholder={BRIEFING_PUBLICATION_DEFAULTS.tagline} />
            </KitField>
          </PanelSection>

          <PanelSection title="Podcast" hint={pub.podcastName || "Series name and featured episode"}>
            <KitField label="Series name">
              <Input value={pub.podcastName ?? ""} onChange={(e) => setPub({ podcastName: e.target.value })} className="h-8 text-xs" placeholder="Podcast" />
            </KitField>
            <KeySelect label="Featured episode" value={pub.podcastFeatureKey} items={items.filter((i) => i.format === "podcast")} onChange={(k) => setPub({ podcastFeatureKey: k })} auto="Automatic (the first episode)" />
            <KitField label="Line under the heading">
              <Textarea rows={2} value={pub.podcastBody ?? ""} onChange={(e) => setPub({ podcastBody: e.target.value })} className="text-xs" />
            </KitField>
          </PanelSection>

          <PanelSection title="Subscribe" hint={props.gate?.subscribe === false ? "Uses the gate's form" : "Email only, with an updates tick box"}>
            <div className="flex items-center justify-between">
              <span className="text-xs">Email-only subscribe (with an &quot;email updates&quot; tick box)</span>
              <Switch checked={props.gate?.subscribe !== false} onCheckedChange={(v) => onChange({ ...props, gate: { ...(props.gate ?? {}), subscribe: v } })} />
            </div>
            <KitField label="Tick box label">
              <Input
                value={props.gate?.updatesLabel ?? ""}
                onChange={(e) => onChange({ ...props, gate: { ...(props.gate ?? {}), updatesLabel: e.target.value } })}
                className="h-8 text-xs"
                placeholder="Email me when new briefings are published"
              />
            </KitField>
            <p className="text-[11px] text-muted-foreground">
              Works when the Gate below is on. The visitor&apos;s choice is saved on the lead as <code className="rounded bg-muted px-1">emailUpdates</code> (yes or no). Section headings are edited on the page itself.
            </p>
          </PanelSection>

          <PanelSection title="Topics, roles and navigation (JSON)" hint="Applied only when it validates">
            <p className={`text-[11px] ${error ? "text-destructive" : "text-muted-foreground"}`}>
              {error || "topics: id, label, name, question, description, motif, leadKey, essentialKeys, toolKey, related. roles: id, label, title, headline, itemKeys. siteNav: label, href (no href shows as Soon), current."}
            </p>
            <Textarea rows={14} className="font-mono text-[11px]" value={json} onChange={(e) => applyJson(e.target.value)} />
          </PanelSection>
        </>
      ) : null}
    </>
  );
}
