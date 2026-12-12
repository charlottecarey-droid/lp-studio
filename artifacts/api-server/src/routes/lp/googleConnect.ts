/**
 * "Connect Google" for a team member (read-only calendar events + Docs).
 *
 *   GET    /lp/google/status      is it set up, and is this member connected
 *   GET    /lp/google/auth-url    the consent URL to send the browser to
 *   GET    /lp/google/callback    PUBLIC: Google redirects here; who is
 *                                 connecting comes from the signed state
 *   DELETE /lp/google/connection  disconnect (rooms reading through it stop)
 *   POST   /lp/google/send-page-email  send a page's link + preview from the
 *                                 member's own Gmail (needs the optional send
 *                                 permission, asked for with auth-url?mail=1)
 *   POST   /lp/google/send-draft-email  send a drafted email to one of the
 *                                 tenant's own contacts from the member's Gmail
 *   POST   /lp/google/save-draft-email  the same email, left unsent in the
 *                                 member's Gmail Drafts (needs the optional
 *                                 drafts permission: auth-url?drafts=1)
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, lpGoogleConnectionsTable, lpPagesTable, lpRoomSettingsTable, salesContactsTable, salesEmailSendsTable, salesHotlinksTable, salesSignalsTable } from "@workspace/db";
import { broadcastSignal } from "../sales/signals";
import { applyEmailTracking } from "../sales/campaigns";
import { getTenantOutboundOrigin } from "../../lib/tenantHosts";
import { visiblePagesWhere } from "../../lib/pagePrivacy";
import { sfdcService } from "../../lib/sfdc-service";
import { buildDraftEmailHtml, buildDraftEmailMime, buildDraftEmailText, buildPageEmailMime, canDraftMail, canSendMail, createGmailDraft, type DraftEmailCard, isEmailAddress, isWebUrl, sendGmail } from "../../lib/gmailSend";
import { getTenantId } from "../../middleware/requireAuth";
import { encryptCredential } from "../../lib/encryption";
import { getRequestHost } from "../../lib/requestHost";
import {
  REQUIRED_SCOPES,
  exchangeGoogleCode,
  forgetGoogleAccessToken,
  googleConsentUrl,
  googleWorkspaceConfigured,
  googleWorkspaceSetup,
  revokeGoogleToken,
  safeReturnPath,
  signConnectState,
  verifyConnectState,
} from "../../lib/googleWorkspace";

const router: IRouter = Router();

const mine = (tenantId: number, userId: number) => and(eq(lpGoogleConnectionsTable.tenantId, tenantId), eq(lpGoogleConnectionsTable.userId, userId));

router.get("/lp/google/status", async (req: Request, res: Response): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res);
    if (tenantId == null) return;
    const userId = req.authUser?.userId;
    const [row] = userId ? await db.select().from(lpGoogleConnectionsTable).where(mine(tenantId, userId)).limit(1) : [];
    res.json({ configured: googleWorkspaceConfigured(), setup: googleWorkspaceConfigured() ? googleWorkspaceSetup() : null, connection: row ? { id: row.id, googleEmail: row.googleEmail, status: row.status, lastError: row.lastError } : null, canSendMail: canSendMail(row), canDraftMail: canDraftMail(row) });
  } catch (err) {
    req.log.error({ err }, "google status failed");
    res.status(500).json({ error: "Could not check the Google connection" });
  }
});

router.get("/lp/google/auth-url", async (req: Request, res: Response): Promise<void> => {
  const tenantId = getTenantId(req, res);
  if (tenantId == null) return;
  const user = req.authUser;
  if (!user) {
    res.status(401).json({ error: "Sign in first" });
    return;
  }
  if (!googleWorkspaceConfigured()) {
    res.status(503).json({ error: "Google isn't set up on this server." });
    return;
  }
  // Catch a mis-pasted client ID here, with the reason, rather than on Google's "client not found" page.
  const problem = googleWorkspaceSetup().problem;
  if (problem && !problem.startsWith("Only ")) {
    res.status(503).json({ error: problem });
    return;
  }
  const host = getRequestHost(req);
  const local = host.startsWith("localhost") || host.startsWith("127.");
  const returnTo = `${local ? "http" : "https"}://${host}${safeReturnPath(req.query.returnTo)}`;
  // Ask for the send permission when the member is setting up sending, and keep asking once they
  // have it, so reconnecting from a hub's Calendar tab never quietly drops it.
  // Same for the drafts permission (asked for with drafts=1, from "Save as Gmail draft").
  let mail = req.query.mail === "1";
  let drafts = req.query.drafts === "1";
  if (!mail || !drafts) {
    const [row] = await db.select({ scopes: lpGoogleConnectionsTable.scopes, status: lpGoogleConnectionsTable.status }).from(lpGoogleConnectionsTable).where(mine(tenantId, user.userId)).limit(1).catch(() => []);
    mail = mail || canSendMail(row);
    drafts = drafts || canDraftMail(row);
  }
  res.json({ url: googleConsentUrl(signConnectState({ tenantId, userId: user.userId, email: user.email.toLowerCase(), returnTo }), { mail, drafts }) });
});

/** Send the browser back to where the member started, with the outcome in the query string. */
function back(res: Response, returnTo: string, outcome: string): void {
  const u = new URL(returnTo);
  u.searchParams.set("google", outcome);
  res.redirect(302, u.toString());
}

router.get("/lp/google/callback", async (req: Request, res: Response): Promise<void> => {
  const state = verifyConnectState(req.query.state);
  if (!state) {
    res.status(400).send("This Google connection link is invalid or has expired. Go back to LP Studio and choose Connect Google again.");
    return;
  }
  try {
    if (typeof req.query.error === "string" || typeof req.query.code !== "string") return back(res, state.returnTo, "declined");
    const tokens = await exchangeGoogleCode(req.query.code);
    if (!tokens.ok) {
      req.log.warn({ error: tokens.error }, "google code exchange failed");
      return back(res, state.returnTo, "failed");
    }
    // The consent screen lets a member untick a permission; without both, the room can't read anything useful.
    if (!REQUIRED_SCOPES.every((s) => tokens.scopes.includes(s))) return back(res, state.returnTo, "missing_access");
    if (!tokens.refreshToken) return back(res, state.returnTo, "failed");
    const values = { googleEmail: tokens.googleEmail || state.email, refreshToken: encryptCredential(tokens.refreshToken), scopes: tokens.scopes.join(" "), status: "connected", lastError: null, userEmail: state.email, updatedAt: new Date() };
    const [row] = await db
      .insert(lpGoogleConnectionsTable)
      .values({ tenantId: state.tenantId, userId: state.userId, ...values })
      .onConflictDoUpdate({ target: [lpGoogleConnectionsTable.tenantId, lpGoogleConnectionsTable.userId], set: values })
      .returning({ id: lpGoogleConnectionsTable.id });
    if (row) forgetGoogleAccessToken(row.id);
    back(res, state.returnTo, "connected");
  } catch (err) {
    req.log.error({ err }, "google connect callback failed");
    back(res, state.returnTo, "failed");
  }
});

router.delete("/lp/google/connection", async (req: Request, res: Response): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res);
    if (tenantId == null) return;
    const userId = req.authUser?.userId;
    const [row] = userId ? await db.select().from(lpGoogleConnectionsTable).where(mine(tenantId, userId)).limit(1) : [];
    if (!row) {
      res.json({ ok: true });
      return;
    }
    await revokeGoogleToken(row.refreshToken);
    // Rooms that were reading through this connection stop reading; the meetings already in them stay.
    await db.update(lpRoomSettingsTable).set({ calendarConnectionId: null, calendarId: null, calendarSyncNote: "The Google connection this room used was disconnected." }).where(and(eq(lpRoomSettingsTable.tenantId, tenantId), eq(lpRoomSettingsTable.calendarConnectionId, row.id)));
    await db.delete(lpGoogleConnectionsTable).where(eq(lpGoogleConnectionsTable.id, row.id));
    forgetGoogleAccessToken(row.id);
    res.json({ ok: true });
  } catch (err) {
    req.log.error({ err }, "google disconnect failed");
    res.status(500).json({ error: "Could not disconnect Google" });
  }
});

const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");

router.post("/lp/google/send-page-email", async (req: Request, res: Response): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res);
    if (tenantId == null) return;
    const userId = req.authUser?.userId;
    if (!userId) {
      res.status(401).json({ error: "Sign in first" });
      return;
    }
    const pageId = Number(req.body?.pageId);
    const to = text(req.body?.to, 254).trim();
    const subject = text(req.body?.subject, 200).trim();
    const message = text(req.body?.message, 5000);
    const pageUrl = text(req.body?.pageUrl, 2000).trim();
    const imageUrl = text(req.body?.imageUrl, 2000).trim();
    if (!Number.isInteger(pageId) || !isEmailAddress(to) || !subject || !isWebUrl(pageUrl) || (imageUrl && !isWebUrl(imageUrl))) {
      res.status(400).json({ error: "A page, a valid recipient email, a subject and the page link are required." });
      return;
    }
    const [page] = await db.select({ id: lpPagesTable.id, status: lpPagesTable.status }).from(lpPagesTable).where(and(eq(lpPagesTable.id, pageId), eq(lpPagesTable.tenantId, tenantId))).limit(1);
    if (!page) {
      res.status(404).json({ error: "Page not found" });
      return;
    }
    // Never email a link that shows "not found".
    if (page.status !== "published") {
      res.status(409).json({ error: "Publish this page before sending it." });
      return;
    }
    const [conn] = await db.select().from(lpGoogleConnectionsTable).where(mine(tenantId, userId)).limit(1);
    if (!canSendMail(conn)) {
      res.status(409).json({ error: "Connect Google with sending turned on in Settings first.", reconnect: true });
      return;
    }
    const sent = await sendGmail(conn!.id, buildPageEmailMime({ to, subject, message, pageUrl, imageUrl, linkLabel: text(req.body?.linkLabel, 120) }));
    if (!sent.ok) {
      req.log.warn({ connectionId: conn!.id, reason: sent.reason }, "gmail page send failed");
      res.status(sent.reason === "reconnect" ? 409 : 502).json({ error: sent.error, reconnect: sent.reason === "reconnect" });
      return;
    }
    res.json({ ok: true, from: conn!.googleEmail });

    // Activity log, after the reply: the email is already out, so a logging hiccup must not look like a failed send.
    void (async () => {
      const [link] = await db.select({ id: salesHotlinksTable.id, contactId: salesHotlinksTable.contactId }).from(salesHotlinksTable).where(and(eq(salesHotlinksTable.tenantId, tenantId), eq(salesHotlinksTable.pageId, pageId), eq(salesHotlinksTable.isActive, true))).orderBy(desc(salesHotlinksTable.createdAt)).limit(1);
      const [contact] = link?.contactId
        ? await db.select().from(salesContactsTable).where(and(eq(salesContactsTable.id, link.contactId), eq(salesContactsTable.tenantId, tenantId))).limit(1)
        : await db.select().from(salesContactsTable).where(and(eq(salesContactsTable.tenantId, tenantId), sql`lower(${salesContactsTable.email}) = ${to.toLowerCase()}`)).limit(1);
      if (!contact) return;
      await db.insert(salesEmailSendsTable).values({ contactId: contact.id, hotlinkId: link?.id ?? null, email: to, status: "sent", sentAt: new Date(), metadata: { via: "gmail", pageId, gmailMessageId: sent.messageId, sentBy: conn!.googleEmail } });
      const [sig] = await db.insert(salesSignalsTable).values({ tenantId, accountId: contact.accountId, contactId: contact.id, hotlinkId: link?.id ?? null, type: "email_sent", source: subject, metadata: { single: true, via: "gmail", pageId } }).returning();
      if (sig) broadcastSignal(sig);
      if (contact.salesforceId) {
        const sf = await sfdcService.getActiveConnection(tenantId);
        if (sf) await sfdcService.logEmailActivity(sf.id, { contactSalesforceId: contact.salesforceId, subject });
      }
    })().catch((err) => req.log.warn({ err, pageId }, "gmail page send: activity log failed"));
  } catch (err) {
    req.log.error({ err }, "gmail page send failed");
    if (!res.headersSent) res.status(500).json({ error: "Could not send the email" });
  }
});

/** One handler for both: send the drafted email now, or leave it in the member's Gmail Drafts. */
const draftEmailRoute = (asDraft: boolean) => async (req: Request, res: Response): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res);
    if (tenantId == null) return;
    const userId = req.authUser?.userId;
    if (!userId) {
      res.status(401).json({ error: "Sign in first" });
      return;
    }
    const contactId = Number(req.body?.contactId);
    const subject = text(req.body?.subject, 200).trim();
    const body = text(req.body?.body, 10000).trim();
    if (!Number.isInteger(contactId) || !subject || !body) {
      res.status(400).json({ error: "A contact, a subject and an email body are required." });
      return;
    }
    // The recipient is always the contact's own address on file, never one the caller supplies.
    const [contact] = await db.select().from(salesContactsTable).where(and(eq(salesContactsTable.id, contactId), eq(salesContactsTable.tenantId, tenantId))).limit(1);
    if (!contact) {
      res.status(404).json({ error: "Contact not found" });
      return;
    }
    const to = (contact.email ?? "").trim();
    if (!isEmailAddress(to)) {
      res.status(400).json({ error: "This contact has no valid email address." });
      return;
    }
    // Optional page link: one of THIS contact's own active hotlinks, on a published page the member may see.
    const hotlinkId = req.body?.hotlinkId == null ? null : Number(req.body.hotlinkId);
    const imageUrl = text(req.body?.imageUrl, 2000).trim();
    if (hotlinkId !== null && !Number.isInteger(hotlinkId) || (imageUrl && !isWebUrl(imageUrl))) {
      res.status(400).json({ error: "That page link or picture isn't valid." });
      return;
    }
    const host = await getTenantOutboundOrigin(tenantId, req);
    let card: DraftEmailCard | null = null;
    let pageId: number | null = null;
    if (hotlinkId !== null) {
      const [hl] = await db.select({ token: salesHotlinksTable.token, pageId: salesHotlinksTable.pageId, status: lpPagesTable.status })
        .from(salesHotlinksTable)
        .innerJoin(lpPagesTable, eq(salesHotlinksTable.pageId, lpPagesTable.id))
        .where(and(eq(salesHotlinksTable.id, hotlinkId), eq(salesHotlinksTable.tenantId, tenantId), eq(salesHotlinksTable.contactId, contact.id), eq(salesHotlinksTable.isActive, true), eq(lpPagesTable.tenantId, tenantId), visiblePagesWhere(req.authUser)))
        .limit(1);
      if (!hl) {
        res.status(404).json({ error: "That page link no longer exists for this contact. Pick another page or remove the link." });
        return;
      }
      // Never email a link that shows "not found".
      if (hl.status !== "published") {
        res.status(409).json({ error: "Publish this page before sending it." });
        return;
      }
      pageId = hl.pageId;
      card = { pageUrl: `${host}/p/${hl.token}`, imageUrl, linkLabel: text(req.body?.linkLabel, 120) };
    }
    const [conn] = await db.select().from(lpGoogleConnectionsTable).where(mine(tenantId, userId)).limit(1);
    if (!canSendMail(conn)) {
      res.status(409).json({ error: "Connect Google with sending turned on in Settings first.", reconnect: true });
      return;
    }
    if (asDraft) {
      if (!canDraftMail(conn)) {
        res.status(409).json({ error: "Allow LP Studio to save drafts in your Gmail first.", needsDrafts: true });
        return;
      }
      // No open pixel or click wrapping on a draft: it isn't sent yet, and the rep viewing their own
      // draft would count as an open. The page link is still the contact's own tracked link.
      const saved = await createGmailDraft(conn!.id, buildDraftEmailMime({ to, subject, text: buildDraftEmailText(body, card), html: buildDraftEmailHtml(body, card) }));
      if (!saved.ok) {
        req.log.warn({ connectionId: conn!.id, reason: saved.reason }, "gmail draft save failed");
        res.status(saved.reason === "reconnect" ? 409 : 502).json({ error: saved.error, needsDrafts: saved.reason === "reconnect" });
        return;
      }
      res.json({ ok: true, from: conn!.googleEmail, to, openUrl: `https://mail.google.com/mail/?authuser=${encodeURIComponent(conn!.googleEmail)}#drafts${saved.messageId ? `?compose=${saved.messageId}` : ""}` });
      return;
    }
    // The send row comes first: its id is what the open pixel and click links report back on.
    const [row] = await db.insert(salesEmailSendsTable).values({ contactId: contact.id, hotlinkId, email: to, status: "sent", sentAt: new Date(), metadata: { via: "gmail", draft: true, pageId, sentBy: conn!.googleEmail } }).returning({ id: salesEmailSendsTable.id });
    const html = applyEmailTracking(buildDraftEmailHtml(body, card), host, row.id);
    const sent = await sendGmail(conn!.id, buildDraftEmailMime({ to, subject, text: buildDraftEmailText(body, card), html }));
    if (!sent.ok) {
      await db.delete(salesEmailSendsTable).where(eq(salesEmailSendsTable.id, row.id)).catch(() => {});
      req.log.warn({ connectionId: conn!.id, reason: sent.reason }, "gmail draft send failed");
      res.status(sent.reason === "reconnect" ? 409 : 502).json({ error: sent.error, reconnect: sent.reason === "reconnect" });
      return;
    }
    res.json({ ok: true, from: conn!.googleEmail, to });

    // Activity log, after the reply: the email is already out, so a logging hiccup must not look like a failed send.
    void (async () => {
      const [sig] = await db.insert(salesSignalsTable).values({ tenantId, accountId: contact.accountId, contactId: contact.id, hotlinkId, type: "email_sent", source: subject, metadata: { single: true, via: "gmail", draft: true, pageId } }).returning();
      if (sig) broadcastSignal(sig);
      if (contact.salesforceId) {
        const sf = await sfdcService.getActiveConnection(tenantId);
        if (sf) await sfdcService.logEmailActivity(sf.id, { contactSalesforceId: contact.salesforceId, subject });
      }
    })().catch((err) => req.log.warn({ err, contactId }, "gmail draft send: activity log failed"));
  } catch (err) {
    req.log.error({ err }, "gmail draft send failed");
    if (!res.headersSent) res.status(500).json({ error: asDraft ? "Could not save the draft" : "Could not send the email" });
  }
};

router.post("/lp/google/send-draft-email", draftEmailRoute(false));
router.post("/lp/google/save-draft-email", draftEmailRoute(true));

export default router;
