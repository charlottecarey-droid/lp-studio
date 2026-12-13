/**
 * Marketo tracking lists for the gift campaign: everyone a gift page was made
 * for goes on one static list, everyone who claimed on another, and (when set)
 * everyone whose gift has shipped and been delivered on two more. A Marketo
 * campaign triggered by each list does the rest (add to a Salesforce campaign,
 * change its status, create a task). No email is involved.
 *
 * Details go on the lead with the push, into fields the admin names: the gift
 * and the date claimed with the claimed list, the ship date with the shipped
 * list, the delivered date with the delivered list.
 *
 * Which pages have already gone to a list is kept on the page itself, so each
 * person is pushed once however the page was made.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, lpPagesTable } from "@workspace/db";

export type TrackKind = "page" | "claimed" | "shipped" | "delivered";
export const TRACK_KINDS: TrackKind[] = ["page", "claimed", "shipped", "delivered"];
const MARK: Record<TrackKind, string> = { page: "marketo_page_listed_at", claimed: "marketo_claim_listed_at", shipped: "marketo_shipped_listed_at", delivered: "marketo_delivered_listed_at" };
/** Set once the gift and claimed date have gone to Marketo with the claimed push. */
const DETAIL_MARK = "marketo_claim_detail_at";

export interface TrackPage {
  id: number; email: string; firstName: string; lastName: string; company: string; link: string;
  claimed: boolean; listed: Partial<Record<TrackKind, boolean>>;
  /** The gift they chose and the day they claimed (YYYY-MM-DD); "" when unknown. */
  gift?: string; claimedOn?: string;
  /** The order sheet has a ship / delivered date for this page, and that date as YYYY-MM-DD ("" when it isn't a date). */
  shipped?: boolean; delivered?: boolean; shippedOn?: string; deliveredOn?: string;
  /** The gift and claimed date have already gone to Marketo. */
  detailed?: boolean;
}

/** The lead fields (REST API names) the details go in; any may be blank. */
export interface TrackFields { giftField?: string; claimedDateField?: string; shipDateField?: string; deliveredDateField?: string }

/** A page as the gift pages list gives it. */
export interface TrackSource {
  id: number; status: string; recipientEmail?: string; recipientFirstName?: string; url?: string; redeemedAt?: Date | null;
  giftChosen?: string; shipDate?: string; deliveredDate?: string;
}

/** A date as the sheet has it ("12/10/2026", "2026-12-10", "Dec 10, 2026") → YYYY-MM-DD for Marketo; "" when it isn't one. */
export function marketoDate(raw: string | Date | null | undefined): string {
  if (raw instanceof Date) return Number.isFinite(raw.getTime()) ? raw.toISOString().slice(0, 10) : "";
  const s = String(raw ?? "").trim();
  if (!s) return "";
  const pad = (n: string): string => n.padStart(2, "0");
  const real = (y: string, m: string, d: string): string => {
    const out = `${y}-${pad(m)}-${pad(d)}`;
    const t = new Date(`${out}T00:00:00Z`);
    return Number.isFinite(t.getTime()) && t.toISOString().slice(0, 10) === out ? out : "";
  };
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|[T\s])/.exec(s);
  if (iso) return real(iso[1], iso[2], iso[3]);
  const us = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s);
  if (us) return real(us[3].length === 2 ? `20${us[3]}` : us[3], us[1], us[2]);
  if (!/[a-z]/i.test(s) || !/\d{4}/.test(s)) return "";
  const t = new Date(`${s} UTC`);
  return Number.isFinite(t.getTime()) ? t.toISOString().slice(0, 10) : "";
}

/** The lead fields to write with a push to this list: only named fields with something to say. */
export function trackingExtra(p: TrackPage, kind: TrackKind, f: TrackFields): Record<string, string> {
  const pairs: Array<[string | undefined, string | undefined]> =
    kind === "claimed" ? [[f.giftField, p.gift], [f.claimedDateField, p.claimedOn]]
    : kind === "shipped" ? [[f.shipDateField, p.shippedOn]]
    : kind === "delivered" ? [[f.deliveredDateField, p.deliveredOn]]
    : [];
  return Object.fromEntries(pairs.filter((x): x is [string, string] => !!x[0] && !!x[1]));
}

/** The pages with what Marketo needs and whether each list already has them. Published pages with an email only. */
export async function loadTrackPages(tenantId: number, pages: TrackSource[]): Promise<TrackPage[]> {
  const usable = pages.filter((p) => p.status === "published" && p.recipientEmail && p.url);
  if (!usable.length) return [];
  const rows = await db.select({
    id: lpPagesTable.id,
    lastName: sql<string>`coalesce(${lpPagesTable.pageVariables}->>'last_name', '')`,
    company: sql<string>`coalesce(${lpPagesTable.pageVariables}->>'company', '')`,
    page: sql<string | null>`${lpPagesTable.pageVariables}->>${MARK.page}`,
    claimed: sql<string | null>`${lpPagesTable.pageVariables}->>${MARK.claimed}`,
    shipped: sql<string | null>`${lpPagesTable.pageVariables}->>${MARK.shipped}`,
    delivered: sql<string | null>`${lpPagesTable.pageVariables}->>${MARK.delivered}`,
    detailed: sql<string | null>`${lpPagesTable.pageVariables}->>${DETAIL_MARK}`,
  }).from(lpPagesTable).where(and(eq(lpPagesTable.tenantId, tenantId), inArray(lpPagesTable.id, usable.map((p) => p.id))));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return usable.flatMap((p) => {
    const v = byId.get(p.id);
    if (!v) return [];
    return [{
      id: p.id, email: String(p.recipientEmail).toLowerCase(), firstName: p.recipientFirstName ?? "", lastName: v.lastName, company: v.company, link: String(p.url),
      claimed: !!p.redeemedAt, listed: { page: !!v.page, claimed: !!v.claimed, shipped: !!v.shipped, delivered: !!v.delivered },
      gift: (p.giftChosen ?? "").trim(), claimedOn: marketoDate(p.redeemedAt ?? null),
      shipped: !!(p.shipDate ?? "").trim(), delivered: !!(p.deliveredDate ?? "").trim(),
      shippedOn: marketoDate(p.shipDate), deliveredOn: marketoDate(p.deliveredDate),
      detailed: !!v.detailed,
    }];
  });
}

/** Remember that these pages' people are on the list (and, for claims, that their gift details went too). */
export async function markTracked(tenantId: number, kind: TrackKind, pageIds: number[], withDetails = false): Promise<void> {
  if (!pageIds.length) return;
  const now = new Date().toISOString();
  const marks = withDetails && kind === "claimed"
    ? sql`jsonb_build_object(${MARK[kind]}::text, ${now}::text, ${DETAIL_MARK}::text, ${now}::text)`
    : sql`jsonb_build_object(${MARK[kind]}::text, ${now}::text)`;
  await db.update(lpPagesTable)
    .set({ pageVariables: sql`coalesce(${lpPagesTable.pageVariables}, '{}'::jsonb) || ${marks}` })
    .where(and(eq(lpPagesTable.tenantId, tenantId), inArray(lpPagesTable.id, pageIds)));
}

/**
 * Who to push to a list now: one entry per email (the newest page's details),
 * up to `cap`, and afterwards which pages to mark for the emails that got on.
 * Pages arrive newest first. `withDetails`: gift details are being sent with
 * the claimed push, so people already on that list go once more to get them
 * (Marketo doesn't re-run a list trigger for someone already on the list).
 */
export function trackingBatch(pages: TrackPage[], kind: TrackKind, cap: number, withDetails = false): { leads: TrackPage[]; waiting: number; pagesFor: (listedEmails: string[]) => number[] } {
  const applies = (p: TrackPage): boolean => kind === "page" || (kind === "claimed" ? p.claimed : kind === "shipped" ? !!p.shipped : !!p.delivered);
  const due = pages.filter((p) => applies(p) && (!p.listed[kind] || (kind === "claimed" && withDetails && !p.detailed)));
  const leads: TrackPage[] = [];
  const seen = new Set<string>();
  let waiting = 0;
  for (const p of due) {
    if (seen.has(p.email)) continue;
    seen.add(p.email);
    if (leads.length >= cap) { waiting++; continue; }
    leads.push(p);
  }
  const sent = new Set(leads.map((l) => l.email));
  return {
    leads, waiting,
    pagesFor: (listedEmails) => { const ok = new Set(listedEmails.map((e) => e.toLowerCase())); return due.filter((p) => sent.has(p.email) && ok.has(p.email)).map((p) => p.id); },
  };
}
