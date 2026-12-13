/**
 * Marketo tracking lists for the gift campaign: everyone a gift page was made
 * for goes on one static list, everyone who claimed on another. A Marketo
 * campaign triggered by each list does the rest (add to a Salesforce campaign,
 * change its status). No email is involved.
 *
 * Which pages have already gone to a list is kept on the page itself, so each
 * person is pushed once however the page was made.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, lpPagesTable } from "@workspace/db";

export type TrackKind = "page" | "claimed";
const MARK: Record<TrackKind, string> = { page: "marketo_page_listed_at", claimed: "marketo_claim_listed_at" };

export interface TrackPage {
  id: number; email: string; firstName: string; lastName: string; company: string; link: string;
  claimed: boolean; listed: Record<TrackKind, boolean>;
}

/** A page as the gift pages list gives it. */
export interface TrackSource { id: number; status: string; recipientEmail?: string; recipientFirstName?: string; url?: string; redeemedAt?: Date | null }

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
  }).from(lpPagesTable).where(and(eq(lpPagesTable.tenantId, tenantId), inArray(lpPagesTable.id, usable.map((p) => p.id))));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return usable.flatMap((p) => {
    const v = byId.get(p.id);
    if (!v) return [];
    return [{
      id: p.id, email: String(p.recipientEmail).toLowerCase(), firstName: p.recipientFirstName ?? "", lastName: v.lastName, company: v.company, link: String(p.url),
      claimed: !!p.redeemedAt, listed: { page: !!v.page, claimed: !!v.claimed },
    }];
  });
}

/** Remember that these pages' people are on the list. */
export async function markTracked(tenantId: number, kind: TrackKind, pageIds: number[]): Promise<void> {
  if (!pageIds.length) return;
  await db.update(lpPagesTable)
    .set({ pageVariables: sql`coalesce(${lpPagesTable.pageVariables}, '{}'::jsonb) || jsonb_build_object(${MARK[kind]}::text, ${new Date().toISOString()}::text)` })
    .where(and(eq(lpPagesTable.tenantId, tenantId), inArray(lpPagesTable.id, pageIds)));
}

/**
 * Who to push to a list now: one entry per email (the newest page's details),
 * up to `cap`, and afterwards which pages to mark for the emails that got on.
 * Pages arrive newest first.
 */
export function trackingBatch(pages: TrackPage[], kind: TrackKind, cap: number): { leads: TrackPage[]; waiting: number; pagesFor: (listedEmails: string[]) => number[] } {
  const due = pages.filter((p) => !p.listed[kind] && (kind === "page" || p.claimed));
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
