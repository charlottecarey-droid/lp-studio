/**
 * Structure guards for prompt-generated landing pages.
 *
 * Owner-reported page (an "about us" page asked for as "the about block, a
 * three-card block and a footer, and that's it") shipped with:
 *   - a generic hero, a closing CTA and a contact form nobody asked for,
 *   - two stacked CTA sections (the injected closer directly above the
 *     injected lead form),
 *   - footer column headings with no links under them.
 *
 * Everything here is pure and deterministic — no model call, no DB.
 */

type Block = { id?: unknown; type?: unknown; props?: unknown };

export type ChromeKind = "hero" | "nav" | "cta" | "form" | "footer";

/** A word in the request that shows the user is talking about page structure. */
const STRUCTURE_WORD =
  /\b(blocks?|sections?|footer|hero|nav(?:bar|igation)?|header|cta|forms?|cards?|grid)\b/;

/** Phrases that close a list of blocks: nothing beyond what was named. */
const EXCLUSIVE_PATTERNS: readonly RegExp[] = [
  /\b(?:that'?s|that is)\s+(?:it|all)\b/,
  /\bnothing\s+(?:else|more|but)\b/,
  /\bno\s+(?:other|additional|extra|more)\s+(?:blocks?|sections?)\b/,
  /\b(?:use|using|include|including|with|have|contain|containing|made of)\s+(?:only|just)\b/,
  /\bonly\s+(?:use|using|include|these|those|the following)\b/,
  /\b(?:blocks?|sections?)\s+only\b/,
  /\bjust\s+(?:an?|the|these|those|\d+|one|two|three|four|five)\b[^.!?\n]*\b(?:blocks?|sections?)\b/,
];

/**
 * True when the request names its blocks AND closes the list ("…and that's
 * it", "only these blocks", "nothing else"). Deliberately conservative: an
 * incidental "only" ("the only lab that…") without a structure word, or a
 * structure word without a closing phrase, does not qualify — a false positive
 * would strip the hero and CTA from an ordinary page.
 */
export function detectExactStructureRequest(prompt: string | null | undefined): boolean {
  const lower = (prompt ?? "").toLowerCase().replace(/[’‘]/g, "'");
  if (!lower.trim()) return false;
  if (!STRUCTURE_WORD.test(lower)) return false;
  return EXCLUSIVE_PATTERNS.some((re) => re.test(lower));
}

const CHROME_MENTION: Record<ChromeKind, RegExp> = {
  hero: /\bhero\b|\bbanner\b|\bmasthead\b/,
  nav: /\bnav(?:bar|igation)?\b|\bmenu\b|\bheader\b/,
  cta: /\bcta\b|call[\s-]to[\s-]action|\bbuttons?\b/,
  form: /\bforms?\b|\bsign[\s-]?up\b|\bcontact\b|\bsubscribe\b/,
  footer: /\bfooter\b/,
};

/** Which kinds of page chrome the request names. */
export function requestedChromeKinds(prompt: string | null | undefined): Set<ChromeKind> {
  const lower = (prompt ?? "").toLowerCase();
  const out = new Set<ChromeKind>();
  for (const kind of Object.keys(CHROME_MENTION) as ChromeKind[]) {
    if (CHROME_MENTION[kind].test(lower)) out.add(kind);
  }
  return out;
}

/** User-prompt directive for an exact-structure request. */
export function buildExactStructureDirective(requested: ReadonlySet<ChromeKind>): string {
  const never = (["hero", "nav", "cta", "form", "footer"] as ChromeKind[])
    .filter((k) => !requested.has(k))
    .map((k) => (k === "nav" ? "navigation header" : k === "cta" ? "call-to-action" : k));
  return [
    "EXACT STRUCTURE (overrides every rule about block count, required heroes, navigation, closing CTAs and variety):",
    "The USER REQUEST names the blocks it wants and says to add nothing else. Emit ONLY those blocks, one per named block, in the order given.",
    "Pick the AVAILABLE BLOCK TYPE whose name or description most closely matches each named block. If nothing matches closely, use the nearest content block — never substitute a hero or a call-to-action for it.",
    never.length > 0
      ? `Do NOT add any block the request did not name. In particular, do not add a ${never.join(", ")} block.`
      : "Do NOT add any block the request did not name.",
  ].join("\n");
}

/**
 * Exact-structure safety net: drop model-emitted chrome blocks (hero / nav /
 * CTA / form / footer) the request never named. A block is dropped only when
 * EVERY role it fills is un-requested chrome, so a content block that also
 * carries a button or a form field survives. Returns a new array plus the
 * dropped types. Never empties the page.
 */
export function dropUnrequestedChrome<T extends Block>(
  blocks: T[],
  requested: ReadonlySet<ChromeKind>,
  kindsOf: (block: T) => ChromeKind[] | null,
): { blocks: T[]; dropped: string[] } {
  const dropped: string[] = [];
  const kept = blocks.filter((b) => {
    const kinds = kindsOf(b);
    // null → the block fills at least one non-chrome role; keep it.
    if (!kinds || kinds.length === 0) return true;
    if (kinds.some((k) => requested.has(k))) return true;
    dropped.push(String(b?.type ?? ""));
    return false;
  });
  if (kept.length === 0) return { blocks, dropped: [] };
  return { blocks: kept, dropped };
}

function isRealLink(link: unknown): boolean {
  if (!link || typeof link !== "object") return false;
  const l = link as { label?: unknown; url?: unknown; href?: unknown };
  const label = typeof l.label === "string" ? l.label.trim() : "";
  const url = typeof l.url === "string" ? l.url.trim() : typeof l.href === "string" ? l.href.trim() : "";
  return label.length > 0 && url.length > 0 && url !== "#";
}

/**
 * Remove footer columns that have a heading but no working link, and links
 * with no label or destination. Run AFTER dead-link resolution, which is what
 * empties them. Mutates in place; returns the number of columns removed.
 */
export function pruneEmptyFooterColumns(blocks: unknown[]): number {
  if (!Array.isArray(blocks)) return 0;
  let removed = 0;
  for (const b of blocks as Block[]) {
    if (b?.type !== "footer" || !b.props || typeof b.props !== "object") continue;
    const props = b.props as { columns?: unknown };
    if (!Array.isArray(props.columns)) continue;
    const next: unknown[] = [];
    for (const col of props.columns) {
      if (!col || typeof col !== "object") {
        removed++;
        continue;
      }
      const c = col as { links?: unknown };
      const links = Array.isArray(c.links) ? c.links.filter(isRealLink) : [];
      if (links.length === 0) {
        removed++;
        continue;
      }
      next.push({ ...c, links });
    }
    props.columns = next;
  }
  return removed;
}

/**
 * The fallback lead form closes the page on its own, so a plain call-to-action
 * section sitting directly above it is a second closer. Drop that section.
 * Mutates in place; returns the dropped block type, or null.
 */
export function dropCtaAboveLeadForm(
  blocks: Block[],
  formBlockId: string,
  isPlainCta: (block: Block) => boolean,
): string | null {
  if (!Array.isArray(blocks)) return null;
  const formIdx = blocks.findIndex((b) => b?.id === formBlockId);
  if (formIdx <= 0) return null;
  const above = blocks[formIdx - 1];
  if (!isPlainCta(above)) return null;
  // Never leave the form as the only content on the page.
  if (blocks.filter((b) => b?.type !== "footer").length <= 2) return null;
  blocks.splice(formIdx - 1, 1);
  return String(above?.type ?? "");
}
