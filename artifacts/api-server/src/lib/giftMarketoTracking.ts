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
import { db, lpPagesTable, lpLeadsTable, salesContactsTable } from "@workspace/db";
import { giftPageAllowsManyClaims } from "./gift-sheet-status";
import { isEmail } from "./giftRequestRows";

export type TrackKind = "page" | "claimed" | "shipped" | "delivered";
export const TRACK_KINDS: TrackKind[] = ["page", "claimed", "shipped", "delivered"];
const MARK: Record<TrackKind, string> = { page: "marketo_page_listed_at", claimed: "marketo_claim_listed_at", shipped: "marketo_shipped_listed_at", delivered: "marketo_delivered_listed_at" };
/** Set once the gift and claimed date have gone to Marketo with the claimed push. */
const DETAIL_MARK = "marketo_claim_detail_at";
/** Set once the sending rep has gone to Marketo with a page-made push. */
const REP_MARK = "marketo_rep_detail_at";

export interface TrackPage {
  id: number; email: string; firstName: string; lastName: string; company: string; link: string;
  claimed: boolean; listed: Partial<Record<TrackKind, boolean>>;
  /** The gift they chose and the day they claimed (YYYY-MM-DD); "" when unknown. */
  gift?: string; claimedOn?: string;
  /** The order sheet has a ship / delivered date for this page, and that date as YYYY-MM-DD ("" when it isn't a date). */
  shipped?: boolean; delivered?: boolean; shippedOn?: string; deliveredOn?: string;
  /** The gift and claimed date have already gone to Marketo. */
  detailed?: boolean;
  /** The recipient's Salesforce contact or lead id, when LP Studio has a contact with that email. Used to find their Marketo record. */
  sfdcId?: string;
  /** The rep who sent the gift (see GiftPageRow.repEmail), their name from the Sales Reps library, and whether Marketo already has them. */
  repEmail?: string; repName?: string; repDetailed?: boolean;
}

/** The lead fields (REST API names) the details go in; any may be blank. */
export interface TrackFields { giftField?: string; claimedDateField?: string; shipDateField?: string; deliveredDateField?: string; repNameField?: string; repEmailField?: string }

/** A page as the gift pages list gives it. */
export interface TrackSource {
  id: number; status: string; recipientEmail?: string; recipientFirstName?: string; url?: string; redeemedAt?: Date | null;
  giftChosen?: string; shipDate?: string; deliveredDate?: string; repEmail?: string;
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
export function trackingExtra(p: Pick<TrackPage, "gift" | "claimedOn" | "shippedOn" | "deliveredOn" | "repEmail" | "repName">, kind: TrackKind, f: TrackFields): Record<string, string> {
  const pairs: Array<[string | undefined, string | undefined]> =
    kind === "claimed" ? [[f.giftField, p.gift], [f.claimedDateField, p.claimedOn]]
    : kind === "shipped" ? [[f.shipDateField, p.shippedOn]]
    : kind === "delivered" ? [[f.deliveredDateField, p.deliveredOn]]
    : [];
  // Who sent the gift goes with every push, so a Salesforce task can name them whichever list fired.
  pairs.push([f.repNameField, p.repName], [f.repEmailField, p.repEmail]);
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
    repDetailed: sql<string | null>`${lpPagesTable.pageVariables}->>${REP_MARK}`,
  }).from(lpPagesTable).where(and(eq(lpPagesTable.tenantId, tenantId), inArray(lpPagesTable.id, usable.map((p) => p.id))));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const sfdc = await sfdcIdsByEmail(tenantId, usable.map((p) => String(p.recipientEmail)));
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
      repEmail: (p.repEmail ?? "").trim().toLowerCase(), repDetailed: !!v.repDetailed,
      sfdcId: sfdc.get(String(p.recipientEmail).toLowerCase()) ?? "",
    }];
  });
}

/** Salesforce id per email (lowercased), from LP Studio's contacts. A contact id (003…) wins over a lead id. */
export async function sfdcIdsByEmail(tenantId: number, emails: string[]): Promise<Map<string, string>> {
  const wanted = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  const out = new Map<string, string>();
  if (!wanted.length) return out;
  const rows = await db.select({ email: sql<string>`lower(${salesContactsTable.email})`, id: salesContactsTable.salesforceId })
    .from(salesContactsTable)
    .where(and(eq(salesContactsTable.tenantId, tenantId), inArray(sql`lower(${salesContactsTable.email})`, wanted), sql`coalesce(${salesContactsTable.salesforceId}, '') <> ''`));
  for (const r of rows) {
    const id = String(r.id ?? "").trim();
    if (!id) continue;
    const have = out.get(r.email);
    if (!have || (id.startsWith("003") && !have.startsWith("003"))) out.set(r.email, id);
  }
  return out;
}

/** Remember that these pages' people are on the list (and, for claims, that their gift details went too). */
export async function markTracked(tenantId: number, kind: TrackKind, pageIds: number[], withDetails = false, withRep = false): Promise<void> {
  if (!pageIds.length) return;
  const now = new Date().toISOString();
  const second = withDetails && kind === "claimed" ? DETAIL_MARK : withRep && kind === "page" ? REP_MARK : null;
  const marks = second
    ? sql`jsonb_build_object(${MARK[kind]}::text, ${now}::text, ${second}::text, ${now}::text)`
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
 * `withRep`: the sending rep is being sent too, so people already on the
 * page-made list who have a rep go once more to get it.
 */
export function trackingBatch(pages: TrackPage[], kind: TrackKind, cap: number, withDetails = false, withRep = false): { leads: TrackPage[]; waiting: number; pagesFor: (listedEmails: string[]) => number[] } {
  const applies = (p: TrackPage): boolean => kind === "page" || (kind === "claimed" ? p.claimed : kind === "shipped" ? !!p.shipped : !!p.delivered);
  const due = pages.filter((p) => applies(p) && (!p.listed[kind] || (kind === "claimed" && withDetails && !p.detailed) || (kind === "page" && withRep && !!p.repEmail && !p.repDetailed)));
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

/* ── Team pages ──────────────────────────────────────────────────────────────
 * A team page (one link a whole office claims from) has no named recipient, so
 * the lists above never see its people. Each person who claims on one goes to
 * the claimed list under the email they typed on the form. Only team pages:
 * a page made for one person always uses the email it was made for, never a
 * typed one, so Marketo isn't fed addresses nobody checked.
 */

/** Emails from a team page already on each list, kept on the page. */
export type TeamKind = Exclude<TrackKind, "page">;
export const TEAM_KINDS: TeamKind[] = ["claimed", "shipped", "delivered"];
const TEAM_MARK: Record<TeamKind, string> = { claimed: "marketo_team_claimed_listed", shipped: "marketo_team_shipped_listed", delivered: "marketo_team_delivered_listed" };

export interface TeamClaim {
  pageId: number; email: string; firstName: string; lastName: string; company: string;
  gift: string; claimedOn: string; listed: Partial<Record<TeamKind, boolean>>;
  /** This person's own ship / delivered dates from the gifting sheet (see withTeamDates). */
  shipped?: boolean; delivered?: boolean; shippedOn?: string; deliveredOn?: string;
  /** The rep on the team page, and their name from the Sales Reps library. */
  repEmail?: string; repName?: string;
}

/** Put each person's own ship and delivered dates on their claim. `dates` is keyed "slug|email". */
export function withTeamDates(claims: TeamClaim[], slugOf: Map<number, string>, dates: Map<string, { shipDate: string; deliveredDate: string }>): TeamClaim[] {
  return claims.map((c) => {
    const d = dates.get(`${slugOf.get(c.pageId) ?? ""}|${c.email}`);
    if (!d) return c;
    return { ...c, shipped: !!d.shipDate.trim(), delivered: !!d.deliveredDate.trim(), shippedOn: marketoDate(d.shipDate), deliveredOn: marketoDate(d.deliveredDate) };
  });
}

/** A gift lead's fields → the person, or null when the typed email isn't a usable address. */
export function teamClaimFrom(pageId: number, fields: Record<string, unknown>, createdAt: Date | null, listed: Partial<Record<TeamKind, Set<string>>>): TeamClaim | null {
  const pick = (...keys: string[]): string => { for (const k of keys) { const v = fields[k]; if (typeof v === "string" && v.trim()) return v.trim(); } return ""; };
  const email = pick("Email", "email", "Email Address").toLowerCase();
  if (!email || !isEmail(email)) return null;
  return {
    pageId, email, firstName: pick("First name", "First Name"), lastName: pick("Last name", "Last Name"),
    company: pick("Company / Practice", "DSO / organization", "Company"), gift: pick("Gift"), claimedOn: marketoDate(createdAt),
    listed: Object.fromEntries(TEAM_KINDS.map((k) => [k, !!listed[k]?.has(email)])),
  };
}

/** Everyone who has claimed on this campaign's team pages (published, no named recipient, several claims allowed), oldest first. */
export async function loadTeamClaims(tenantId: number, pages: TrackSource[]): Promise<TeamClaim[]> {
  const candidates = pages.filter((p) => p.status === "published" && !p.recipientEmail).map((p) => p.id);
  if (!candidates.length) return [];
  const rows = await db.select({ id: lpPagesTable.id, blocks: lpPagesTable.blocks, vars: lpPagesTable.pageVariables })
    .from(lpPagesTable).where(and(eq(lpPagesTable.tenantId, tenantId), inArray(lpPagesTable.id, candidates)));
  const team = rows.filter((r) => giftPageAllowsManyClaims(r.blocks, r.vars));
  if (!team.length) return [];
  const listedBy = new Map(team.map((r) => [r.id, Object.fromEntries(TEAM_KINDS.map((k) => {
    const raw = (r.vars as Record<string, unknown> | null)?.[TEAM_MARK[k]];
    return [k, new Set(Array.isArray(raw) ? raw.filter((e): e is string => typeof e === "string") : [])];
  })) as Record<TeamKind, Set<string>>]));
  const leads = await db.select({ pageId: lpLeadsTable.pageId, fields: lpLeadsTable.fields, createdAt: lpLeadsTable.createdAt })
    .from(lpLeadsTable).where(and(eq(lpLeadsTable.tenantId, tenantId), inArray(lpLeadsTable.pageId, team.map((r) => r.id))))
    .orderBy(lpLeadsTable.createdAt);
  return leads.flatMap((l) => {
    const c = teamClaimFrom(l.pageId, (l.fields ?? {}) as Record<string, unknown>, l.createdAt ? new Date(l.createdAt) : null, listedBy.get(l.pageId) ?? {});
    return c ? [c] : [];
  });
}

/** Who to push to a list now: one entry per email it applies to and that isn't on it yet, up to `cap`; then which emails to remember on which page. */
export function teamClaimBatch(claims: TeamClaim[], kind: TeamKind, cap: number): { leads: TeamClaim[]; waiting: number; marksFor: (listedEmails: string[]) => Map<number, string[]> } {
  const leads: TeamClaim[] = [];
  const seen = new Set<string>();
  let waiting = 0;
  for (const c of claims) {
    if (kind === "shipped" ? !c.shipped : kind === "delivered" ? !c.delivered : false) continue;
    if (c.listed[kind] || seen.has(c.email)) continue;
    seen.add(c.email);
    if (leads.length >= cap) { waiting++; continue; }
    leads.push(c);
  }
  return {
    leads, waiting,
    marksFor: (listedEmails) => {
      const ok = new Set(listedEmails.map((e) => e.toLowerCase()));
      const out = new Map<number, string[]>();
      for (const c of leads) if (ok.has(c.email)) out.set(c.pageId, [...(out.get(c.pageId) ?? []), c.email]);
      return out;
    },
  };
}

/** Remember, on each team page, the emails now on this list. */
export async function markTeamClaims(tenantId: number, kind: TeamKind, byPage: Map<number, string[]>): Promise<void> {
  const key = TEAM_MARK[kind];
  for (const [pageId, emails] of byPage) {
    if (!emails.length) continue;
    await db.update(lpPagesTable)
      .set({ pageVariables: sql`jsonb_set(coalesce(${lpPagesTable.pageVariables}, '{}'::jsonb), ARRAY[${key}]::text[], coalesce(${lpPagesTable.pageVariables}->${key}, '[]'::jsonb) || ${JSON.stringify(emails)}::jsonb)` })
      .where(and(eq(lpPagesTable.tenantId, tenantId), eq(lpPagesTable.id, pageId)));
  }
}
