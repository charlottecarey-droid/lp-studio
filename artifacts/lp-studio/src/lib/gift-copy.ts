/**
 * Copy that depends on how many gifts a recipient can actually pick: the
 * gifting wizard bakes it in when a rep picks fewer than three gifts, and the
 * live page re-applies it when sold-out gifts are hidden.
 */
const COUNT_WORD = ["", "one", "two", "three", "four", "five", "six", "seven", "eight"];
const NUM = "two|three|four|five|six|seven|eight";

const cased = (from: string, to: string) => (from[0] === from[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to);

/**
 * Swap "one of three" / "three gifts" style copy for the real number of gifts.
 * Reads whatever number the text says now (two to eight), so it works
 * again after a gift is added or removed, and keeps a leading capital.
 */
export function fixCountCopy(text: unknown, n: number): unknown {
  if (typeof text !== "string" || n < 1) return text;
  if (n === 1) {
    return text
      .replace(new RegExp(`\\b(choose|pick) one of (${NUM})\\b`, "gi"), "$1 your gift")
      .replace(new RegExp(`\\bthe (${NUM}) gifts\\b`, "gi"), "your gift")
      .replace(new RegExp(`\\b(${NUM}) gifts\\b`, "gi"), "your gift");
  }
  const w = COUNT_WORD[n] ?? String(n);
  return text
    .replace(new RegExp(`\\b(one of )(${NUM})\\b`, "gi"), (_m, lead: string) => lead + w)
    .replace(new RegExp(`\\b(${NUM})( gifts| to choose from)\\b`, "gi"), (_m, num: string, rest: string) => cased(num, w) + rest);
}

/**
 * Picker grid columns for n cards: 4 per row at most, and 5–6 cards sit in
 * rows of 3 so the last row is never a lone card.
 */
export function giftGridCols(n: number): string {
  if (n >= 7 || n === 4) return "md:grid-cols-2 lg:grid-cols-4";
  if (n >= 5) return "md:grid-cols-2 lg:grid-cols-3";
  return n === 3 ? "md:grid-cols-3" : "md:grid-cols-2";
}

/** The picker's header when one gift is left: a featured gift, not a choice. */
export const SINGLE_GIFT_PICKER_COPY = {
  kicker: "Your gift",
  headline: "A gift,\njust for you.",
  subheadline: "It ships straight to you. Claim it below and tell us where to send it.",
  chooseText: "Claim this gift",
};

/** Shown under the picker unless a page sets `limitedNote` to "". */
export const DEFAULT_LIMITED_NOTE = "Quantities are limited. Gifts are available while supplies last.";

/**
 * Hero copy when some gifts are hidden as sold out. `remaining` < `total`
 * only; with one left the "Pick the gift…" headline would be wrong, so it
 * becomes the featured-gift line.
 */
export function adaptHeroCopy<T extends Record<string, unknown>>(props: T, remaining: number): T {
  const out: Record<string, unknown> = { ...props };
  for (const k of ["subheadline", "ctaText"]) out[k] = fixCountCopy(out[k], remaining);
  if (Array.isArray(out.facts)) out.facts = (out.facts as Array<{ label?: unknown }>).map((f) => ({ ...f, label: fixCountCopy(f.label, remaining) }));
  if (remaining === 1) {
    if (typeof out.headline === "string" && /^pick\b/i.test(out.headline)) out.headline = "A gift,\nfrom us to you.";
    out.chooseGiftText = "See your gift";
  }
  return out as T;
}

type GiftOptionLike = { name?: unknown; imageUrl?: unknown; imageAlt?: unknown; fit?: unknown };

/**
 * The hero's big photo for a set of gifts: null when `current` already is one
 * of the gifts' photos (or no gift has a photo), else the first gift that has
 * one, as the hero props to set.
 */
export function heroPhotoForGifts(options: unknown[], current: unknown): { heroImageUrl: string; heroImageAlt: string; heroImageFit: string } | null {
  const gifts = (options as GiftOptionLike[]).filter((o) => o && typeof o.imageUrl === "string" && o.imageUrl);
  if (gifts.length === 0 || gifts.some((o) => o.imageUrl === current)) return null;
  const g = gifts[0];
  return { heroImageUrl: String(g.imageUrl), heroImageAlt: String(g.imageAlt || g.name || ""), heroImageFit: g.fit === "cover" ? "cover" : "contain" };
}

/** The picker's header when there is a choice (what a single-gift page goes back to). */
export const MULTI_GIFT_PICKER_COPY = {
  kicker: "Choose one",
  headline: "Three gifts.\nOne is yours.",
  subheadline: "Each one ships straight to you. Pick your favorite, then tell us where to send it.",
  chooseText: "Choose this one",
};

type AnyBlock = { id?: unknown; type?: unknown; props?: unknown };
const asProps = (b: AnyBlock): Record<string, unknown> => (b.props && typeof b.props === "object" ? (b.props as Record<string, unknown>) : {});
const SINGLE_FORM = { giftLabel: "Your gift", stepOneTitle: "Your gift", firstStep: "Confirm your gift" };
const MULTI_FORM = { giftLabel: "Which gift would you like?", stepOneTitle: "Your pick", firstStep: "Pick your gift" };

/**
 * Make a page's wording match the number of gifts it offers now: "three
 * gifts" / "one of three" on the hero, picker and form follow `n`, a page
 * down to one gift features it instead of offering a choice, and a page back
 * up from one gift gets its choice wording back. Other text is left alone.
 */
export function recountGiftBlocks<T extends AnyBlock>(blocks: T[], n: number): T[] {
  if (n < 1) return blocks;
  return blocks.map((b) => {
    const p = asProps(b);
    if (b.type === "gift-picker") {
      let next: Record<string, unknown> = { ...p };
      const wasSingle = p.headline === SINGLE_GIFT_PICKER_COPY.headline;
      if (n === 1) next = { ...next, ...SINGLE_GIFT_PICKER_COPY };
      else {
        if (wasSingle) next = { ...next, ...MULTI_GIFT_PICKER_COPY };
        for (const k of ["headline", "subheadline"]) next[k] = fixCountCopy(next[k], n);
      }
      return { ...b, props: next };
    }
    if (b.type === "gift-hero") {
      const next: Record<string, unknown> = { ...p };
      if (n === 1) {
        Object.assign(next, { ctaText: "See your gift", chooseGiftText: "See your gift" });
      } else {
        if (next.ctaText === "See your gift") next.ctaText = "See the three gifts";
        if (next.chooseGiftText === "See your gift") next.chooseGiftText = "Choose your gift";
      }
      for (const k of ["subheadline", "ctaText"]) next[k] = fixCountCopy(next[k], n);
      if (Array.isArray(next.facts)) next.facts = (next.facts as Array<{ label?: unknown }>).map((f) => ({ ...f, label: fixCountCopy(f?.label, n) }));
      return { ...b, props: next };
    }
    if (b.type === "gift-form") {
      const next: Record<string, unknown> = { ...p, subheadline: fixCountCopy(p.subheadline, n) };
      const [from, to] = n === 1 ? [MULTI_FORM, SINGLE_FORM] : [SINGLE_FORM, MULTI_FORM];
      if (next.giftLabel === from.giftLabel) next.giftLabel = to.giftLabel;
      if (next.stepOneTitle === from.stepOneTitle) next.stepOneTitle = to.stepOneTitle;
      if (Array.isArray(next.nextSteps)) next.nextSteps = (next.nextSteps as unknown[]).map((st, i) => (i === 0 && st === from.firstStep ? to.firstStep : st));
      return { ...b, props: next };
    }
    return b;
  });
}

/**
 * Builder: replace one picker's gifts. When the number of gifts changed, the
 * page's count wording follows (see recountGiftBlocks). `form` carries the
 * size picker a library swag gift needs; it only fills a form that has none.
 */
export function setGiftOptionsOnPage<T extends AnyBlock>(
  blocks: T[],
  pickerId: unknown,
  options: unknown[],
  form?: { sizeOptions?: string[]; sizeLabel?: string },
): T[] {
  const picker = blocks.find((b) => b.id === pickerId && b.type === "gift-picker");
  if (!picker) return blocks;
  const before = Array.isArray(asProps(picker).options) ? (asProps(picker).options as unknown[]).length : 0;
  let next = blocks.map((b) => (b === picker ? { ...b, props: { ...asProps(b), options } } : b));
  // A hero photo that showed one of this page's gifts follows the gifts: if that gift is gone, show one that is offered.
  const oldPhotos = (Array.isArray(asProps(picker).options) ? (asProps(picker).options as GiftOptionLike[]) : []).map((o) => o?.imageUrl).filter(Boolean);
  next = next.map((b) => {
    if (b.type !== "gift-hero" || !oldPhotos.includes(asProps(b).heroImageUrl)) return b;
    const photo = heroPhotoForGifts(options, asProps(b).heroImageUrl);
    return photo ? { ...b, props: { ...asProps(b), ...photo } } : b;
  });
  if (options.length !== before) next = recountGiftBlocks(next, options.length);
  if (form?.sizeOptions?.length) {
    next = next.map((b) => {
      const p = asProps(b);
      if (b.type !== "gift-form" || (Array.isArray(p.sizeOptions) && p.sizeOptions.length > 0)) return b;
      return { ...b, props: { ...p, sizeOptions: form.sizeOptions, sizeLabel: p.sizeLabel || form.sizeLabel || "Size (if it applies)" } };
    });
  }
  return next;
}
