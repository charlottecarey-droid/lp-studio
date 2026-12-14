/**
 * The rep on a gift page. A gift page keeps its rep in two blocks: the note
 * (name, role, headshot, calendar link, which visitors see) and the form
 * (name and email saved on each order, which decide whose allocation the
 * order counts against and who is told about it). Picking a rep fills both,
 * so the face on the page and the rep on the orders can't drift apart.
 *
 * This doesn't touch who can claim: a team page stays a team page with a rep.
 */
import { normalizeFocus, photoShapeOf } from "@/blocks/gift/photo-frame";

export interface RepRecord {
  name: string;
  content?: { name?: string; role?: string; email?: string; photo?: string; photoShape?: string; photoFocus?: string; chilipiperUrl?: string; calendlyUrl?: string };
}
interface BlockLike { id: string; type: string; props: unknown }

const calendarOf = (m: RepRecord): string => (m.content?.chilipiperUrl || "").trim() || (m.content?.calendlyUrl || "").trim();
const propsOf = (b: BlockLike): Record<string, unknown> => (b.props && typeof b.props === "object" ? (b.props as Record<string, unknown>) : {});
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** What picking this rep sets on one gift block; {} for blocks that hold no rep. */
export function repPropsFor(blockType: string, m: RepRecord, current: Record<string, unknown> = {}): Record<string, unknown> {
  const name = (m.content?.name || m.name || "").trim();
  if (blockType === "gift-form") return { sentBy: name, repEmail: (m.content?.email ?? "").trim() };
  if (blockType === "gift-note") {
    const photo = (m.content?.photo ?? "").trim();
    return {
      signature: name,
      repTitle: m.content?.role || "",
      repPhotoUrl: photo,
      ...(photo ? { imageShape: photoShapeOf(m.content?.photoShape), imageFocus: normalizeFocus(m.content?.photoFocus) } : {}),
      // A rep without a booking link keeps whatever link the note already had.
      calendarUrl: calendarOf(m) || text(current.calendarUrl),
    };
  }
  return {};
}

/** Every gift note and gift form on the page set to this rep; other blocks untouched. */
export function setGiftRepOnPage<B extends BlockLike>(blocks: B[], m: RepRecord): B[] {
  return blocks.map((b) => {
    const patch = repPropsFor(b.type, m, propsOf(b));
    return Object.keys(patch).length ? ({ ...b, props: { ...propsOf(b), ...patch } } as B) : b;
  });
}

export interface PageRep {
  /** The rep saved on orders (the form's), and the one visitors see (the note's). "" when unset; tokens like {{rep_email}} count as set. */
  name: string; email: string; shownAs: string;
  /** The note shows someone, but orders carry no rep email: they won't count against anyone's allocation. */
  faceOnly: boolean;
  /** The note and the form name different people. */
  mismatch: boolean;
}

/** Who the page's rep is, read from its gift form and gift note. */
export function pageRepOf(blocks: BlockLike[]): PageRep {
  const form = blocks.find((b) => b.type === "gift-form");
  const note = blocks.find((b) => b.type === "gift-note");
  const name = text(form && propsOf(form).sentBy);
  const email = text(form && propsOf(form).repEmail);
  const n = note ? propsOf(note) : {};
  const shownAs = text(n.signature);
  // A calendar link alone can be a team link, so it doesn't count as a person.
  const hasFace = !!(text(n.repPhotoUrl) || text(n.repTitle));
  const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
  return {
    name, email, shownAs,
    faceOnly: !!form && hasFace && !email,
    mismatch: !!name && !!shownAs && hasFace && !name.includes("{{") && !shownAs.includes("{{") && !same(name, shownAs),
  };
}
