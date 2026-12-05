import { useEffect, useRef, useState } from "react";
import { ChevronDown, Copy, Plus, Star } from "lucide-react";
import type { BriefingCollection, BriefingFormat, BriefingItem, BriefingRoomBlockProps, BriefingRoomGate, CtaModalConfig } from "@/lib/block-types";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ImagePicker } from "@/components/ImagePicker";
import { VideoPicker } from "@/components/VideoPicker";
import { PdfUploadButton } from "@/components/PdfUploadButton";
import { createPdfThumbnail } from "@/lib/pdf-thumbnail";
import { CtaButtonModalConfigSection } from "./CtaButtonModalConfigSection";
import { Field as KitField, ItemHeader, PanelSection, moveItem } from "./glow/GlowPanelKit";
import { ThumbButton } from "./HubPanels";
import { clearHubUnlock, readHubUnlock } from "@/blocks/hub/hub-gate";
import { BRIEFING_FORMAT_LABEL, FEATURED_PARAM, featuredItem, uniqueItemKey } from "@/lib/briefing-room";
import { ItemPublicationFields, PublicationSettings } from "./BriefingPublicationPanel";

interface Props {
  props: BriefingRoomBlockProps;
  onChange: (props: BriefingRoomBlockProps) => void;
}

const FORMATS = Object.keys(BRIEFING_FORMAT_LABEL) as BriefingFormat[];

/** Which source fields an item of this format uses. */
const USES: Record<BriefingFormat, { video: boolean; audio: boolean; pdf: boolean; reader: boolean; external: boolean; article: boolean }> = {
  video: { video: true, audio: false, pdf: false, reader: false, external: true, article: true },
  podcast: { video: true, audio: true, pdf: false, reader: false, external: true, article: true },
  report: { video: false, audio: false, pdf: true, reader: true, external: true, article: true },
  guide: { video: false, audio: false, pdf: true, reader: true, external: true, article: true },
  article: { video: false, audio: false, pdf: false, reader: false, external: true, article: true },
  event: { video: false, audio: false, pdf: false, reader: false, external: true, article: true },
  tool: { video: false, audio: false, pdf: false, reader: false, external: true, article: false },
};

function collectionId(label: string, taken: string[]): string {
  return uniqueItemKey(label, taken);
}

/** One item: thumbnail · title · type, with everything else under a disclosure. */
function ItemRow({
  item,
  index,
  total,
  collections,
  isFeatured,
  publication,
  onChange,
  onMove,
  onRemove,
  onFeature,
}: {
  /** Set when the block uses the publication layout: shows the item's topics, roles, date and status. */
  publication?: BriefingRoomBlockProps["publication"];
  item: BriefingItem;
  index: number;
  total: number;
  collections: BriefingCollection[];
  isFeatured: boolean;
  onChange: (patch: Partial<BriefingItem>) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
  onFeature: () => void;
}) {
  const [open, setOpen] = useState(false);
  const uses = USES[item.format] ?? USES.article;
  const where = [item.videoUrl, item.audioUrl, item.fileUrl, item.externalUrl].find((v) => (v ?? "").trim());
  const sections = item.sections ?? [];
  const setSection = (si: number, patch: Partial<{ heading: string; body: string }>) =>
    onChange({ sections: sections.map((s, i) => (i === si ? { ...s, ...patch } : s)) });
  const [copied, setCopied] = useState(false);
  const link = `?${FEATURED_PARAM}=${index + 1}`;
  return (
    <div className="rounded-md border bg-background" data-briefing-row>
      <div className="flex items-center gap-2 p-2">
        <ThumbButton value={item.thumbnailUrl ?? ""} onChange={(url) => onChange({ thumbnailUrl: url })} label="Thumbnail" size="sm" />
        <div className="min-w-0 flex-1">
          <Input
            value={item.title ?? ""}
            onChange={(e) => onChange({ title: e.target.value })}
            className="h-7 border-transparent bg-transparent px-1 text-xs font-semibold shadow-none focus-visible:border-input"
            placeholder="Title"
            aria-label="Title"
          />
          <p className="flex flex-wrap items-center gap-x-1.5 px-1 text-[10px] text-muted-foreground">
            <span className="font-semibold">#{index + 1}</span>· {BRIEFING_FORMAT_LABEL[item.format]}
            {item.free ? " · free" : ""}
            <span className={where || item.format === "article" ? "text-emerald-600" : "text-amber-600"}>{where || item.format === "article" ? "" : "· nothing attached"}</span>
            {isFeatured ? <span className="font-semibold text-foreground">· featured</span> : null}
          </p>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className={`h-7 w-7 ${isFeatured ? "text-amber-500" : "text-muted-foreground"}`}
          title={isFeatured ? "Featured in the masthead" : "Feature in the masthead"}
          aria-label="Feature in the masthead"
          onClick={onFeature}
        >
          <Star className="h-3.5 w-3.5" fill={isFeatured ? "currentColor" : "none"} />
        </Button>
        <ItemHeader label="" index={index} total={total} onMove={onMove} onRemove={onRemove} />
      </div>
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center justify-between border-t px-2 py-1.5 text-[11px] text-muted-foreground hover:text-foreground" aria-expanded={open}>
        <span>{open ? "Hide" : "Type, files, links & story"}</span>
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="space-y-2 border-t p-2">
          <div className="grid grid-cols-2 gap-2">
            <KitField label="Type">
              <Select value={item.format} onValueChange={(v) => onChange({ format: v as BriefingFormat })}>
                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {FORMATS.map((f) => (
                    <SelectItem key={f} value={f} className="text-xs">{BRIEFING_FORMAT_LABEL[f]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </KitField>
            <KitField label="Collection">
              <Select value={collections.some((c) => c.id === item.collection) ? item.collection : collections[0]?.id ?? ""} onValueChange={(v) => onChange({ collection: v })}>
                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {collections.map((c) => (
                    <SelectItem key={c.id} value={c.id} className="text-xs">{c.label || c.id}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </KitField>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <KitField label="Organisation / show"><Input value={item.org ?? ""} onChange={(e) => onChange({ org: e.target.value })} className="h-8 text-xs" /></KitField>
            <KitField label="Meta (4 min · 26 pages)"><Input value={item.meta ?? ""} onChange={(e) => onChange({ meta: e.target.value })} className="h-8 text-xs" /></KitField>
          </div>
          <KitField label="Featured image (wide photo shown when this item is featured in the masthead)">
            <ImagePicker value={item.featureImageUrl ?? ""} onChange={(v) => onChange({ featureImageUrl: v })} label="Featured image" aiHint={item.title || "Featured image"} placeholder="Upload, pick from the library, or paste a URL" previewClassName="w-full h-28 object-cover bg-muted/30" />
          </KitField>
          <KitField label="Summary (card and masthead)"><Textarea value={item.summary ?? ""} onChange={(e) => onChange({ summary: e.target.value })} rows={2} className="text-xs" /></KitField>
          <div className="grid grid-cols-2 gap-2">
            <KitField label="Headline number"><Input value={item.stat?.value ?? ""} onChange={(e) => onChange({ stat: { value: e.target.value, label: item.stat?.label ?? "" } })} className="h-8 text-xs" placeholder="29%" /></KitField>
            <KitField label="…and what it measures"><Input value={item.stat?.label ?? ""} onChange={(e) => onChange({ stat: { value: item.stat?.value ?? "", label: e.target.value } })} className="h-8 text-xs" placeholder="lower remake rate" /></KitField>
          </div>

          {uses.video && (
            <KitField label="Video (file or YouTube / Vimeo / Wistia / Loom)">
              <VideoPicker value={item.videoUrl ?? ""} onChange={(v) => onChange({ videoUrl: v })} />
            </KitField>
          )}
          {uses.audio && (
            <KitField label="Audio file (podcast without a video)">
              <Input value={item.audioUrl ?? ""} onChange={(e) => onChange({ audioUrl: e.target.value })} className="h-8 text-xs" placeholder="https://…/episode.mp3" />
            </KitField>
          )}
          {uses.pdf && (
            <KitField label="PDF (opens in the on-page reader)">
              <Input value={item.fileUrl ?? ""} onChange={(e) => onChange({ fileUrl: e.target.value })} className="h-8 text-xs" placeholder="/api/storage/… or https://…/file.pdf" />
              <div className="mt-1">
                <PdfUploadButton
                  onUploaded={({ url, title }, file) => {
                    onChange({ fileUrl: url, ...(item.title ? {} : { title }) });
                    if (!(item.thumbnailUrl ?? "").trim()) {
                      void createPdfThumbnail(file, file.name).then((thumb) => onChange({ fileUrl: url, thumbnailUrl: thumb })).catch(() => {});
                    }
                  }}
                />
              </div>
            </KitField>
          )}
          {uses.reader && (
            <KitField label="Interactive version link (optional)"><Input value={item.readerUrl ?? ""} onChange={(e) => onChange({ readerUrl: e.target.value })} className="h-8 text-xs" placeholder="https://…" /></KitField>
          )}
          {uses.external && (
            <div className="grid grid-cols-2 gap-2">
              <KitField label={item.format === "event" ? "Registration link" : "Full-version link"}><Input value={item.externalUrl ?? ""} onChange={(e) => onChange({ externalUrl: e.target.value })} className="h-8 text-xs" placeholder="https://…" /></KitField>
              <KitField label="Link button label"><Input value={item.ctaLabel ?? ""} onChange={(e) => onChange({ ctaLabel: e.target.value })} className="h-8 text-xs" /></KitField>
            </div>
          )}

          {uses.article && (
            <div className="space-y-2 rounded-md border bg-muted/20 p-2">
              <p className="text-[11px] font-semibold text-muted-foreground">Story text (shown in the viewer)</p>
              <KitField label="Byline"><Input value={item.byline ?? ""} onChange={(e) => onChange({ byline: e.target.value })} className="h-8 text-xs" /></KitField>
              <KitField label="Intro paragraph"><Textarea value={item.dek ?? ""} onChange={(e) => onChange({ dek: e.target.value })} rows={2} className="text-xs" /></KitField>
              {sections.map((s, si) => (
                <div key={si} className="space-y-1.5 rounded-md border bg-background p-2">
                  <ItemHeader
                    label={`Section ${si + 1}`}
                    index={si}
                    total={sections.length}
                    onMove={(dir) => onChange({ sections: moveItem(sections, si, dir) })}
                    onRemove={() => onChange({ sections: sections.filter((_, i) => i !== si) })}
                  />
                  <Input value={s.heading ?? ""} onChange={(e) => setSection(si, { heading: e.target.value })} className="h-8 text-xs" placeholder="Heading" />
                  <Textarea value={s.body ?? ""} onChange={(e) => setSection(si, { body: e.target.value })} rows={5} className="text-xs" placeholder={"Blank line between paragraphs.\n- Lines starting with a dash become a list."} />
                </div>
              ))}
              <Button type="button" variant="outline" size="sm" className="h-7 gap-1 text-[11px]" onClick={() => onChange({ sections: [...sections, { heading: "", body: "" }] })}>
                <Plus className="h-3 w-3" /> Add section
              </Button>
              <KitField label="Pull quote">
                <Textarea value={item.quote?.text ?? ""} onChange={(e) => onChange({ quote: { text: e.target.value, name: item.quote?.name ?? "", role: item.quote?.role } })} rows={2} className="text-xs" />
              </KitField>
              <div className="grid grid-cols-2 gap-2">
                <Input value={item.quote?.name ?? ""} onChange={(e) => onChange({ quote: { text: item.quote?.text ?? "", name: e.target.value, role: item.quote?.role } })} className="h-8 text-xs" placeholder="Quote name" />
                <Input value={item.quote?.role ?? ""} onChange={(e) => onChange({ quote: { text: item.quote?.text ?? "", name: item.quote?.name ?? "", role: e.target.value } })} className="h-8 text-xs" placeholder="Quote role" />
              </div>
            </div>
          )}

          {publication ? <ItemPublicationFields item={item} publication={publication} onChange={onChange} /> : null}

          <div className="flex items-center justify-between rounded-md border px-2 py-1.5">
            <span className="text-[11px]">Free (opens without the gate)</span>
            <Switch checked={!!item.free} onCheckedChange={(v) => onChange({ free: v })} />
          </div>
          <KitField label="Analytics key (also works as ?featured=key)">
            <Input value={item.key ?? ""} onChange={(e) => onChange({ key: e.target.value })} className="h-8 text-xs" placeholder="annual-report" />
          </KitField>
          <div className="flex items-center justify-between gap-2 rounded-md border border-dashed px-2 py-1.5 text-[11px] text-muted-foreground">
            <span>
              Feature this link: <code className="rounded bg-muted px-1">{link}</code>
              {item.key ? (
                <>
                  {" "}or <code className="rounded bg-muted px-1">?{FEATURED_PARAM}={item.key}</code>
                </>
              ) : null}
            </span>
            <button
              type="button"
              className="inline-flex items-center gap-1 text-foreground hover:underline"
              onClick={() => {
                void navigator.clipboard?.writeText(link).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1200);
                });
              }}
            >
              <Copy className="h-3 w-3" /> {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Briefing Room settings, laid out like the Content Hub panels: masthead copy,
 * a featured picker (plus the `?featured=` URL override), collections, items as
 * thumbnail rows with their files and story text underneath, the gate, closing
 * copy. The raw JSON stays available under "Advanced".
 */
export function BriefingRoomPanel({ props, onChange }: Props) {
  const set = (patch: Partial<BriefingRoomBlockProps>) => onChange({ ...props, ...patch });
  const gate: BriefingRoomGate = props.gate ?? { enabled: false };
  const setGate = (patch: Partial<BriefingRoomGate>) => set({ gate: { ...gate, ...patch } });
  const [unlocked, setUnlocked] = useState(false);
  useEffect(() => setUnlocked(!!readHubUnlock()), []);

  const collections = props.collections ?? [];
  const items = props.items ?? [];
  const featured = featuredItem(props);
  const setCollection = (i: number, patch: Partial<BriefingCollection>) => set({ collections: collections.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  const setItem = (i: number, patch: Partial<BriefingItem>) => set({ items: items.map((it, j) => (j === i ? { ...it, ...patch } : it)) });
  const [openCollection, setOpenCollection] = useState<number | null>(null);

  const feature = (i: number) => {
    // The featured pointer is a key, so make sure the item has one.
    const it = items[i];
    const key = it.key || uniqueItemKey(it.title, items.map((x) => x.key).filter(Boolean));
    onChange({ ...props, featuredKey: key, items: items.map((x, j) => (j === i ? { ...x, key } : x)) });
  };

  const addItem = () => {
    const key = uniqueItemKey("new-item", items.map((x) => x.key).filter(Boolean));
    set({ items: [...items, { key, format: "article", collection: collections[0]?.id ?? "", title: "New item", summary: "" }] });
  };
  const addCollection = () => {
    const id = collectionId("new-collection", collections.map((c) => c.id));
    set({ collections: [...collections, { id, label: "New collection", title: "", description: "" }] });
    setOpenCollection(collections.length);
  };

  // Advanced: raw JSON, applied only when it validates.
  const toText = () => JSON.stringify({ collections, items }, null, 2);
  const [json, setJson] = useState(toText);
  const [jsonError, setJsonError] = useState("");
  const typing = useRef(false);
  useEffect(() => {
    if (!typing.current) setJson(toText());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.collections, props.items]);
  const applyJson = (text: string) => {
    setJson(text);
    typing.current = true;
    try {
      const parsed = JSON.parse(text) as Partial<BriefingRoomBlockProps>;
      if (!Array.isArray(parsed.collections) || !Array.isArray(parsed.items)) throw new Error('Needs "collections" and "items" arrays.');
      for (const it of parsed.items) {
        if (!it || typeof it.title !== "string" || typeof it.format !== "string") throw new Error("Every item needs a title and a format.");
      }
      setJsonError("");
      set({ collections: parsed.collections, items: parsed.items });
    } catch (e) {
      setJsonError(e instanceof Error ? e.message : "Invalid JSON");
    }
    setTimeout(() => {
      typing.current = false;
    }, 0);
  };

  return (
    <div className="space-y-3">
      <PublicationSettings props={props} onChange={onChange} />
      <PanelSection title="Masthead" hint="Name, headline, intro and the top button" defaultOpen>
        <KitField label="Logo">
          <ImagePicker value={props.logoUrl ?? ""} onChange={(v) => set({ logoUrl: v })} label="Logo" aiHint="Logo" placeholder="Upload, pick from the library, or paste a URL" previewClassName="h-10 w-auto object-contain bg-muted/30" />
        </KitField>
        <KitField label="Name line (next to the logo)"><Input value={props.brandLine ?? ""} onChange={(e) => set({ brandLine: e.target.value })} className="h-8 text-xs" placeholder="The DSO Briefing Room" /></KitField>
        <KitField label="Eyebrow"><Input value={props.eyebrow ?? ""} onChange={(e) => set({ eyebrow: e.target.value })} className="h-8 text-xs" /></KitField>
        <KitField label="Headline (new line = new line; the last line takes the accent colour)">
          <Textarea rows={3} value={props.headline ?? ""} onChange={(e) => set({ headline: e.target.value })} className="text-xs" />
        </KitField>
        <KitField label="Intro"><Textarea rows={3} value={props.intro ?? ""} onChange={(e) => set({ intro: e.target.value })} className="text-xs" /></KitField>
        <div className="grid grid-cols-2 gap-2">
          <KitField label="Top button label"><Input value={props.navCtaLabel ?? ""} onChange={(e) => set({ navCtaLabel: e.target.value })} className="h-8 text-xs" /></KitField>
          <KitField label="Chili Piper URL"><Input value={props.chilipiperUrl ?? ""} onChange={(e) => set({ chilipiperUrl: e.target.value })} className="h-8 text-xs" /></KitField>
        </div>
        <p className="text-[11px] text-muted-foreground">The Chili Piper link powers the top button, the viewer and the closing button.</p>
      </PanelSection>

      <PanelSection title="Featured item" hint={featured ? `Now: ${featured.title}` : "Pick the masthead feature"} defaultOpen>
        <KitField label="Featured in the masthead">
          <Select
            value={props.featuredKey && items.some((i) => i.key === props.featuredKey) ? props.featuredKey : "__auto"}
            onValueChange={(v) => set({ featuredKey: v === "__auto" ? "" : v })}
          >
            <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__auto" className="text-xs">Automatic (first report)</SelectItem>
              {items.filter((i) => i.key).map((i) => (
                <SelectItem key={i.key} value={i.key} className="text-xs">{i.title || i.key}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </KitField>
        {featured && (
          <KitField label={`Featured image for “${featured.title}”`}>
            <ImagePicker
              value={featured.featureImageUrl ?? ""}
              onChange={(v) => set({ items: items.map((x) => (x === featured ? { ...x, featureImageUrl: v } : x)) })}
              label="Featured image"
              aiHint={featured.title || "Featured image"}
              placeholder="Upload, pick from the library, or paste a URL"
              previewClassName="w-full h-28 object-cover bg-muted/30"
            />
          </KitField>
        )}
        <div className="rounded-md border border-dashed p-2 text-[11px] text-muted-foreground">
          <p className="font-semibold text-foreground">Change it with the link</p>
          <p className="mt-1">
            Add <code className="rounded bg-muted px-1">?{FEATURED_PARAM}=2</code> (or <code className="rounded bg-muted px-1">&amp;{FEATURED_PARAM}=2</code> after other parameters) to the page URL to feature that item for the visitor.
            The number is the item&apos;s position in the list below (#1, #2…); an item&apos;s analytics key works too, e.g. <code className="rounded bg-muted px-1">?{FEATURED_PARAM}=annual-report</code>. A value that matches nothing falls back to the choice above.
          </p>
        </div>
      </PanelSection>

      <PanelSection title={`Collections (${collections.length})`} hint="The tabs and sections the items sit in" defaultOpen>
        {collections.map((c, ci) => {
          const open = openCollection === ci;
          const count = items.filter((i) => (collections.some((x) => x.id === i.collection) ? i.collection : collections[0]?.id) === c.id).length;
          return (
            <div key={c.id} className="rounded-md border bg-muted/20">
              <div className="flex items-center gap-1 p-2">
                <button type="button" onClick={() => setOpenCollection(open ? null : ci)} className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-expanded={open}>
                  <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
                  <span className="truncate text-xs font-semibold">{c.label || `Collection ${ci + 1}`}</span>
                  <span className="shrink-0 text-[10px] text-muted-foreground">{count} item{count === 1 ? "" : "s"}</span>
                </button>
                <ItemHeader
                  label=""
                  index={ci}
                  total={collections.length}
                  onMove={(dir) => set({ collections: moveItem(collections, ci, dir) })}
                  onRemove={() => set({ collections: collections.filter((_, j) => j !== ci) })}
                />
              </div>
              {open && (
                <div className="space-y-2 border-t p-2">
                  <KitField label="Tab label"><Input value={c.label ?? ""} onChange={(e) => setCollection(ci, { label: e.target.value })} className="h-8 text-xs" /></KitField>
                  <KitField label="Section title"><Input value={c.title ?? ""} onChange={(e) => setCollection(ci, { title: e.target.value })} className="h-8 text-xs" /></KitField>
                  <KitField label="Section description"><Textarea value={c.description ?? ""} onChange={(e) => setCollection(ci, { description: e.target.value })} rows={2} className="text-xs" /></KitField>
                </div>
              )}
            </div>
          );
        })}
        <Button type="button" variant="outline" size="sm" className="h-7 gap-1 text-[11px]" onClick={addCollection}>
          <Plus className="h-3 w-3" /> Add collection
        </Button>
      </PanelSection>

      <PanelSection title={`Items (${items.length})`} hint="Each row: thumbnail · title · type. Open a row for its files, links and story." defaultOpen>
        {items.map((it, i) => (
          <ItemRow
            key={i}
            item={it}
            index={i}
            total={items.length}
            collections={collections}
            isFeatured={!!featured && featured === it}
            publication={props.layout === "publication" ? props.publication ?? {} : undefined}
            onChange={(patch) => setItem(i, patch)}
            onMove={(dir) => set({ items: moveItem(items, i, dir) })}
            onRemove={() => set({ items: items.filter((_, j) => j !== i) })}
            onFeature={() => feature(i)}
          />
        ))}
        <Button type="button" variant="outline" size="sm" className="h-7 gap-1 text-[11px]" onClick={addItem}>
          <Plus className="h-3 w-3" /> Add item
        </Button>
      </PanelSection>

      <PanelSection title="Gate" hint={gate.enabled ? "On — non-free items ask for an email once" : "Off"}>
        <div className="flex items-center justify-between">
          <Label className="text-sm font-medium">Require an email</Label>
          <Switch checked={!!gate.enabled} onCheckedChange={(v) => setGate({ enabled: v })} />
        </div>
        <p className="text-xs text-muted-foreground">Items marked &quot;free&quot; open for everyone. Anything else asks for an email once; after that everything unlocks, site-wide.</p>
        {gate.enabled && (
          <>
            <div className="flex items-center justify-between">
              <Label className="text-xs text-muted-foreground">Slack alert when an identified person opens something</Label>
              <Switch checked={!!gate.alertSlack} onCheckedChange={(v) => setGate({ alertSlack: v })} />
            </div>
            <CtaButtonModalConfigSection ctaAction="modal-form" value={gate} onChange={(next: CtaModalConfig) => setGate(next)} />
            <button
              type="button"
              onClick={() => {
                clearHubUnlock();
                setUnlocked(false);
              }}
              disabled={!unlocked}
              className="w-full rounded-md border border-dashed border-border px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground disabled:opacity-50"
            >
              {unlocked ? "Reset my unlock (to preview the gate)" : "Not unlocked in this browser"}
            </button>
          </>
        )}
      </PanelSection>

      <PanelSection title="Closing" hint="Headline, line and button at the bottom">
        <KitField label="Closing headline"><Input value={props.closingHeadline ?? ""} onChange={(e) => set({ closingHeadline: e.target.value })} className="h-8 text-xs" /></KitField>
        <KitField label="Closing body"><Textarea rows={2} value={props.closingBody ?? ""} onChange={(e) => set({ closingBody: e.target.value })} className="text-xs" /></KitField>
        <KitField label="Closing button label"><Input value={props.closingCtaLabel ?? ""} onChange={(e) => set({ closingCtaLabel: e.target.value })} className="h-8 text-xs" /></KitField>
      </PanelSection>

      <PanelSection title="Advanced: edit as JSON" hint="Bulk edits. Applied only when it validates.">
        <p className={`text-[11px] ${jsonError ? "text-destructive" : "text-muted-foreground"}`}>
          {jsonError || "format: video | podcast | report | article | guide | event | tool. Articles take dek, stats, quote and sections."}
        </p>
        <Textarea rows={16} className="font-mono text-[11px]" value={json} onChange={(e) => applyJson(e.target.value)} />
      </PanelSection>
    </div>
  );
}
