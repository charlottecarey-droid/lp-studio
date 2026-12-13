/**
 * Panels for the Holiday Gift family (gift-hero, gift-picker, gift-form,
 * gift-note): the "pick your gift" page a rep sends a prospect. Kept in one
 * file — they share the header trio, the anchor id, the holiday toggles
 * (snow) and the Invite-family colour fields.
 */
import type { GiftHeroBlockProps } from "@/blocks/BlockGiftHero";
import type { GiftPickerBlockProps, GiftOption } from "@/blocks/BlockGiftPicker";
import type { GiftFormBlockProps } from "@/blocks/BlockGiftForm";
import type { GiftNoteBlockProps } from "@/blocks/BlockGiftNote";
import type { KitTileFit } from "@/blocks/kit/KitProductTile";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ImagePicker } from "@/components/ImagePicker";
import { PhotoFramer } from "@/components/PhotoFramer";
import { notePhotoOf } from "@/blocks/gift/note-store";
import { BlockRefreshButton } from "@/components/BlockRefreshButton";
import { ColorField } from "./BlockSettingsPanel";
import { Field, ItemHeader, PanelSection, moveItem } from "./glow/GlowPanelKit";
import { InviteColorFields } from "./invite/InviteColorFields";
import { Copy, Gift, Library, Plus } from "lucide-react";
import { GIFT_TIERS, MAX_PICKED_GIFTS, allGifts, type GiftSourceBlocks, type GiftTierId, type PickableGift } from "@/lib/gift-wizard";
import { DEFAULT_LIMITED_NOTE } from "@/lib/gift-copy";
import { useEffect, useState } from "react";

const API_BASE = "/api";

export interface TeamMember {
  id: number;
  name: string;
  content?: { name?: string; role?: string; email?: string; photo?: string; photoShape?: string; photoFocus?: string; chilipiperUrl?: string; calendlyUrl?: string };
}

/**
 * One entry per person: the library can hold duplicate records for a rep
 * (one with the booking link, another with the headshot), so merge them by
 * email (else name), keeping the first non-empty value of each field.
 * Booking links live in `chilipiperUrl` or, for older records, `calendlyUrl`.
 */
export function mergeTeamMembers(rows: TeamMember[]): TeamMember[] {
  const byKey = new Map<string, TeamMember>();
  for (const m of rows) {
    const key = (m.content?.email || m.name || "").trim().toLowerCase();
    if (!key) continue;
    const prev = byKey.get(key);
    if (!prev) { byKey.set(key, { ...m, content: { ...(m.content ?? {}) } }); continue; }
    const merged = { ...(prev.content ?? {}) } as Record<string, string | undefined>;
    for (const [k, v] of Object.entries(m.content ?? {})) {
      if (typeof v === "string" && v.trim() && !(merged[k] ?? "").trim()) merged[k] = v;
    }
    byKey.set(key, { ...prev, content: merged });
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The rep's booking link, whichever field it was saved under. */
export function teamMemberCalendar(m: TeamMember): string {
  return (m.content?.chilipiperUrl || "").trim() || (m.content?.calendlyUrl || "").trim();
}

/**
 * "From" picker for the gift note: lists the tenant's Content Library team
 * members (the same rep records the microsite generator uses) and fills the
 * signature, role, headshot and calendar link from the chosen one.
 */
function RepPicker({ onPick, label = "Sent from (fills name, role, photo and calendar)", hint = "Reps live in Content Library → Team members. Each rep's booking link there fills in here." }: { onPick: (m: TeamMember) => void; label?: string; hint?: string }) {
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch(`${API_BASE}/lp/library/team_member`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: TeamMember[]) => {
        if (!alive) return;
        setMembers(mergeTeamMembers(Array.isArray(rows) ? rows : []));
      })
      .catch(() => setMembers([]))
      .finally(() => alive && setLoaded(true));
    return () => { alive = false; };
  }, []);
  return (
    <Field label={label}>
      <Select value="" onValueChange={(v) => { const m = members.find((x) => String(x.id) === v); if (m) onPick(m); }}>
        <SelectTrigger className="h-8 text-xs"><SelectValue placeholder={loaded ? (members.length ? "Choose a rep…" : "No team members in Content Library") : "Loading reps…"} /></SelectTrigger>
        <SelectContent className="max-h-72">
          {members.map((m) => (
            <SelectItem key={m.id} value={String(m.id)} className="text-xs">
              {m.name}{m.content?.role ? ` — ${m.content.role}` : ""}{teamMemberCalendar(m) ? " · calendar" : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">{hint}</p>
    </Field>
  );
}
import { GIFT_LAYOUT_LABELS, type GiftLayout } from "@/blocks/gift/atelier-theme";
import { repPropsFor, type PageRep } from "@/lib/gift-page-rep";

export type ApplyGiftLayout = (layout: GiftLayout) => void;
/** Set the rep on every gift note and gift form of the page (see lib/gift-page-rep). */
export type SetGiftRep = (m: TeamMember) => void;

/** The page's rep as orders will record it, with a warning when the note shows someone the orders don't name. */
function PageRepSummary({ rep }: { rep?: PageRep }) {
  if (!rep) return null;
  return (
    <div className="space-y-1 text-[11px] leading-relaxed">
      <p className="text-muted-foreground">Rep on this page's orders: <span className="font-medium text-foreground">{rep.email ? `${rep.name || "(no name)"} · ${rep.email}` : "none"}</span></p>
      {rep.faceOnly && <p className="text-amber-700">The note shows a rep, but orders carry no rep email, so they won't count against anyone's allocation. Choose the rep below to fix both.</p>}
      {rep.mismatch && <p className="text-amber-700">The note is signed {rep.shownAs}, but orders are saved under {rep.name}. Choose the rep below to make them match.</p>}
      {!rep.email && !rep.faceOnly && <p className="text-muted-foreground">With no rep, orders come out of overall inventory and nobody's allocation.</p>}
    </div>
  );
}

/** Layout picker shared by every gift panel, with "apply to every gift block". */
function LayoutField({ value, onChange, onApplyToAll }: { value: GiftLayout | undefined; onChange: (v: GiftLayout) => void; onApplyToAll?: ApplyGiftLayout }) {
  const layout: GiftLayout = value === "atelier" ? "atelier" : "classic";
  return (
    <PanelSection title="Layout" hint="Keep the same on every gift block" defaultOpen>
      <Select value={layout} onValueChange={(v) => onChange(v as GiftLayout)}>
        <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
        <SelectContent>
          {(Object.keys(GIFT_LAYOUT_LABELS) as GiftLayout[]).map((k) => (
            <SelectItem key={k} value={k} className="text-xs">{GIFT_LAYOUT_LABELS[k].label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">{GIFT_LAYOUT_LABELS[layout].hint}</p>
      {onApplyToAll && (
        <button
          type="button"
          onClick={() => onApplyToAll(layout)}
          className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-border px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
          title="Set this layout on every gift block on the page"
        >
          <Copy className="h-3 w-3" aria-hidden="true" /> Apply this layout to every gift block
        </button>
      )}
    </PanelSection>
  );
}

type HeaderProps = { kicker?: string; headline?: string; subheadline?: string; anchorId?: string };

function HeaderFields<T extends HeaderProps>({ props, update, blockType, subLabel = "Subheadline" }: { props: T; update: (p: Partial<T>) => void; blockType: string; subLabel?: string }) {
  return (
    <>
      <BlockRefreshButton
        blockType={blockType}
        fields={["kicker", "headline", "subheadline"]}
        values={{ kicker: props.kicker ?? "", headline: props.headline ?? "", subheadline: props.subheadline ?? "" }}
        onApply={(u) => update(u as Partial<T>)}
      />
      <PanelSection title="Header" defaultOpen>
        <Field label="Kicker"><Input value={props.kicker ?? ""} onChange={(e) => update({ kicker: e.target.value } as Partial<T>)} className="h-8 text-xs" /></Field>
        <Field label="Headline (line breaks allowed)"><Textarea value={props.headline ?? ""} onChange={(e) => update({ headline: e.target.value } as Partial<T>)} rows={2} className="text-xs" /></Field>
        <Field label={subLabel}><Textarea value={props.subheadline ?? ""} onChange={(e) => update({ subheadline: e.target.value } as Partial<T>)} rows={2} className="text-xs" /></Field>
        <Field label="Anchor id (for jump links)"><Input value={props.anchorId ?? ""} onChange={(e) => update({ anchorId: e.target.value } as Partial<T>)} className="h-8 text-xs" /></Field>
      </PanelSection>
    </>
  );
}

function FitSelect({ value, onChange }: { value: KitTileFit | undefined; onChange: (v: KitTileFit) => void }) {
  return (
    <Select value={value ?? "contain"} onValueChange={(v) => onChange(v as KitTileFit)}>
      <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="contain" className="text-xs">Product on the tile (white backdrop disappears)</SelectItem>
        <SelectItem value="cover" className="text-xs">Fill the tile (photo is the backdrop)</SelectItem>
      </SelectContent>
    </Select>
  );
}

function SnowField({ value, onChange, max = 60 }: { value: number | undefined; onChange: (v: number) => void; max?: number }) {
  const v = value ?? 0;
  return (
    <Field label={`Snowfall: ${v === 0 ? "off" : `${v} flakes`}`}>
      <input type="range" min={0} max={max} value={v} onChange={(e) => onChange(Number(e.target.value))} className="w-full" />
    </Field>
  );
}

function ListField({ label, hint, value, onChange }: { label: string; hint?: string; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <Field label={label}>
      <Textarea value={value.join("\n")} onChange={(e) => onChange(e.target.value.split("\n"))} rows={Math.max(2, Math.min(6, value.length + 1))} className="text-xs" placeholder="One per line" />
      {hint && <p className="mt-1 text-[10px] text-muted-foreground leading-relaxed">{hint}</p>}
    </Field>
  );
}

/**
 * "Route leads through a global form": the gift form keeps its own design;
 * only the submission goes through the chosen form (its notifications, CRM
 * sync, Sheets, webhook, follow-up email and redirect). Fields are filed
 * under the global form's labels by type/keyword (global-form-map.ts).
 */
export function GlobalFormPicker({ value, onChange }: { value: number | undefined; onChange: (id: number | undefined) => void }) {
  const [forms, setForms] = useState<Array<{ id: number; name: string }>>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch(`${API_BASE}/lp/forms`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: Array<{ id: number; name: string }>) => { if (alive) setForms(Array.isArray(rows) ? rows : []); })
      .catch(() => { if (alive) setForms([]); })
      .finally(() => { if (alive) setLoaded(true); });
    return () => { alive = false; };
  }, []);
  return (
    <>
      <Field label="Route leads through a global form">
        <Select value={value ? String(value) : "none"} onValueChange={(v) => onChange(v === "none" ? undefined : Number(v))}>
          <SelectTrigger className="h-8 text-xs"><SelectValue placeholder={loaded ? "Choose…" : "Loading forms…"} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="none" className="text-xs">None — leads stay on this page</SelectItem>
            {forms.map((f) => <SelectItem key={f.id} value={String(f.id)} className="text-xs">{f.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>
      <p className="text-[10px] leading-relaxed text-muted-foreground">
        The gift form keeps this design. Only the submission goes through the chosen form, so its email notifications, Slack, Sheets, webhook, Marketo/Salesforce sync, follow-up email and redirect all apply. Name, email, company, role, phone and address are filed under that form's own field names; a Message field gets the gift and shipping details; the gift-specific fields stay on the lead but are not sent to the CRM.
      </p>
    </>
  );
}

/* ── Hero ────────────────────────────────────────────────────────────────── */
export function GiftHeroPanel({ props, onChange, onApplyLayoutToAll }: { props: GiftHeroBlockProps; onChange: (p: GiftHeroBlockProps) => void; onApplyLayoutToAll?: ApplyGiftLayout }) {
  const update = (patch: Partial<GiftHeroBlockProps>) => onChange({ ...props, ...patch });
  const facts = props.facts ?? [];
  const atelier = props.layout === "atelier";
  return (
    <div className="space-y-3">
      <LayoutField value={props.layout} onChange={(v) => update({ layout: v })} onApplyToAll={onApplyLayoutToAll} />
      <PanelSection title="Envelope intro (optional)" hint="Open on a sealed envelope" defaultOpen={!!props.envelopeIntro}>
        <div className="flex items-center justify-between py-1">
          <span className="text-xs">Open the page on an envelope</span>
          <Switch checked={!!props.envelopeIntro} onCheckedChange={(v) => update({ envelopeIntro: v })} />
        </div>
        <p className="text-[10px] leading-relaxed text-muted-foreground">Visitors see a sealed envelope and an "Open card" button. The card that slides out shows this page's note (the note block then hides lower down), followed by a "Choose your gift" button. Off = the page opens on this hero as usual. Plays on the live page and preview only.</p>
        {props.envelopeIntro && (
          <>
            <Field label="Written on the envelope"><Input value={props.envelopeTo ?? ""} onChange={(e) => update({ envelopeTo: e.target.value })} className="h-8 text-xs" placeholder="For {{first_name|you}}" /></Field>
            <Field label="Card front (as it slides out)"><Input value={props.cardFront ?? ""} onChange={(e) => update({ cardFront: e.target.value })} className="h-8 text-xs" placeholder="Happy holidays" /></Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Open button"><Input value={props.openCardText ?? ""} onChange={(e) => update({ openCardText: e.target.value })} className="h-8 text-xs" placeholder="Open card" /></Field>
              <Field label="Scroll button"><Input value={props.chooseGiftText ?? ""} onChange={(e) => update({ chooseGiftText: e.target.value })} className="h-8 text-xs" placeholder="Choose your gift" /></Field>
            </div>
            <p className="text-[10px] leading-relaxed text-muted-foreground">"Choose your gift" scrolls to the hero's primary button link (e.g. #gifts).</p>
          </>
        )}
      </PanelSection>
      {atelier && (
        <PanelSection title="Atelier details" defaultOpen>
          <Field label="Announcement strip (blank hides it)"><Input value={props.announcement ?? ""} onChange={(e) => update({ announcement: e.target.value })} className="h-8 text-xs" /></Field>
          <Field label="Logo for the light bar (blank = brand logo)"><ImagePicker value={props.logoUrlLight ?? ""} onChange={(v) => update({ logoUrlLight: v })} placeholder="Dark logo for a light background" /></Field>
          <Field label="Stage art">
            <Select value={props.heroArt ?? "auto"} onValueChange={(v) => update({ heroArt: v as GiftHeroBlockProps["heroArt"] })}>
              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="auto" className="text-xs">Photo when set, else gift boxes</SelectItem>
                <SelectItem value="boxes" className="text-xs">Illustrated gift boxes (ribbon in your colour)</SelectItem>
                <SelectItem value="photo" className="text-xs">Hero product photo + satin ribbon</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <p className="text-[10px] leading-relaxed text-muted-foreground">The ribbon colour is the Accent colour under Colors (blank = brand primary).</p>
        </PanelSection>
      )}
      <HeaderFields props={props} update={update} blockType="gift-hero" />
      <PanelSection title="Buttons" defaultOpen>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Primary text"><Input value={props.ctaText ?? ""} onChange={(e) => update({ ctaText: e.target.value })} className="h-8 text-xs" /></Field>
          <Field label="Primary link"><Input value={props.ctaUrl ?? ""} onChange={(e) => update({ ctaUrl: e.target.value })} className="h-8 text-xs" placeholder="#gifts" /></Field>
          <Field label="Secondary text"><Input value={props.secondaryText ?? ""} onChange={(e) => update({ secondaryText: e.target.value })} className="h-8 text-xs" /></Field>
          <Field label="Secondary link"><Input value={props.secondaryUrl ?? ""} onChange={(e) => update({ secondaryUrl: e.target.value })} className="h-8 text-xs" placeholder="#redeem" /></Field>
          <Field label="Top-bar pill text"><Input value={props.navCtaText ?? ""} onChange={(e) => update({ navCtaText: e.target.value })} className="h-8 text-xs" /></Field>
          <Field label="Top-bar pill link"><Input value={props.navCtaUrl ?? ""} onChange={(e) => update({ navCtaUrl: e.target.value })} className="h-8 text-xs" placeholder="#redeem" /></Field>
        </div>
        <Field label="Logo (blank = brand logo)"><ImagePicker value={props.logoUrl ?? ""} onChange={(v) => update({ logoUrl: v })} placeholder="Upload or paste image URL" /></Field>
        <Field label="Logo text (when no logo image)"><Input value={props.logoText ?? ""} onChange={(e) => update({ logoText: e.target.value })} className="h-8 text-xs" /></Field>
      </PanelSection>
      <PanelSection title={`Facts (${facts.length})`} hint="Short uppercase line under the buttons">
        {facts.map((f, i) => (
          <div key={i} className="flex items-center gap-2">
            <Input value={f.label} onChange={(e) => update({ facts: facts.map((x, idx) => (idx === i ? { label: e.target.value } : x)) })} className="h-8 text-xs" />
            <Button variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={() => update({ facts: facts.filter((_, idx) => idx !== i) })}>Remove</Button>
          </div>
        ))}
        <Button variant="outline" size="sm" className="w-full h-8 text-xs" disabled={facts.length >= 4} onClick={() => update({ facts: [...facts, { label: "New fact" }] })}><Plus className="w-3 h-3 mr-1" /> Add fact</Button>
      </PanelSection>
      <PanelSection title="Gift stage" defaultOpen>
        <Field label="Hero product shot"><ImagePicker value={props.heroImageUrl ?? ""} onChange={(v) => update({ heroImageUrl: v })} placeholder="Upload or paste image URL" /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Alt text"><Input value={props.heroImageAlt ?? ""} onChange={(e) => update({ heroImageAlt: e.target.value })} className="h-8 text-xs" /></Field>
          <Field label="Fit"><FitSelect value={props.heroImageFit} onChange={(v) => update({ heroImageFit: v })} /></Field>
        </div>
        <Field label="Smaller (wrapped) tile"><ImagePicker value={props.secondaryImageUrl ?? ""} onChange={(v) => update({ secondaryImageUrl: v })} placeholder="Upload or paste image URL" /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Alt text"><Input value={props.secondaryImageAlt ?? ""} onChange={(e) => update({ secondaryImageAlt: e.target.value })} className="h-8 text-xs" /></Field>
          <Field label="Fit"><FitSelect value={props.secondaryImageFit} onChange={(v) => update({ secondaryImageFit: v })} /></Field>
        </div>
        <div className="flex items-center justify-between py-1">
          <span className="text-xs">{atelier ? "Satin ribbon and bow over the photo" : "Gold ribbon and bow on the smaller tile"}</span>
          <Switch checked={props.showRibbon ?? true} onCheckedChange={(v) => update({ showRibbon: v })} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Gift tag, line 1"><Input value={props.tagTo ?? ""} onChange={(e) => update({ tagTo: e.target.value })} className="h-8 text-xs" placeholder="To you" /></Field>
          <Field label="Gift tag, line 2"><Input value={props.tagFrom ?? ""} onChange={(e) => update({ tagFrom: e.target.value })} className="h-8 text-xs" placeholder="From all of us" /></Field>
        </div>
        <p className="text-[10px] text-muted-foreground leading-relaxed">Blank both tag lines to hide the tag.</p>
      </PanelSection>
      <PanelSection title="Holiday touches">
        <SnowField value={props.snow} onChange={(v) => update({ snow: v })} />
        <Field label={`Hero height: ${props.minHeightVh ?? 88}vh`}>
          <input type="range" min={60} max={100} value={props.minHeightVh ?? 88} onChange={(e) => update({ minHeightVh: Number(e.target.value) })} className="w-full" />
        </Field>
        <ColorField label="Product tile" value={props.tileColor ?? ""} onChange={(v) => update({ tileColor: v || undefined })} />
      </PanelSection>
      <PanelSection title="Colors"><InviteColorFields value={props} onChange={(p) => update(p)} /></PanelSection>
    </div>
  );
}

/* ── Picker ──────────────────────────────────────────────────────────────── */
/** Replace the picker's gifts and let the page's "three gifts" wording follow the new count. */
export type SetGiftOptions = (options: GiftOption[], form?: { sizeOptions?: string[]; sizeLabel?: string }) => void;
type GiftLibrarySources = Partial<Record<GiftTierId, { blocks: GiftSourceBlocks }>>;

/** The saved gifts (from the designed gift pages), to add to this page in one click. */
function GiftLibrary({ taken, full, onAdd }: { taken: string[]; full: boolean; onAdd: (g: PickableGift, sources: GiftLibrarySources) => void }) {
  const [sources, setSources] = useState<GiftLibrarySources | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch(`${API_BASE}/lp/programmatic/gift-sources`)
      .then((r) => { if (!r.ok) throw new Error(); return r.json() as Promise<GiftLibrarySources>; })
      .then((d) => { if (alive) setSources(d && typeof d === "object" ? d : {}); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, []);
  if (failed) return <p className="text-[11px] text-red-600">Couldn't load the gift library.</p>;
  if (!sources) return <p className="text-[11px] text-muted-foreground">Loading gifts…</p>;
  const gifts = allGifts(sources);
  if (gifts.length === 0) return <p className="text-[11px] text-muted-foreground">No saved gifts yet. Gifts on the designed gift pages (premium, mid, swag) show up here.</p>;
  const has = (name: string) => taken.includes(name.trim().toLowerCase());
  return (
    <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-2" data-gift-library="true">
      {GIFT_TIERS.map((t) => {
        const tierGifts = gifts.filter((g) => g.tier === t.id);
        if (tierGifts.length === 0) return null;
        return (
          <div key={t.id} className="space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{t.label}</div>
            {tierGifts.map((g) => {
              const on = has(g.name);
              return (
                <div key={g.key} className="flex items-center gap-2 rounded-md bg-card p-1.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded bg-muted">
                    {g.imageUrl ? <img src={g.imageUrl} alt="" className="h-full w-full object-cover" /> : <Gift className="h-4 w-4 text-muted-foreground" />}
                  </div>
                  <span className="min-w-0 flex-1 truncate text-xs">{g.name}</span>
                  <Button variant="outline" size="sm" className="h-7 px-2 text-[11px]" disabled={on || full} onClick={() => onAdd(g, sources)}>{on ? "On page" : "Add"}</Button>
                </div>
              );
            })}
          </div>
        );
      })}
      {full && <p className="text-[10px] text-muted-foreground">A page shows up to {MAX_PICKED_GIFTS} gifts. Remove one to add another.</p>}
    </div>
  );
}

export function GiftPickerPanel({ props, onChange, onApplyLayoutToAll, onSetOptions }: { props: GiftPickerBlockProps; onChange: (p: GiftPickerBlockProps) => void; onApplyLayoutToAll?: ApplyGiftLayout; onSetOptions?: SetGiftOptions }) {
  const update = (p: Partial<GiftPickerBlockProps>) => onChange({ ...props, ...p });
  const options = props.options ?? [];
  const [showLibrary, setShowLibrary] = useState(false);
  // A change in how many gifts there are goes through the page, so the hero, picker and form wording follow.
  const set = (next: GiftOption[], form?: { sizeOptions?: string[]; sizeLabel?: string }) =>
    onSetOptions && (next.length !== options.length || form) ? onSetOptions(next, form) : update({ options: next });
  const addFromLibrary = (g: PickableGift, sources: GiftLibrarySources) => {
    const swagForm = g.tier === "swag" ? sources.swag?.blocks?.["gift-form"] : undefined;
    const sizes = Array.isArray(swagForm?.sizeOptions) ? (swagForm.sizeOptions as string[]) : g.tier === "swag" ? ["XS", "S", "M", "L", "XL", "XXL"] : [];
    set([...options, { ...(g.option as unknown as GiftOption) }], sizes.length ? { sizeOptions: sizes, sizeLabel: String(swagForm?.sizeLabel || "") } : undefined);
  };
  const patch = (i: number, p: Partial<GiftOption>) => set(options.map((it, idx) => (idx === i ? { ...it, ...p } : it)));
  return (
    <div className="space-y-3">
      <LayoutField value={props.layout} onChange={(v) => update({ layout: v })} onApplyToAll={onApplyLayoutToAll} />
      <HeaderFields props={props} update={update} blockType="gift-picker" />
      <PanelSection title={`Gifts (${options.length})`} hint="2–8 cards. The form on this page uses these names." defaultOpen>
        <div className="space-y-2">
          {options.map((it, i) => (
            <div key={i} className="rounded-lg border border-border bg-card p-3 space-y-2">
              <ItemHeader label={`0${i + 1} · ${it.name}`} index={i} total={options.length} onMove={(d) => set(moveItem(options, i, d))} onRemove={() => set(options.filter((_, idx) => idx !== i))} />
              <Field label="Name"><Input value={it.name} onChange={(e) => patch(i, { name: e.target.value })} className="h-8 text-xs" /></Field>
              <Field label="Caption"><Textarea value={it.caption ?? ""} onChange={(e) => patch(i, { caption: e.target.value })} rows={2} className="text-xs" /></Field>
              <Field label="Image"><ImagePicker value={it.imageUrl ?? ""} onChange={(v) => patch(i, { imageUrl: v })} placeholder="Upload or paste image URL" /></Field>
              <Field label="Second image (optional, shows on hover — e.g. the back)"><ImagePicker value={it.hoverImageUrl ?? ""} onChange={(v) => patch(i, { hoverImageUrl: v || undefined })} placeholder="Upload or paste image URL" /></Field>
              {it.hoverImageUrl && (
                <Field label="Second image alt text"><Input value={it.hoverImageAlt ?? ""} onChange={(e) => patch(i, { hoverImageAlt: e.target.value || undefined })} className="h-8 text-xs" placeholder="Back of the shirt" /></Field>
              )}
              <div className="grid grid-cols-2 gap-2">
                <Field label="Alt text"><Input value={it.imageAlt ?? ""} onChange={(e) => patch(i, { imageAlt: e.target.value })} className="h-8 text-xs" /></Field>
                <Field label="Fit"><FitSelect value={it.fit} onChange={(v) => patch(i, { fit: v })} /></Field>
              </div>
              <Field label="Ribbon label (blank = number)"><Input value={it.badge ?? ""} onChange={(e) => patch(i, { badge: e.target.value || undefined })} className="h-8 text-xs" placeholder="Most popular" /></Field>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" size="sm" className="h-8 text-xs" disabled={options.length >= MAX_PICKED_GIFTS} onClick={() => setShowLibrary((v) => !v)}><Library className="w-3 h-3 mr-1" /> {showLibrary ? "Hide library" : "From library"}</Button>
          <Button variant="outline" size="sm" className="h-8 text-xs" disabled={options.length >= MAX_PICKED_GIFTS} onClick={() => set([...options, { name: "New gift", caption: "", imageUrl: "", imageAlt: "", fit: "contain" }])}><Plus className="w-3 h-3 mr-1" /> Blank gift</Button>
        </div>
        {showLibrary && <GiftLibrary taken={options.map((o) => (o.name ?? "").trim().toLowerCase())} full={options.length >= MAX_PICKED_GIFTS} onAdd={addFromLibrary} />}
        <p className="text-[10px] leading-relaxed text-muted-foreground">Adding or removing a gift updates the page's wording ("three gifts", "one of two") to match.</p>
      </PanelSection>
      <PanelSection title="Limited quantities">
        <Field label="Note under the gifts (blank hides it)">
          <Input value={props.limitedNote ?? DEFAULT_LIMITED_NOTE} onChange={(e) => update({ limitedNote: e.target.value })} className="h-8 text-xs" />
        </Field>
        <p className="text-[10px] leading-relaxed text-muted-foreground">On the live page, gifts the order sheet marks sold out are hidden and the wording adjusts ("one of two"); the builder still shows them.</p>
      </PanelSection>
      <PanelSection title="Buttons">
        <div className="grid grid-cols-2 gap-2">
          <Field label="Choose button"><Input value={props.chooseText ?? ""} onChange={(e) => update({ chooseText: e.target.value })} className="h-8 text-xs" /></Field>
          <Field label="Chosen label"><Input value={props.chosenText ?? ""} onChange={(e) => update({ chosenText: e.target.value })} className="h-8 text-xs" /></Field>
        </div>
        <Field label="Scroll to (the form's anchor)"><Input value={props.formAnchor ?? ""} onChange={(e) => update({ formAnchor: e.target.value })} className="h-8 text-xs" placeholder="#redeem" /></Field>
      </PanelSection>
      <PanelSection title="Colors">
        <ColorField label="Product tile" value={props.tileColor ?? ""} onChange={(v) => update({ tileColor: v || undefined })} />
        <InviteColorFields value={props} onChange={(p) => update(p)} />
      </PanelSection>
    </div>
  );
}

/* ── Form ────────────────────────────────────────────────────────────────── */
export function GiftFormPanel({ props, onChange, onApplyLayoutToAll, onSetRep, pageRep }: { props: GiftFormBlockProps; onChange: (p: GiftFormBlockProps) => void; onApplyLayoutToAll?: ApplyGiftLayout; onSetRep?: SetGiftRep; pageRep?: PageRep }) {
  const update = (p: Partial<GiftFormBlockProps>) => onChange({ ...props, ...p });
  return (
    <div className="space-y-3">
      <LayoutField value={props.layout} onChange={(v) => update({ layout: v })} onApplyToAll={onApplyLayoutToAll} />
      <HeaderFields props={props} update={update} blockType="gift-form" />
      {props.layout === "atelier" && (
        <PanelSection title="Atelier — selection summary" defaultOpen>
          <ListField label="Summary lines (Label: value)" hint="Shown under the chosen gift, like an order summary." value={props.summaryLines ?? []} onChange={(v) => update({ summaryLines: v })} />
        </PanelSection>
      )}
      <PanelSection title="The gift" defaultOpen>
        <Field label="Question"><Input value={props.giftLabel ?? ""} onChange={(e) => update({ giftLabel: e.target.value })} className="h-8 text-xs" /></Field>
        <ListField label="Gift names (blank = use the gift picker's)" hint="Leave empty so the names stay in one place — the picker above the form." value={props.options ?? []} onChange={(v) => update({ options: v })} />
        <Field label="Size question (blank = none)"><Input value={props.sizeLabel ?? ""} onChange={(e) => update({ sizeLabel: e.target.value })} className="h-8 text-xs" placeholder="Size (if it applies)" /></Field>
        <ListField label="Sizes" value={props.sizeOptions ?? []} onChange={(v) => update({ sizeOptions: v })} />
      </PanelSection>
      <PanelSection title="Button">
        <Field label="Submit button"><Input value={props.submitText ?? ""} onChange={(e) => update({ submitText: e.target.value })} className="h-8 text-xs" /></Field>
      </PanelSection>
      <PanelSection title="Pre-fill and tracking">
        <div className="grid grid-cols-2 gap-2">
          <Field label="First name"><Input value={props.prefillFirstName ?? ""} onChange={(e) => update({ prefillFirstName: e.target.value })} className="h-8 text-xs font-mono" placeholder="{{first_name}}" /></Field>
          <Field label="Last name"><Input value={props.prefillLastName ?? ""} onChange={(e) => update({ prefillLastName: e.target.value })} className="h-8 text-xs font-mono" placeholder="{{last_name}}" /></Field>
          <Field label="Email"><Input value={props.prefillEmail ?? ""} onChange={(e) => update({ prefillEmail: e.target.value })} className="h-8 text-xs font-mono" placeholder="{{email}}" /></Field>
          <Field label="Company"><Input value={props.prefillCompany ?? ""} onChange={(e) => update({ prefillCompany: e.target.value })} className="h-8 text-xs font-mono" placeholder="{{company}}" /></Field>
        </div>
        <p className="text-[10px] leading-relaxed text-muted-foreground">Step two starts filled in with these, so the recipient mostly just adds an address. Use tokens on templates for bulk-created pages; blank = start empty.</p>
      </PanelSection>
      <PanelSection title="Rep (notified on each submission)" defaultOpen>
        <PageRepSummary rep={pageRep} />
        <RepPicker
          label="Choose the rep for this page"
          hint="From Content Library → Team members. Fills the two fields below and the note's name, role, photo and calendar, so the page and its orders name the same rep. Works on team pages too: it doesn't change who can claim. On a template, leave the tokens: bulk-created pages fill them from each row's rep_email."
          onPick={(m) => (onSetRep ? onSetRep(m) : update(repPropsFor("gift-form", m) as Partial<GiftFormBlockProps>))}
        />
        <div className="grid grid-cols-2 gap-2">
          <Field label="Sent by (saved on the lead)"><Input value={props.sentBy ?? ""} onChange={(e) => update({ sentBy: e.target.value })} className="h-8 text-xs font-mono" placeholder="{{rep_name}}" /></Field>
          <Field label="Rep email"><Input value={props.repEmail ?? ""} onChange={(e) => update({ repEmail: e.target.value })} className="h-8 text-xs font-mono" placeholder="{{rep_email}}" /></Field>
        </div>
        <p className="text-[10px] leading-relaxed text-muted-foreground">Each submission emails the linked form's recipients plus this rep, as long as the address belongs to a rep in the Sales Reps library.</p>
      </PanelSection>
      <PanelSection title="Lead routing" defaultOpen={!!props.formId}>
        <GlobalFormPicker value={props.formId} onChange={(id) => update({ formId: id })} />
      </PanelSection>
      <PanelSection title="Who can claim" defaultOpen={!!props.claims}>
        <Field label="Claims per page">
          <select
            value={props.claims ?? "auto"}
            onChange={(e) => update({ claims: e.target.value === "auto" ? undefined : (e.target.value as "one" | "many") })}
            className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
          >
            <option value="auto">Automatic</option>
            <option value="one">One gift per page</option>
            <option value="many">Several people (team page)</option>
          </select>
        </Field>
        <p className="text-[10px] leading-relaxed text-muted-foreground">Automatic: a page made for one person (the gift wizard's pages) takes one claim; a page with no named recipient, like a team link a rep shares with a whole office, takes a claim from each person. Every claim goes to the gifting sheet and counts against stock.</p>
      </PanelSection>
      <PanelSection title="After submit">
        <Field label="Success headline"><Input value={props.successHeadline ?? ""} onChange={(e) => update({ successHeadline: e.target.value })} className="h-8 text-xs" /></Field>
        <Field label="Success message"><Textarea value={props.successMessage ?? ""} onChange={(e) => update({ successMessage: e.target.value })} rows={2} className="text-xs" /></Field>
        <Field label="Consent line"><Textarea value={props.consentText ?? ""} onChange={(e) => update({ consentText: e.target.value })} rows={2} className="text-xs" /></Field>
        <Field label="Lead source label"><Input value={props.source ?? ""} onChange={(e) => update({ source: e.target.value })} className="h-8 text-xs" placeholder="holiday-gift" /></Field>
        <p className="text-[10px] text-muted-foreground leading-relaxed">Leads land on this page's Leads tab with the gift, size and shipping fields. A rep's link with <span className="font-mono">?utm_content=name</span> is saved as the lead's Rep.</p>
      </PanelSection>
      <PanelSection title="Colors"><InviteColorFields value={props} onChange={(p) => update(p)} /></PanelSection>
    </div>
  );
}

/* ── Note ────────────────────────────────────────────────────────────────── */
export function GiftNotePanel({ props, onChange, onApplyLayoutToAll, onSetRep, pageRep }: { props: GiftNoteBlockProps; onChange: (p: GiftNoteBlockProps) => void; onApplyLayoutToAll?: ApplyGiftLayout; onSetRep?: SetGiftRep; pageRep?: PageRep }) {
  const update = (p: Partial<GiftNoteBlockProps>) => onChange({ ...props, ...p });
  return (
    <div className="space-y-3">
      <LayoutField value={props.layout} onChange={(v) => update({ layout: v })} onApplyToAll={onApplyLayoutToAll} />
      <BlockRefreshButton blockType="gift-note" fields={["kicker", "headline", "body"]} values={{ kicker: props.kicker ?? "", headline: props.headline ?? "", body: props.body ?? "" }} onApply={(u) => update(u)} />
      <PanelSection title="From (the rep sending it)" defaultOpen>
        <PageRepSummary rep={pageRep} />
        <RepPicker
          label="Choose the rep for this page"
          hint="From Content Library → Team members. Fills the name, role, photo and calendar here, and the rep saved on each order by the gift form."
          onPick={(m) => (onSetRep ? onSetRep(m) : update(repPropsFor("gift-note", m, props as unknown as Record<string, unknown>) as Partial<GiftNoteBlockProps>))}
        />
        <div className="grid grid-cols-2 gap-2">
          <Field label="Signature (name)"><Input value={props.signature ?? ""} onChange={(e) => update({ signature: e.target.value })} className="h-8 text-xs" /></Field>
          <Field label="Role"><Input value={props.repTitle ?? ""} onChange={(e) => update({ repTitle: e.target.value })} className="h-8 text-xs" /></Field>
        </div>
        <Field label="Headshot (fills the big photo on the card)"><ImagePicker value={props.repPhotoUrl ?? ""} onChange={(v) => update({ repPhotoUrl: v })} placeholder="Upload or paste image URL" /></Field>
        <Field label="Calendar link (blank hides it)"><Input value={props.calendarUrl ?? ""} onChange={(e) => update({ calendarUrl: e.target.value })} className="h-8 text-xs" placeholder="https://meetdandy.chilipiper.com/me/your-name" /></Field>
        <Field label="Calendar link text"><Input value={props.calendarText ?? ""} onChange={(e) => update({ calendarText: e.target.value })} className="h-8 text-xs" placeholder="Grab time on my calendar" /></Field>
      </PanelSection>
      <PanelSection title="The card" defaultOpen>
        <Field label="Greeting (blank hides it)">
          <Input value={props.greeting ?? ""} onChange={(e) => update({ greeting: e.target.value })} className="h-8 text-xs" placeholder="Hi {{first_name|there}}," />
          <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">Type the recipient's name, or keep <span className="font-mono">{"{{first_name|there}}"}</span> and add <span className="font-mono">?first_name=Gilberto</span> to the link you send.</p>
        </Field>
        <Field label="Personal line from the rep (blank hides it)">
          <Textarea value={props.personalNote ?? ""} onChange={(e) => update({ personalNote: e.target.value })} rows={2} className="text-xs" placeholder="{{personal_note}}" />
          <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">When filled, it replaces the note below on the live page (the builder shows both). Bulk-created pages fill <span className="font-mono">{"{{personal_note}}"}</span> from the spreadsheet; rows that leave it blank get the note below.</p>
        </Field>
        <Field label="Kicker"><Input value={props.kicker ?? ""} onChange={(e) => update({ kicker: e.target.value })} className="h-8 text-xs" /></Field>
        <Field label="Headline"><Textarea value={props.headline ?? ""} onChange={(e) => update({ headline: e.target.value })} rows={2} className="text-xs" /></Field>
        <Field label="Note"><Textarea value={props.body ?? ""} onChange={(e) => update({ body: e.target.value })} rows={4} className="text-xs" /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Sign-off"><Input value={props.signoff ?? ""} onChange={(e) => update({ signoff: e.target.value })} className="h-8 text-xs" placeholder="With thanks," /></Field>
          <Field label="Signature"><Input value={props.signature ?? ""} onChange={(e) => update({ signature: e.target.value })} className="h-8 text-xs" placeholder="The team" /></Field>
        </div>
        <Field label="Anchor id"><Input value={props.anchorId ?? ""} onChange={(e) => update({ anchorId: e.target.value })} className="h-8 text-xs" /></Field>
      </PanelSection>
      <PanelSection title="Photo (optional)">
        <Field label="Card photo (used when there is no headshot)"><ImagePicker value={props.imageUrl ?? ""} onChange={(v) => update({ imageUrl: v })} placeholder="Upload or paste image URL" /></Field>
        <Field label="Alt text"><Input value={props.imageAlt ?? ""} onChange={(e) => update({ imageAlt: e.target.value })} className="h-8 text-xs" /></Field>
        <Field label="Shape and framing">
          <PhotoFramer src={notePhotoOf(props).src} shape={props.imageShape} focus={props.imageFocus} onShape={(v) => update({ imageShape: v })} onFocus={(v) => update({ imageFocus: v })} />
        </Field>
      </PanelSection>
      <PanelSection title="Link under the card (optional)">
        <div className="grid grid-cols-2 gap-2">
          <Field label="Text"><Input value={props.linkText ?? ""} onChange={(e) => update({ linkText: e.target.value })} className="h-8 text-xs" /></Field>
          <Field label="URL"><Input value={props.linkUrl ?? ""} onChange={(e) => update({ linkUrl: e.target.value })} className="h-8 text-xs" placeholder="https://" /></Field>
        </div>
      </PanelSection>
      <PanelSection title="Holiday touches">
        <SnowField value={props.snow} onChange={(v) => update({ snow: v })} max={40} />
      </PanelSection>
      <PanelSection title="Colors"><InviteColorFields value={props} onChange={(p) => update(p)} /></PanelSection>
    </div>
  );
}
