/**
 * Emails to the rep who SENT a gift when it ships and when it's delivered.
 * (They already hear about the redemption: the gift form's "Rep email" gets
 * the lead notification.) The Salesforce task a Marketo campaign creates goes
 * to the account's owner, who may be someone else; this goes to the sender.
 *
 * One email per rep per check and kind, listing every gift it covers, so a
 * backlog of dates typed in one go is one message, not twenty. Only addresses
 * in the Sales Reps library are written to. Who has been told is kept on the
 * page (the recipient emails covered), so each gift is announced once.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, lpPagesTable } from "@workspace/db";
import { escapeHtml } from "./emailRender";

export type AlertKind = "shipped" | "delivered";
export const ALERT_KINDS: AlertKind[] = ["shipped", "delivered"];
/** Who was told: the sending rep, or the person receiving the gift (see giftRecipientAlerts). */
export type AlertAudience = "rep" | "recipient";
const ALERT_MARK: Record<AlertAudience, Record<AlertKind, string>> = {
  rep: { shipped: "rep_alert_shipped", delivered: "rep_alert_delivered" },
  recipient: { shipped: "recipient_alert_shipped", delivered: "recipient_alert_delivered" },
};

/** One gift a rep could be told about. `on` is YYYY-MM-DD, or "" when the sheet's date isn't one. */
export interface RepAlertItem {
  pageId: number; recipientEmail: string; repEmail: string;
  name: string; firstName: string; company: string; gift: string; link: string;
  shipped: boolean; delivered: boolean; shippedOn: string; deliveredOn: string;
}

export interface RepDigest { repEmail: string; kind: AlertKind; items: RepAlertItem[] }

/**
 * What to send now: per rep, the gifts this kind applies to that they haven't
 * been told about, up to `cap` gifts in all. A rep the library doesn't know
 * gets nothing (and their gifts aren't counted as waiting).
 */
export function repDigests(items: RepAlertItem[], kind: AlertKind, told: Map<number, Set<string>>, isRep: (email: string) => boolean, cap: number): { digests: RepDigest[]; waiting: number } {
  const byRep = new Map<string, RepAlertItem[]>();
  const seen = new Set<string>();
  let taken = 0, waiting = 0;
  for (const it of items) {
    const rep = it.repEmail.trim().toLowerCase();
    if (!rep || !isRep(rep) || !(kind === "shipped" ? it.shipped : it.delivered)) continue;
    const key = `${it.pageId}|${it.recipientEmail}`;
    if (seen.has(key) || told.get(it.pageId)?.has(it.recipientEmail)) continue;
    seen.add(key);
    if (taken >= cap) { waiting++; continue; }
    taken++;
    byRep.set(rep, [...(byRep.get(rep) ?? []), it]);
  }
  return { digests: [...byRep].map(([repEmail, list]) => ({ repEmail, kind, items: list })), waiting };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "2026-12-10" → "December 10"; "" for anything else. */
export function niceDate(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  return m && MONTHS[Number(m[2]) - 1] ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}` : "";
}

/** The email for one digest: subject, and a plain HTML body. */
export function repAlertEmail(d: RepDigest, repFirstName: string): { subject: string; html: string } {
  const verb = d.kind === "shipped" ? "shipped" : "been delivered";
  const who = (it: RepAlertItem): string => it.name || it.recipientEmail;
  const subject = d.items.length === 1
    ? `${who(d.items[0])}'s gift has ${verb}`
    : `${d.items.length} of your gifts have ${verb}`;
  const line = (it: RepAlertItem): string => {
    const on = niceDate(d.kind === "shipped" ? it.shippedOn : it.deliveredOn);
    const parts = [it.company, it.gift, on ? `${d.kind === "shipped" ? "shipped" : "delivered"} ${on}` : ""].filter(Boolean).map(escapeHtml).join(" · ");
    const name = it.link ? `<a href="${escapeHtml(it.link)}" style="color:#1f2937;font-weight:600">${escapeHtml(who(it))}</a>` : `<strong>${escapeHtml(who(it))}</strong>`;
    return `<li style="margin:0 0 8px">${name}${parts ? `<br><span style="color:#6b7280">${parts}</span>` : ""}</li>`;
  };
  const intro = d.items.length === 1
    ? `The gift you sent ${escapeHtml(who(d.items[0]))} has ${verb}.`
    : `${d.items.length} gifts you sent have ${verb}:`;
  const nudge = d.kind === "delivered" ? "A good moment to check in." : d.items.length === 1 ? "You'll hear again when it's delivered." : "You'll hear again as each one is delivered.";
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8" /></head>
<body style="font-family:system-ui,-apple-system,sans-serif;margin:0;padding:24px;color:#1f2937;font-size:15px;line-height:1.5">
<div style="max-width:560px;margin:0 auto">
  <p>${repFirstName ? `Hi ${escapeHtml(repFirstName)},` : "Hi,"}</p>
  <p>${intro}</p>
  <ul style="padding-left:20px;margin:16px 0">${d.items.map(line).join("")}</ul>
  <p>${nudge}</p>
  <p style="color:#9ca3af;font-size:12px;margin-top:32px">You're getting this because you're the rep on ${d.items.length === 1 ? "this gift page" : "these gift pages"}.</p>
</div></body></html>`;
  return { subject, html };
}

/** Per page, the recipient emails whose rep has already been told (for this kind). */
export async function loadRepTold(tenantId: number, kind: AlertKind, pageIds: number[], audience: AlertAudience = "rep"): Promise<Map<number, Set<string>>> {
  const out = new Map<number, Set<string>>();
  const ids = [...new Set(pageIds)];
  if (!ids.length) return out;
  const rows = await db.select({ id: lpPagesTable.id, told: sql<unknown>`${lpPagesTable.pageVariables}->${ALERT_MARK[audience][kind]}` })
    .from(lpPagesTable).where(and(eq(lpPagesTable.tenantId, tenantId), inArray(lpPagesTable.id, ids)));
  for (const r of rows) out.set(r.id, new Set(Array.isArray(r.told) ? r.told.filter((e): e is string => typeof e === "string") : []));
  return out;
}

/** Remember that the rep has been told about these gifts. */
export async function markRepTold(tenantId: number, kind: AlertKind, items: Array<Pick<RepAlertItem, "pageId" | "recipientEmail">>, audience: AlertAudience = "rep"): Promise<void> {
  const byPage = new Map<number, string[]>();
  for (const it of items) byPage.set(it.pageId, [...(byPage.get(it.pageId) ?? []), it.recipientEmail]);
  const key = ALERT_MARK[audience][kind];
  for (const [pageId, emails] of byPage) {
    await db.update(lpPagesTable)
      .set({ pageVariables: sql`jsonb_set(coalesce(${lpPagesTable.pageVariables}, '{}'::jsonb), ARRAY[${key}]::text[], coalesce(${lpPagesTable.pageVariables}->${key}, '[]'::jsonb) || ${JSON.stringify(emails)}::jsonb)` })
      .where(and(eq(lpPagesTable.tenantId, tenantId), eq(lpPagesTable.id, pageId)));
  }
}
