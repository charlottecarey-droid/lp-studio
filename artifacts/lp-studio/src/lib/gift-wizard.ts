/**
 * Holiday gifting wizard (Sales Console). It builds from three designed pages
 * (holiday-gifts-premium / -mid / -swag, served by GET
 * /lp/programmatic/gift-sources) and restyles their gift blocks for the
 * chosen audience, layout and envelope, so editing a source page in the
 * builder changes what the wizard produces. Pure helpers only; the wizard's
 * answers + an optional uploaded list become rows for bulk-generate.
 */
import { parseBulkCsv, slugify, toCsv } from "@/lib/csv";
import { buildEmailPreviewHtml } from "@/lib/email-preview";
import { fixCountCopy, heroPhotoForGifts } from "@/lib/gift-copy";
import { normalizeFocus, photoShapeOf } from "@/blocks/gift/photo-frame";
import { notePhotoOf } from "@/blocks/gift/note-store";

export { fixCountCopy };

export type GiftTierId = "premium" | "mid" | "swag";
export type GiftAudience = "prospect" | "customer";
export type GiftLayoutChoice = "classic" | "atelier";

export interface GiftTier { id: GiftTierId; label: string; blurb: string }

export const GIFT_TIERS: GiftTier[] = [
  { id: "premium", label: "Premium", blurb: "AirPods kit or Meta Ray-Bans. For C-suite and regional leaders." },
  { id: "mid", label: "Mid-tier", blurb: "Candy, Yeti mug and wireless charger sets." },
  { id: "swag", label: "Dandy swag", blurb: "Everyday Dandy gear, with a size picker." },
];

export const tierById = (id: GiftTierId): GiftTier => GIFT_TIERS.find((t) => t.id === id) ?? GIFT_TIERS[0];

/**
 * Whose gift pages these are. Dandy tenants (the server's `isDandy` flag, never
 * the editable brand name) keep the Dandy copy and art; every other tenant gets
 * its own brand name, or neutral wording when it has none, and no Dandy art.
 */
export interface GiftBrand { name: string; isDandy: boolean }
export const DANDY_GIFT_BRAND: GiftBrand = { name: "Dandy", isDandy: true };
export function giftBrandOf(cfg: { brandName?: string | null; isDandy?: boolean } | null | undefined): GiftBrand {
  if (cfg?.isDandy === true) return DANDY_GIFT_BRAND;
  const name = (cfg?.brandName ?? "").trim();
  return { name: /dandy/i.test(name) ? "" : name, isDandy: false };
}

const NEUTRAL_TIERS: GiftTier[] = [
  { id: "premium", label: "Premium", blurb: "Top-tier gifts. For senior leaders." },
  { id: "mid", label: "Mid-tier", blurb: "Gift sets for everyone else." },
  { id: "swag", label: "Swag", blurb: "Everyday branded gear, with a size picker." },
];

/** The tier cards' names and blurbs for this brand (ids match GIFT_TIERS). */
export function giftTiersFor(brand: GiftBrand): GiftTier[] {
  return brand.isDandy ? GIFT_TIERS : NEUTRAL_TIERS;
}

export type GiftBlockProps = Record<string, unknown>;
/** The source page's gift blocks, keyed by block type (from gift-sources). */
export type GiftSourceBlocks = Record<string, GiftBlockProps>;

export interface GiftChoices {
  tier: GiftTierId | "custom"; audience: GiftAudience; layout: GiftLayoutChoice; envelope: boolean;
  /** Whose pages these are (default Dandy). */
  brand?: GiftBrand;
}

/** The headline that opens every gift page: the hero's, and the envelope card's when the page opens on an envelope. */
export const GIFT_HEADLINE = "Wishing you a\nwonderful new year.";

/** The hero's small tile on every wizard-made page. */
export const GIFT_HERO_SMALL_TILE = { secondaryImageUrl: "/images/kit/lab-tour-box.webp", secondaryImageAlt: "The forest-green Dandy box", secondaryImageFit: "cover" };

function prospectCopy(brand: GiftBrand): Record<string, GiftBlockProps> {
  return {
  "gift-hero": {
    kicker: brand.name ? `A holiday thank-you from ${brand.name}` : "A holiday thank-you",
    headline: "A small thank-you,\nno strings attached.",
    subheadline: "For your commitment to the industry. Choose your gift, tell us where to send it, and we'll take care of the rest.",
    navCtaText: "Accept my gift",
  },
  "gift-form": {
    kicker: "Accept your gift",
    subheadline: "No follow-up required.",
    submitText: "Accept my gift",
    consentText: "We'll only use these details to ship your gift.",
    successMessage: "Thank you, and happy holidays. Your gift ships before the holidays.",
  },
  "gift-note": {
    kicker: brand.name ? `A note from your ${brand.name} rep` : "A note from your rep",
    headline: GIFT_HEADLINE,
    body: brand.isDandy
      ? "I'm sending this as a small thank-you for your commitment to the industry and a reflection of how Dandy thinks about supporting DSOs: consistency across locations, quality at every touchpoint, and long-term value over quick wins.\n\nNo follow-up required. Just wishing you the best as we wrap up 2026 and head into the new year."
      : "I'm sending this as a small thank-you for your commitment to the industry and the work you do.\n\nNo follow-up required. Just wishing you the best as we wrap up 2026 and head into the new year.",
    signoff: "Happy holidays to you and yours,",
    calendarText: "If you ever want to compare notes, here's my calendar",
  },
  };
}

function atelierCopy(brand: GiftBrand): Record<string, GiftBlockProps> {
  return {
  "gift-hero": {
    layout: "atelier",
    // Blank = the tenant's own logo.
    logoUrlLight: brand.isDandy ? "/dandy-logo.svg" : "",
    heroArt: "auto", // the source page's product photo when it has one, else the gift boxes
    announcement: "Complimentary delivery · Ships before the holidays",
    kicker: "The 2026 holiday collection",
  },
  "gift-picker": { layout: "atelier" },
  "gift-form": { layout: "atelier" },
  "gift-note": { layout: "atelier" },
  };
}

/** Lead source label, e.g. holiday-gift-prospect / holiday-gift-mid-customer / holiday-swag-prospect. */
export function giftSourceLabel(tier: GiftTierId | "custom", audience: GiftAudience): string {
  if (tier === "custom") return `holiday-gift-custom-${audience}`;
  return `${tier === "swag" ? "holiday-swag" : tier === "mid" ? "holiday-gift-mid" : "holiday-gift"}-${audience}`;
}

/**
 * Per-block props for bulk-generate's `gifts`: the source page's props, then
 * the audience copy, the layout, the envelope switch, and the personalisation
 * tokens every recipient page needs (rep, recipient name, personal note).
 */
export function buildGiftProps(source: GiftSourceBlocks, c: GiftChoices): Record<string, GiftBlockProps> {
  const out: Record<string, GiftBlockProps> = {};
  const brand = c.brand ?? DANDY_GIFT_BRAND;
  const PROSPECT_COPY = prospectCopy(brand);
  const ATELIER_COPY = atelierCopy(brand);
  const from = brand.name || "us";
  for (const type of ["gift-hero", "gift-picker", "gift-form", "gift-note"]) {
    if (!source[type]) continue;
    let p: GiftBlockProps = { ...source[type] };
    if (c.audience === "prospect") p = { ...p, ...PROSPECT_COPY[type] };
    // The prospect hero sub-line says "Choose your gift"; a lone gift has nothing to choose.
    if (type === "gift-hero" && Array.isArray(source["gift-picker"]?.options) && (source["gift-picker"].options as unknown[]).length === 1) {
      p.subheadline = singleHeroSub(c.audience, brand);
    }
    if (c.layout === "atelier") {
      p = { ...p, ...ATELIER_COPY[type] };
      // Customer notes read "wonderful year" in Atelier; the prospect headline already fits.
      if (type === "gift-note" && c.audience === "customer") p.headline = "Thank you for\na wonderful year.";
    } else {
      p.layout = "classic";
    }
    if (type === "gift-hero") {
      // One headline at the top of every gift page, whatever the audience, layout or gift count.
      p.headline = GIFT_HEADLINE;
      // Dandy: the small tile is always the green Dandy box, never a gift photo (a source page's
      // own small tile can show a gift that isn't among the ones picked for this page). Other
      // tenants keep their source page's own tile: the Dandy box is Dandy's art.
      if (brand.isDandy) Object.assign(p, GIFT_HERO_SMALL_TILE);
      p.envelopeIntro = c.envelope;
      p.tagTo = "To {{first_name|you}}";
      p.tagFrom = `From {{rep_first_name|${from}}}`;
      p.envelopeTo = "For {{first_name|you}}";
    }
    if (type === "gift-form") {
      Object.assign(p, {
        source: giftSourceLabel(c.tier, c.audience),
        prefillFirstName: "{{first_name}}", prefillLastName: "{{last_name}}", prefillEmail: "{{email}}", prefillCompany: "{{company}}",
        sentBy: "{{rep_name}}", repEmail: "{{rep_email}}",
        summaryLines: ["Delivery: Complimentary", "Arrives: Before the holidays", brand.name ? `From: {{rep_name|Your ${brand.name} team}}` : "From: {{rep_name|Your team}}"],
      });
    }
    if (type === "gift-note") {
      // The envelope's card opens the page with the note's headline, so it carries the page headline there.
      if (c.envelope) p.headline = GIFT_HEADLINE;
      Object.assign(p, {
        greeting: "Hi {{first_name|there}},", personalNote: "{{personal_note}}",
        signature: brand.name ? `{{rep_name|Your ${brand.name} rep}}` : "{{rep_name|Your rep}}", repTitle: "{{rep_title}}", calendarUrl: "{{rep_calendar}}",
        // No thumbnail by the name: bulk-generate puts the rep's headshot in the card's big picture
        // (imageUrl) per page. The source page's picture is someone's headshot, so it is cleared
        // here: a rep with no headshot gets no picture rather than another person's face.
        repPhotoUrl: "", imageUrl: "", imageAlt: "",
        calendarText: p.calendarText || "Grab time on my calendar",
      });
    }
    out[type] = p;
  }
  return out;
}

export interface PickableGift { key: string; tier: GiftTierId; name: string; caption: string; imageUrl: string; option: Record<string, unknown> }

/** Every gift across the three source pages, for the pick-your-own step. */
export function allGifts(sources: Partial<Record<GiftTierId, { blocks: GiftSourceBlocks }>> | null): PickableGift[] {
  const out: PickableGift[] = [];
  for (const t of GIFT_TIERS) {
    const opts = sources?.[t.id]?.blocks?.["gift-picker"]?.options;
    if (!Array.isArray(opts)) continue;
    for (const o of opts as Array<Record<string, unknown>>) {
      const name = String(o.name ?? "");
      if (name) out.push({ key: `${t.id}::${name}`, tier: t.id, name, caption: String(o.caption ?? ""), imageUrl: String(o.imageUrl ?? ""), option: o });
    }
  }
  return out;
}

export const MAX_PICKED_GIFTS = 8;
function singleHeroSub(audience: GiftAudience, brand: GiftBrand): string {
  if (audience === "prospect") return "For your commitment to the industry. Tell us where to send it, and we'll take care of the rest.";
  return `${brand.name ? `A thank-you from your ${brand.name} team.` : "A thank-you from all of us."} Tell us where to send it, and we'll take care of the rest.`;
}

/**
 * The source blocks for a hand-picked set of gifts: the base page's blocks
 * (its look, hero photo and copy), with the picker showing exactly the
 * picked gifts and the size select present only if a swag gift is among them.
 */
export function composeSource(
  sources: Partial<Record<GiftTierId, { blocks: GiftSourceBlocks }>>,
  picked: PickableGift[],
  baseTier: GiftTierId,
  brand: GiftBrand = DANDY_GIFT_BRAND,
): GiftSourceBlocks {
  const base = sources[baseTier]?.blocks ?? {};
  const n = picked.length;
  const out: GiftSourceBlocks = {};
  for (const [type, props] of Object.entries(base)) out[type] = { ...props };
  if (out["gift-picker"]) {
    out["gift-picker"] = { ...out["gift-picker"], options: picked.map((g) => g.option), headline: fixCountCopy(out["gift-picker"].headline, n) };
  }
  if (out["gift-hero"]) {
    // The big photo must be a gift this page offers: keep the base page's if it is one, else show a picked gift (the base tier's first).
    const photo = heroPhotoForGifts([...picked.filter((g) => g.tier === baseTier), ...picked.filter((g) => g.tier !== baseTier)].map((g) => g.option), out["gift-hero"].heroImageUrl);
    if (photo) Object.assign(out["gift-hero"], photo);
    for (const k of ["ctaText", "subheadline"]) out["gift-hero"][k] = fixCountCopy(out["gift-hero"][k], n);
    if (Array.isArray(out["gift-hero"].facts)) {
      out["gift-hero"].facts = (out["gift-hero"].facts as Array<{ label?: unknown }>).map((f) => ({ ...f, label: fixCountCopy(f.label, n) }));
    }
  }
  if (n === 1) {
    // A lone gift is featured, not offered as a choice: no "choose one" / "your gift." phrasing.
    if (out["gift-picker"]) {
      Object.assign(out["gift-picker"], {
        kicker: "Your gift",
        headline: "A gift,\njust for you.",
        subheadline: "It ships straight to you. Claim it below and tell us where to send it.",
        chooseText: "Claim this gift",
      });
    }
    if (out["gift-hero"]) {
      Object.assign(out["gift-hero"], {
        headline: "A gift,\nfrom us to you.",
        subheadline: singleHeroSub("customer", brand),
        ctaText: "See your gift",
        chooseGiftText: "See your gift",
      });
    }
    if (out["gift-form"]) {
      Object.assign(out["gift-form"], { giftLabel: "Your gift", stepOneTitle: "Your gift", nextSteps: ["Confirm your gift", "Tell us who you are", "Give us a shipping address"] });
    }
  }
  if (out["gift-form"]) {
    const swagForm = sources.swag?.blocks?.["gift-form"];
    const hasSwag = picked.some((g) => g.tier === "swag");
    out["gift-form"] = {
      ...out["gift-form"],
      subheadline: fixCountCopy(out["gift-form"].subheadline, n),
      sizeOptions: hasSwag ? ((swagForm?.sizeOptions as string[] | undefined) ?? ["XS", "S", "M", "L", "XL", "XXL"]) : [],
      sizeLabel: hasSwag ? String(swagForm?.sizeLabel || "Size (if it applies)") : "",
    };
  }
  return out;
}

/** Tier with the most picked gifts (ties go to the earlier tier), as the page's base look. */
export function majorityTier(picked: PickableGift[]): GiftTierId {
  const counts = new Map<GiftTierId, number>();
  for (const g of picked) counts.set(g.tier, (counts.get(g.tier) ?? 0) + 1);
  let best: GiftTierId = "premium", n = -1;
  for (const t of GIFT_TIERS) if ((counts.get(t.id) ?? 0) > n) { best = t.id; n = counts.get(t.id) ?? 0; }
  return best;
}

type PageBlock = { type?: unknown; props?: unknown };
const propsOf = (blocks: unknown[], type: string): GiftBlockProps | undefined => {
  const b = blocks.find((x) => !!x && typeof x === "object" && (x as PageBlock).type === type) as PageBlock | undefined;
  return b?.props && typeof b.props === "object" ? (b.props as GiftBlockProps) : undefined;
};

/** Which pickable gifts an existing gift page offers now (matched by name), to pre-select "Change gifts". */
export function pickedKeysOnPage(blocks: unknown[], gifts: PickableGift[]): string[] {
  const opts = propsOf(blocks, "gift-picker")?.options;
  const names = Array.isArray(opts) ? opts.map((o) => String((o as { name?: unknown })?.name ?? "").trim().toLowerCase()).filter(Boolean) : [];
  const keys: string[] = [];
  for (const n of names) {
    const g = gifts.find((x) => x.name.trim().toLowerCase() === n && !keys.includes(x.key));
    if (g) keys.push(g.key);
  }
  return keys;
}

/**
 * "Change gifts" on a page the wizard already made: rebuild its hero, picker
 * and form exactly as the wizard would for the newly picked gifts, keeping the
 * page's own audience, layout and envelope. The note (the rep's words and
 * headshot) is left alone, and the form keeps the rep it notifies. Null when
 * the page has no gift picker or nothing is picked.
 */
export function changeGiftsOnPage(
  blocks: unknown[],
  sources: Partial<Record<GiftTierId, { blocks: GiftSourceBlocks }>>,
  picked: PickableGift[],
  baseTier: GiftTierId,
  brand: GiftBrand = DANDY_GIFT_BRAND,
): unknown[] | null {
  if (picked.length === 0 || !propsOf(blocks, "gift-picker") || !sources[baseTier]) return null;
  const hero = propsOf(blocks, "gift-hero");
  const form = propsOf(blocks, "gift-form");
  const tiers = new Set(picked.map((g) => g.tier));
  const wholeTier = tiers.size === 1 && picked.length === allGifts(sources).filter((g) => g.tier === baseTier).length;
  const next = buildGiftProps(composeSource(sources, picked, baseTier, brand), {
    brand,
    tier: wholeTier ? baseTier : "custom",
    audience: String(form?.source ?? "").endsWith("-prospect") ? "prospect" : "customer",
    layout: (hero ?? form ?? {}).layout === "atelier" ? "atelier" : "classic",
    envelope: hero?.envelopeIntro === true,
  });
  return blocks.map((b) => {
    const block = b as PageBlock | null;
    const type = typeof block?.type === "string" ? block.type : "";
    if (!["gift-hero", "gift-picker", "gift-form"].includes(type) || !next[type]) return b;
    const props = { ...next[type] };
    if (type === "gift-form" && form) {
      // Set per page when it was made: the rep on the order, and where the lead routes.
      for (const k of ["sentBy", "repEmail", "formId"]) if (form[k] !== undefined && form[k] !== "") props[k] = form[k];
    }
    return { ...(block as object), props };
  });
}

/** The longest note a rep can write (the wizard's limit too). */
export const MAX_GIFT_NOTE = 600;
const NOTE_TOKEN = /^\{\{\s*personal_note\s*(\|[^{}]*)?\}\}$/;

/**
 * The rep's own note on a gift page, for "Edit note". Wizard-made pages keep
 * the words in the page's `personal_note` detail and the card points at it;
 * a note typed in the builder sits on the card itself. Null when the page has
 * no note card.
 */
export function noteOnPage(blocks: unknown[], pageVariables: unknown): { note: string; fromVariable: boolean } | null {
  const card = propsOf(blocks, "gift-note");
  if (!card) return null;
  const onCard = typeof card.personalNote === "string" ? card.personalNote.trim() : "";
  if (NOTE_TOKEN.test(onCard)) {
    const vars = pageVariables && typeof pageVariables === "object" && !Array.isArray(pageVariables) ? (pageVariables as Record<string, unknown>) : {};
    return { note: typeof vars.personal_note === "string" ? vars.personal_note.trim() : "", fromVariable: true };
  }
  // Any other lone {{token}} never shows on the live page, so it reads as no note.
  return { note: /^\{\{[^{}]*\}\}$/.test(onCard) ? "" : onCard, fromVariable: false };
}

/**
 * What to save so a gift page shows `note` (blank = back to the standard
 * message): the page's `personal_note` detail when the card points at it,
 * else the card's own text. Only the changed part is returned. Null when the
 * page has no note card.
 */
export function setNoteOnPage(blocks: unknown[], pageVariables: unknown, note: string): { blocks?: unknown[]; pageVariables?: Record<string, string> } | null {
  const now = noteOnPage(blocks, pageVariables);
  if (!now) return null;
  const text = note.trim().slice(0, MAX_GIFT_NOTE);
  if (now.fromVariable) {
    const vars = pageVariables && typeof pageVariables === "object" && !Array.isArray(pageVariables) ? (pageVariables as Record<string, string>) : {};
    return { pageVariables: { ...vars, personal_note: text } };
  }
  let done = false;
  return {
    blocks: blocks.map((b) => {
      const block = b as PageBlock | null;
      if (done || block?.type !== "gift-note") return b;
      done = true;
      return { ...(block as object), props: { ...((block.props as object) ?? {}), personalNote: text } };
    }),
  };
}

/** Gift names on the source page, for the tier cards. */
export function giftNames(source: GiftSourceBlocks | undefined): string[] {
  const opts = source?.["gift-picker"]?.options;
  return Array.isArray(opts) ? opts.map((o) => String((o as { name?: unknown }).name ?? "")).filter(Boolean) : [];
}

/** Columns of the upload (a rep_email / personal_note left blank uses the wizard's answers). */
export const WIZARD_COLUMNS = [
  { key: "first_name", required: true, hint: "Recipient's first name (greets them on the page)" },
  { key: "last_name", required: false, hint: "Recipient's last name" },
  { key: "company", required: true, hint: "Their company" },
  { key: "email", required: false, hint: "Pre-fills the claim form" },
  { key: "personal_note", required: false, hint: "Overrides the wizard's note for this person" },
  { key: "rep_email", required: false, hint: "Overrides the wizard's rep for this person (must be in Sales Reps)" },
  { key: "sf_account_id", required: false, hint: "Salesforce Account ID (001…): files the contact under that account and fills the tracking sheets" },
] as const;

export interface WizardRow { slug: string; variables: Record<string, string> }

export function wizardCsvTemplate(): string {
  const headers = WIZARD_COLUMNS.map((c) => c.key);
  const sample = ["Jordan", "Lee", "Acme Group", "jordan@example.com", "", "", "001Po00000EXAMPLE"];
  return toCsv([headers, sample]);
}

/** Parse an upload; rows missing a required field come back as problems, not rows. */
export function parseWizardCsv(text: string): { rows: WizardRow[]; problems: string[] } {
  const parsed = parseBulkCsv(text);
  const problems: string[] = [];
  const rows: WizardRow[] = [];
  parsed.forEach((r, i) => {
    const v = r.variables;
    const missing = WIZARD_COLUMNS.filter((c) => c.required && !(v[c.key] ?? "").trim()).map((c) => c.key);
    if (missing.length) { problems.push(`Row ${i + 2}: missing ${missing.join(", ")}`); return; }
    rows.push({ slug: r.slug, variables: v });
  });
  return { rows, problems };
}

/** Fill each row's rep and note from the wizard when the row leaves them blank. */
export function applyWizardDefaults(rows: WizardRow[], repEmail: string, note: string): WizardRow[] {
  return rows.map((r) => {
    const variables = { ...r.variables };
    if (!(variables.rep_email ?? "").trim() && repEmail) variables.rep_email = repEmail;
    if (!(variables.personal_note ?? "").trim() && note.trim()) variables.personal_note = note.trim();
    return { ...r, variables };
  });
}

/** One recipient typed into the wizard (no upload). Null until the required fields are filled. */
export function manualRow(v: Record<string, string>): WizardRow | null {
  const variables: Record<string, string> = {};
  for (const c of WIZARD_COLUMNS) variables[c.key] = (v[c.key] ?? "").trim();
  // The account picked from the list (the server files the contact under it).
  for (const k of ["account_id", "sf_account_id"]) if ((v[k] ?? "").trim()) variables[k] = v[k].trim();
  if (WIZARD_COLUMNS.some((c) => c.required && !variables[c.key])) return null;
  const slug = slugify([variables.first_name, variables.last_name, variables.company].filter(Boolean).join(" "));
  return slug ? { slug, variables } : null;
}

export interface RepForm {
  name: string; role: string; email: string; phone: string; calendar: string; photo: string;
  /** How the photo is cut on the card (portrait / square / landscape) and what stays in view ("x% y%"). */
  photoShape?: string; photoFocus?: string;
}
export interface RawLibraryRow { id: number; name?: string; content?: Record<string, unknown> }

/**
 * Save a rep's own details to the Sales Reps library. If records already exist
 * for the email (the library can hold duplicates per rep), every one of them is
 * updated with the NON-EMPTY form values, so a blank field never erases what's
 * on file and the headshot lands on whichever record the directory reads first.
 * Otherwise one new record is created (name required). Null when there is
 * nothing to save.
 */
export function planRepSave(rows: RawLibraryRow[], f: RepForm):
  | { error: string }
  | { create: { name: string; content: Record<string, unknown> } }
  | { updates: Array<{ id: number; name: string; content: Record<string, unknown> }> } {
  const email = f.email.trim().toLowerCase();
  if (!email || !email.includes("@")) return { error: "Enter your work email." };
  const edits: Record<string, string> = {};
  if (f.name.trim()) edits.name = f.name.trim();
  if (f.role.trim()) edits.role = f.role.trim();
  if (f.phone.trim()) edits.phone = f.phone.trim();
  if (f.calendar.trim()) edits.chilipiperUrl = f.calendar.trim();
  if (f.photo.trim()) edits.photo = f.photo.trim();
  if (f.photoShape?.trim()) edits.photoShape = photoShapeOf(f.photoShape);
  if (f.photoFocus?.trim()) edits.photoFocus = normalizeFocus(f.photoFocus);
  const matches = rows.filter((r) => String(r.content?.email ?? "").trim().toLowerCase() === email);
  if (matches.length === 0) {
    if (!edits.name) return { error: "Enter your name." };
    return { create: { name: edits.name, content: { ...edits, email } } };
  }
  if (Object.keys(edits).length === 0) return { error: "Add a headshot or some details to save." };
  return {
    updates: matches.map((r) => ({
      id: r.id,
      name: edits.name ?? r.name ?? String(r.content?.name ?? ""),
      content: { ...(r.content ?? {}), ...edits, email: String(r.content?.email ?? email) },
    })),
  };
}

export interface LinkExportItem {
  variables: Record<string, string>;
  status: string;
  /** The recipient's hotlink. */
  link: string;
  /** Absolute URL of the page's preview card, once captured ("" until then). */
  previewImage: string;
  /** Caption under the pasted card; "" = the built-in default. */
  linkLabel: string;
}

/**
 * The email a rep sends with a gift page (the Send button on the wizard's
 * results). Short on purpose: the page carries the note and the gifts, and the
 * page picture + link sit right under this text, so each ends on a colon.
 * The rep can edit both parts before sending.
 */
export function giftEmailTemplate(audience: GiftAudience, opts: { firstName?: string | null; giftCount: number }): { subject: string; message: string } {
  const first = (opts.firstName ?? "").trim().split(/\s+/)[0] ?? "";
  const hi = `Hi ${first && !first.includes("@") ? first : "there"},`;
  const claim = opts.giftCount === 1 ? "Just tell us where to send it. It takes about a minute:" : "Pick the one you'd like and tell us where to send it. It takes about a minute:";
  if (audience === "prospect") {
    return {
      subject: "A small holiday gift, no strings attached",
      message: `${hi}\n\nHappy holidays. I wanted to send you a small gift as a thank-you for the work you do. There's no catch, and no follow-up required.\n\n${claim}`,
    };
  }
  return {
    subject: "A holiday thank-you from me to you",
    message: `${hi}\n\nThank you for being such a great partner this year. I wanted to send you a holiday gift to say it properly.\n\n${claim}`,
  };
}

/**
 * The same email for a page that already exists (Send on My gift pages): the
 * audience and gift count are read off the page's own blocks.
 */
export function emailDraftForPage(blocks: unknown[], firstName?: string | null): { subject: string; message: string } {
  const opts = propsOf(blocks, "gift-picker")?.options;
  return giftEmailTemplate(String(propsOf(blocks, "gift-form")?.source ?? "").endsWith("-prospect") ? "prospect" : "customer", {
    firstName,
    // A page whose gifts can't be read gets the "pick one" wording, which is right for most pages.
    giftCount: Array.isArray(opts) && opts.length > 0 ? opts.length : 2,
  });
}

/** Stands in for the recipient's first name in a message written once for many people (Send all). */
export const FIRST_NAME_TOKEN = "{{first_name}}";

/** Put one recipient's first name into a shared message; no name reads "there", never a blank. */
export function fillFirstName(text: string, firstName: string | null | undefined): string {
  const first = (firstName ?? "").trim().split(/\s+/)[0] ?? "";
  return text.replace(/\{\{\s*first_name\s*\}\}/gi, first && !first.includes("@") ? first : "there");
}

export const LINK_EXPORT_HEADER = ["first_name", "last_name", "company", "email", "rep_email", "status", "link", "preview_image", "email_html"];

/**
 * The rep's links export. `email_html` is the same linked-preview snippet the
 * "Copy email preview" button puts on the clipboard (image that clicks through
 * to the hotlink + a text link), for sequence tools that take an HTML field.
 * Gmail's compose box won't render pasted HTML source, so reps paste from the
 * button there; rows whose preview isn't captured yet leave both columns blank.
 */
export function buildLinksCsv(items: LinkExportItem[], opts: { outreachFields?: boolean } = {}): string {
  // The two preview columns are only for sequence tools; the rep opts in to them.
  const cols = opts.outreachFields === false ? LINK_EXPORT_HEADER.length - 2 : LINK_EXPORT_HEADER.length;
  const rows = items.map((it) => {
    const v = it.variables;
    const html = it.previewImage ? buildEmailPreviewHtml({ pageUrl: it.link, imageUrl: it.previewImage, title: it.linkLabel || null }) : "";
    return [v.first_name ?? "", v.last_name ?? "", v.company ?? "", v.email ?? "", v.rep_email ?? "", it.status, it.link, it.previewImage, html];
  });
  return toCsv([LINK_EXPORT_HEADER, ...rows].map((r) => r.slice(0, cols)));
}

/** The card photo on a page the wizard made: what shows, its shape and framing. Null when the page has no note card. */
export function photoOnPage(blocks: unknown[]): { src: string; alt: string; shape: string; focus: string } | null {
  const b = blocks.find((x) => (x as { type?: string })?.type === "gift-note") as { props?: Record<string, unknown> } | undefined;
  if (!b?.props) return null;
  const p = b.props as { repPhotoUrl?: string; imageUrl?: string; imageAlt?: string; signature?: string; imageShape?: string; imageFocus?: string };
  const photo = notePhotoOf(p);
  return { src: photo.src, alt: photo.alt, shape: photoShapeOf(p.imageShape), focus: normalizeFocus(p.imageFocus) };
}

/**
 * Write a new card photo, shape and framing onto every gift-note block. A new
 * picture replaces the headshot it was showing (same as the builder). Null
 * when the page has no note card.
 */
export function setPhotoOnPage(blocks: unknown[], next: { src: string; alt?: string; shape: string; focus: string }): unknown[] | null {
  if (!blocks.some((x) => (x as { type?: string })?.type === "gift-note")) return null;
  return blocks.map((x) => {
    const b = x as { type?: string; props?: Record<string, unknown> };
    if (b?.type !== "gift-note") return x;
    const props = { ...(b.props ?? {}) };
    const cur = notePhotoOf(props as { repPhotoUrl?: string; imageUrl?: string; imageAlt?: string; signature?: string });
    if (next.src.trim() !== cur.src) {
      props.imageUrl = next.src.trim();
      props.repPhotoUrl = "";
      props.imageAlt = next.alt ?? cur.alt;
    }
    props.imageShape = photoShapeOf(next.shape);
    props.imageFocus = normalizeFocus(next.focus);
    return { ...b, props };
  });
}
