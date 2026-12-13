/**
 * Email one approved gift request (see giftRequestsSheet): from the rep's own
 * Gmail when they've connected it with sending on, else from the workspace's
 * sending domain under the rep's name with replies going to the rep.
 *
 * Nobody is emailed the same gift twice: a page is claimed in the database
 * before its email goes, a page that was already emailed (from here, the
 * wizard or the Gift pages list) or already claimed by its recipient is
 * refused, and so is anyone who has unsubscribed.
 */
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import { db, lpGoogleConnectionsTable, lpLeadsTable, lpPagesTable, salesContactsTable, salesEmailSendsTable, salesHotlinksTable, salesSignalsTable } from "@workspace/db";
import { logger } from "./logger";
import { canSendMail, sendGmail } from "./gmailSend";
import { resolveTenantSender } from "./tenantSender";
import { sfdcService } from "./sfdc-service";
import { broadcastSignal } from "../routes/sales/signals";
import type { RepDirectory } from "./sales/rep-directory";
import { composeGiftEmail, giftEmailHtml, giftEmailMime, type EmailTemplate, type GiftEmailCard } from "./giftRequestEmail";
import { resolvePageEmailPreview } from "../routes/lp/pages";
import { isEmail, type SendRequest } from "./giftRequestRows";

const CLAIM = "gift_email_claimed_at";
const day = (d: Date | string | null | undefined): string => (d ? new Date(d).toISOString().slice(0, 10) : "");

/** Emails sent from the sheet for this workspace in the last 24 hours, by the rep they went out as. */
export async function sheetEmailsInLastDay(tenantId: number): Promise<Map<string, number>> {
  const rows = await db.select({ rep: sql<string>`lower(coalesce(${salesEmailSendsTable.metadata}->>'sentAs', ''))`, n: sql<number>`count(*)::int` }).from(salesEmailSendsTable)
    .innerJoin(salesContactsTable, eq(salesContactsTable.id, salesEmailSendsTable.contactId))
    .where(and(eq(salesContactsTable.tenantId, tenantId), sql`${salesEmailSendsTable.metadata}->>'source' = 'gift-requests-sheet'`, sql`${salesEmailSendsTable.sentAt} > now() - interval '24 hours'`))
    .groupBy(sql`1`);
  return new Map(rows.map((r) => [r.rep, r.n]));
}

async function sendFromDomain(tenantId: number, e: { to: string; subject: string; body: string; link: string; card: GiftEmailCard | null; repName: string; repEmail: string }): Promise<{ ok: true; id: string | null } | { ok: false; error: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { ok: false, error: "the sending domain isn't set up" };
  const sender = await resolveTenantSender(tenantId, "sales", { overrides: { senderName: e.repName, replyTo: e.repEmail } });
  try {
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ from: sender.from, reply_to: e.repEmail, to: [e.to], subject: e.subject, html: giftEmailHtml(e.body, e.link, e.card), text: e.body }),
    });
    if (!resp.ok) return { ok: false, error: (await resp.text()).slice(0, 200) };
    const parsed = (await resp.json().catch(() => ({}))) as { id?: string };
    return { ok: true, id: parsed.id ?? null };
  } catch (err) {
    return { ok: false, error: String(err).slice(0, 200) };
  }
}

/**
 * The page's preview picture for the email, as an address a mail client can
 * load. Made once per page and reused. An email still goes without one: a
 * picture that can't be made must never hold up the gift.
 */
async function giftEmailCard(tenantId: number, pageId: number, link: string): Promise<GiftEmailCard | null> {
  try {
    const site = new URL(link);
    const preview = await resolvePageEmailPreview({ tenantId, pageId, requestHost: site.host });
    if (!preview?.imageUrl) return null;
    return { imageUrl: new URL(preview.imageUrl, site.origin).toString(), linkLabel: preview.linkLabel ?? "" };
  } catch (err) {
    logger.warn({ err, tenantId, pageId }, "gift requests: couldn't make the email's preview picture; sending without it");
    return null;
  }
}

type GiftLinkCheck =
  | { ok: false; why: string }
  | { ok: true; link: { id: number; pageId: number; contactId: number | null }; page: { id: number }; vars: Record<string, unknown>; contact: typeof salesContactsTable.$inferSelect | undefined };

/**
 * May this row's gift link be sent to this row's email? Says why not: the
 * link isn't one of this workspace's gift pages, the page isn't published or
 * belongs to someone else, the person unsubscribed, already claimed the gift,
 * or was already emailed it. Used before emailing and before a Marketo push.
 */
export async function checkGiftLink(tenantId: number, r: Pick<SendRequest, "link" | "email">): Promise<GiftLinkCheck> {
  const no = (why: string): GiftLinkCheck => ({ ok: false, why });
  if (!isEmail(r.email)) return no("the email address doesn't look right");
  const token = /\/p\/([A-Za-z0-9_-]{6,})/.exec(r.link)?.[1];
  if (!token) return no("LP Studio can't match the gift link on this row to a gift page");
  const [link] = await db.select({ id: salesHotlinksTable.id, pageId: salesHotlinksTable.pageId, contactId: salesHotlinksTable.contactId })
    .from(salesHotlinksTable).where(and(eq(salesHotlinksTable.tenantId, tenantId), eq(salesHotlinksTable.token, token))).limit(1);
  if (!link?.pageId) return no("LP Studio can't match the gift link on this row to a gift page");
  const [page] = await db.select({ id: lpPagesTable.id, status: lpPagesTable.status, vars: lpPagesTable.pageVariables })
    .from(lpPagesTable).where(and(eq(lpPagesTable.tenantId, tenantId), eq(lpPagesTable.id, link.pageId))).limit(1);
  if (!page) return no("the gift page no longer exists");
  if (page.status !== "published") return no("the gift page isn't published, so the link wouldn't open");
  const vars = (page.vars && typeof page.vars === "object" ? page.vars : {}) as Record<string, unknown>;
  const pageEmail = String(vars.email ?? "").trim().toLowerCase();
  if (pageEmail && pageEmail !== r.email) return no("the gift link on this row was made for a different email address");

  const [contact] = link.contactId
    ? await db.select().from(salesContactsTable).where(and(eq(salesContactsTable.id, link.contactId), eq(salesContactsTable.tenantId, tenantId))).limit(1)
    : await db.select().from(salesContactsTable).where(and(eq(salesContactsTable.tenantId, tenantId), sql`lower(${salesContactsTable.email}) = ${r.email}`)).limit(1);
  if (contact?.status === "unsubscribed") return no("this person has unsubscribed from emails");

  const [lead] = await db.select({ at: lpLeadsTable.createdAt }).from(lpLeadsTable).where(and(eq(lpLeadsTable.tenantId, tenantId), eq(lpLeadsTable.pageId, page.id))).limit(1);
  if (lead) return no(`they already claimed their gift on ${day(lead.at)}`);
  const [earlier] = await db.select({ at: salesEmailSendsTable.sentAt }).from(salesEmailSendsTable)
    .where(and(eq(salesEmailSendsTable.hotlinkId, link.id), isNotNull(salesEmailSendsTable.sentAt))).orderBy(desc(salesEmailSendsTable.sentAt)).limit(1);
  if (earlier) return no(`this gift link was already emailed on ${day(earlier.at)}`);
  if (vars[CLAIM]) return no("this gift link's email is already being sent or was sent");
  return { ok: true, link: { id: link.id, pageId: link.pageId, contactId: link.contactId }, page: { id: page.id }, vars, contact };
}

/**
 * Send one request's email. Returns the text for the row's "Email sent" cell:
 * "Sent …" when it went, "Not sent: …" with what to fix when it didn't.
 */
export async function sendGiftRequestEmail(tenantId: number, r: SendRequest, ctx: { templates: EmailTemplate[]; reps: RepDirectory; today: string }): Promise<{ sent: boolean; text: string }> {
  const no = (why: string) => ({ sent: false, text: `Not sent: ${why}` });
  const checked = await checkGiftLink(tenantId, r);
  if (!checked.ok) return no(checked.why);
  const { link, page, vars, contact } = checked;

  const rep = ctx.reps.get(r.rep_email);
  if (!rep) return no(r.rep_email ? `${r.rep_email} isn't in Sales Reps in LP Studio` : "add the rep's email");
  const email = composeGiftEmail(r.template, ctx.templates, { firstName: r.first_name || String(vars.first_name ?? ""), company: r.company, link: r.link, repName: rep.name, repPhone: rep.phone });
  if (!email.ok) return no(email.why);

  const card = await giftEmailCard(tenantId, page.id, r.link);

  // Claim the page before sending: a second run (or app instance) can't email it too.
  const claimed = await db.update(lpPagesTable)
    .set({ pageVariables: sql`coalesce(${lpPagesTable.pageVariables}, '{}'::jsonb) || jsonb_build_object(${CLAIM}::text, ${new Date().toISOString()}::text)` })
    .where(and(eq(lpPagesTable.id, page.id), eq(lpPagesTable.tenantId, tenantId), sql`(${lpPagesTable.pageVariables}->>${CLAIM}) is null`))
    .returning({ id: lpPagesTable.id });
  if (!claimed.length) return no("this gift link's email is already being sent or was sent");
  const unclaim = () => db.update(lpPagesTable).set({ pageVariables: sql`${lpPagesTable.pageVariables} - ${CLAIM}::text` }).where(eq(lpPagesTable.id, page.id)).catch(() => {});

  let via: "gmail" | "domain" | null = null;
  let providerId: string | null = null;
  let failure = "";
  try {
    const conns = await db.select().from(lpGoogleConnectionsTable)
      .where(and(eq(lpGoogleConnectionsTable.tenantId, tenantId), sql`lower(${lpGoogleConnectionsTable.googleEmail}) = ${r.rep_email}`));
    const conn = conns.find((c) => canSendMail(c));
    if (conn) {
      const g = await sendGmail(conn.id, giftEmailMime({ to: r.email, subject: email.subject, body: email.body, link: r.link, card }));
      if (g.ok) { via = "gmail"; providerId = g.messageId; }
      else logger.warn({ tenantId, connectionId: conn.id, reason: g.reason }, "gift requests: rep's Gmail wouldn't send; using the sending domain");
    }
    if (!via) {
      const d = await sendFromDomain(tenantId, { to: r.email, subject: email.subject, body: email.body, link: r.link, card, repName: rep.name, repEmail: r.rep_email });
      if (d.ok) { via = "domain"; providerId = d.id; } else failure = d.error;
    }
  } catch (err) {
    failure = String(err).slice(0, 200);
  }
  if (!via) {
    await unclaim();
    logger.warn({ tenantId, pageId: page.id, failure }, "gift requests: email failed");
    return no("the email couldn't be sent. LP Studio will try again on the next check.");
  }

  // Activity log, after the send: the email is out, so a logging hiccup must not look like a failure.
  try {
    if (contact) {
      await db.insert(salesEmailSendsTable).values({
        contactId: contact.id, hotlinkId: link.id, email: r.email, status: "sent", sentAt: new Date(),
        metadata: { via, source: "gift-requests-sheet", pageId: page.id, template: email.template, sentAs: r.rep_email, ...(via === "gmail" ? { gmailMessageId: providerId } : { resendId: providerId }) },
      });
      const [sig] = await db.insert(salesSignalsTable).values({ tenantId, accountId: contact.accountId, contactId: contact.id, hotlinkId: link.id, type: "email_sent", source: email.subject, metadata: { single: true, via, pageId: page.id, source: "gift-requests-sheet" } }).returning();
      if (sig) broadcastSignal(sig);
      if (contact.salesforceId) {
        const sf = await sfdcService.getActiveConnection(tenantId);
        if (sf) await sfdcService.logEmailActivity(sf.id, { contactSalesforceId: contact.salesforceId, subject: email.subject });
      }
    }
  } catch (err) {
    logger.warn({ err, tenantId, pageId: page.id }, "gift requests: email sent, activity log failed");
  }
  return { sent: true, text: via === "gmail" ? `Sent ${ctx.today} from ${r.rep_email}'s Gmail` : `Sent ${ctx.today} as ${rep.name} (replies go to ${r.rep_email})` };
}
