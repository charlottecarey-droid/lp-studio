import { roomActionEmailBody } from "./partnerRoomEmail";
import { pickMarketoDuplicate, isDuplicateRefusal, sfdcId18, type MarketoDuplicate } from "./marketoDuplicates";
import { logger } from "./logger";
import { renderEmail, expandEmailVars } from "./emailRender";
import { getNotificationTemplate } from "./notificationTemplates";
import { renderTenantEmail } from "./tenantEmailRender";
import {
  resolveEmailShellForEmail,
  resolveTenantShell,
  getTenantInviteBrandingEnabled,
} from "./tenantEmailShell";
import { buildLeadFieldsTable, buildLeadVariantNote } from "./tenantEmailAssets";
import { platformFromAddress, platformReplyTo } from "./platformSender";
import { resolveTenantSenderSafe } from "./tenantSender";

/**
 * Plain-text token substitution for email SUBJECTS (no HTML escaping). Mirrors
 * the dispatcher's substitution but is local so subjects don't depend on the
 * HTML-escaping interpolator.
 */
function interpolatePlainText(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : "",
  );
}

/**
 * Render a SYSTEM email (transactional/auth) from its `notification_templates`
 * registry entry, merged with SuperAdmin overrides. Returns `{ subject, html }`
 * on success, or `null` when the operator can't be trusted to have produced a
 * sendable email — in which case the caller MUST fall back to its hardcoded
 * HTML so sign-in / billing alerts can never break. `null` is returned when the
 * template is missing, disabled, has a blank body/subject, or rendering throws.
 *
 * The action URL is passed in `vars.ctaUrl` and is HTML-escaped on substitution,
 * so the magic-link / reset / verify URL is preserved verbatim inside the href.
 */
export async function renderSystemEmail(
  key: string,
  vars: Record<string, string>,
  tenantId?: number | null,
): Promise<{ subject: string; html: string } | null> {
  try {
    const tpl = await getNotificationTemplate(key);
    if (!tpl || !tpl.enabled) return null;
    const body = (tpl.bodyHtml ?? "").trim();
    if (!body) return null;
    // Brandable account emails (payment_failed, slug_redirect_expiry) co-brand
    // with the tenant's own logo when a tenantId is supplied; auth/trust emails
    // (magic link, reset, verify, invite) pass no tenantId and stay LP Studio.
    const { shell, physicalAddress } = await resolveEmailShellForEmail({
      key,
      tenantId,
      wrapInShell: tpl.wrapInShell,
    });
    // Inject the tenant's saved postal address into the `{{physicalAddress}}`
    // footer token unless explicitly provided; expandEmailVars defaults missing
    // values to "" so an unset address omits the line cleanly.
    const expanded = expandEmailVars(
      vars.physicalAddress === undefined && physicalAddress
        ? { ...vars, physicalAddress }
        : vars,
    );
    const html = renderEmail({
      shell,
      bodyHtml: tpl.bodyHtml,
      wrapInShell: tpl.wrapInShell,
      vars: expanded,
    });
    if (!html || !html.trim()) return null;
    const subject = interpolatePlainText(tpl.emailSubject ?? "", expanded).trim();
    if (!subject) return null;
    return { subject, html };
  } catch (err) {
    logger.error({ err, key }, "system email template render failed — using code fallback");
    return null;
  }
}

/** Best-effort origin of an action URL, for deriving footer/workspace links. */
function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

/** Best-effort host (no scheme) of an action URL, for display in email copy. */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

export interface InvitePayload {
  inviteeEmail: string;
  inviterName: string;
  tenantName: string;
  roleName: string;
  isNewUser: boolean;
  signInUrl: string;
  fromEmail?: string;
  /**
   * The inviting workspace's tenant id. When present AND the tenant has opted in
   * (self-serve `brand_invite_emails` flag, default OFF), the seat-activation
   * email renders into the tenant's OWN branded shell instead of the platform
   * LP Studio shell. Omitted/absent → unchanged platform-branded behavior.
   */
  tenantId?: number | null;
}

/**
 * Body markup for a seat-activation invite rendered into a TENANT'S branded
 * shell (the self-serve `brand_invite_emails` opt-in). The branded shell renders
 * no headline of its own (its header is just the tenant logo + accent strip), so
 * the body bakes the headline as an H1 — mirroring `buildDefaultBodyHtml`. Every
 * dynamic value is inlined HTML-escaped here (the URL too), so the returned
 * string carries NO `{{token}}` the shell render could blank, and `bodyText`
 * (trusted HTML with `<strong>`) is passed through verbatim.
 */
function buildBrandedInviteBody(opts: {
  headline: string;
  bodyText: string;
  ctaLabel: string;
  signInUrl: string;
  inviteeEmail: string;
}): string {
  const { headline, bodyText, ctaLabel, signInUrl, inviteeEmail } = opts;
  const safeUrl = escapeHtml(signInUrl);
  return `<h1 style="margin:0;font-family:'DM Sans','Helvetica Neue',Helvetica,Arial,sans-serif;font-size:30px;line-height:1.12;font-weight:800;letter-spacing:-0.03em;color:#1A1815;">${escapeHtml(
    headline,
  )}</h1>
              <p style="margin:20px 0 0 0;font-family:'Inter','Helvetica Neue',Helvetica,Arial,sans-serif;font-size:16px;line-height:1.62;color:#2A2722;">
                ${bodyText}
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:30px;">
                <tr>
                  <td style="background:#1A1815;border-radius:6px;">
                    <a href="${safeUrl}" target="_blank"
                       style="display:inline-block;padding:14px 26px;font-family:'DM Sans','Helvetica Neue',Helvetica,Arial,sans-serif;font-size:14px;font-weight:600;letter-spacing:-0.005em;color:#F6F2E9;text-decoration:none;border-radius:6px;">
                      ${escapeHtml(ctaLabel)} →
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:26px 0 0 0;font-family:'Inter','Helvetica Neue',Helvetica,Arial,sans-serif;font-size:13px;line-height:1.6;color:#6B6660;">
                Or paste this link into your browser:<br />
                <a href="${safeUrl}" target="_blank" style="color:#6B6660;word-break:break-all;">${safeUrl}</a>
              </p>
              <p style="margin:16px 0 0 0;font-family:'Inter','Helvetica Neue',Helvetica,Arial,sans-serif;font-size:13px;line-height:1.6;color:#9A948C;">
                Sign in using the account associated with ${escapeHtml(
                  inviteeEmail,
                )}. If you weren't expecting this invitation, you can safely ignore this email.
              </p>`;
}

export async function sendInviteEmail(invite: InvitePayload): Promise<void> {
  const apiKey = process.env["RESEND_API_KEY"];
  if (!apiKey) {
    logger.warn("RESEND_API_KEY not set — skipping invite email");
    return;
  }

  const { inviteeEmail, inviterName, tenantName, roleName, isNewUser, signInUrl } = invite;

  const actionLabel = isNewUser ? "Create your account" : "Sign in to accept";
  const headline = isNewUser
    ? `You've been invited to join ${tenantName}`
    : `You now have access to ${tenantName}`;
  const bodyText = isNewUser
    ? `${escapeHtml(inviterName)} has invited you to join <strong>${escapeHtml(tenantName)}</strong> on LP Studio as a <strong>${escapeHtml(roleName)}</strong>. Create your account to get started.`
    : `${escapeHtml(inviterName)} has added you to <strong>${escapeHtml(tenantName)}</strong> on LP Studio as a <strong>${escapeHtml(roleName)}</strong>. Sign in to access your workspace.`;

  // Hard fallback: a fully self-contained branded HTML document that does NOT
  // depend on the editable shell, so a broken/blank shell override can never
  // break invite delivery. The role + workspace are already named inline in
  // bodyText, so the standalone fallback omits the separate role badge.
  const fallbackHtml = buildAuthActionEmailHtml({
    headline,
    bodyHtml: bodyText,
    ctaLabel: actionLabel,
    ctaUrl: signInUrl,
    footerNote: `Sign in using the Google account associated with ${inviteeEmail}. If you weren't expecting this invitation, you can safely ignore this email.`,
  });

  const fallbackSubject = isNewUser
    ? `You've been invited to join ${tenantName} on LP Studio`
    : `You now have access to ${tenantName} on LP Studio`;

  let subject = fallbackSubject;
  let html = fallbackHtml;
  let brandedSent = false;

  // Self-serve opt-in: if the inviting workspace has turned ON `brand_invite_emails`,
  // render the seat-activation email into the TENANT'S branded shell instead of
  // the platform LP Studio chrome. Default OFF preserves the anti-phishing default
  // (platform-branded) for account-access emails. Wrapped in try/catch and gated
  // on the flag so any failure here falls through to the unchanged platform path
  // below — a broken brand shell can never break invite delivery (hard fallback).
  if (invite.tenantId != null) {
    try {
      if (await getTenantInviteBrandingEnabled(invite.tenantId)) {
        const resolved = await resolveTenantShell(invite.tenantId);
        const bodyHtml = buildBrandedInviteBody({
          headline,
          bodyText,
          ctaLabel: actionLabel,
          signInUrl,
          inviteeEmail,
        });
        const rendered = renderEmail({
          shell: resolved.shell,
          bodyHtml,
          wrapInShell: true,
          vars: expandEmailVars({
            headline,
            subject: fallbackSubject,
            physicalAddress: resolved.physicalAddress,
            workspaceUrl: originOf(signInUrl),
            workspaceHost: hostOf(signInUrl),
          }),
        });
        // Hard fallback: an empty/blank shell override (shell_html can be saved
        // as ""), or one whose body slot didn't survive, can render to nothing.
        // Never send an empty invite — drop through to the platform path below.
        if (rendered.replace(/<[^>]*>/g, "").trim().length === 0) {
          throw new Error("branded invite rendered empty");
        }
        html = rendered;
        // Brand-appropriate subject (the body chrome is the tenant's, so drop the
        // platform name from the inbox line too).
        subject = isNewUser
          ? `You've been invited to join ${tenantName}`
          : `You now have access to ${tenantName}`;
        brandedSent = true;
      }
    } catch (err) {
      logger.error(
        { err, tenantId: invite.tenantId, inviteeEmail },
        "Branded invite render failed; falling back to platform shell",
      );
      brandedSent = false;
    }
  }

  if (!brandedSent) {
    // Prefer the editable registry template; the variable sentence and CTA label
    // ride along as tokens so one template covers both new-account and added-user
    // cases. Falls back to the hardcoded invite above on any failure.
    const tpl = await renderSystemEmail("workspace_invite", {
      headline,
      inviteBody: bodyText,
      tenantName,
      roleName,
      inviterName,
      ctaUrl: signInUrl,
      acceptUrl: signInUrl,
      ctaLabel: actionLabel,
      recipientEmail: inviteeEmail,
      recipientName: inviterName,
      workspaceUrl: originOf(signInUrl),
      workspaceHost: hostOf(signInUrl),
    });
    subject = tpl?.subject ?? fallbackSubject;
    html = tpl?.html ?? fallbackHtml;
  }

  try {
    await retryFetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: invite.fromEmail ?? platformFromAddress(),
        reply_to: platformReplyTo(),
        to: [inviteeEmail],
        subject,
        html,
      }),
    });
    logger.info({ inviteeEmail, tenantName }, "Invite email sent");
  } catch (err) {
    logger.error({ err, inviteeEmail }, "Failed to send invite email");
  }
}

/**
 * Single source of truth for the LP Studio–branded transactional email shell:
 * the dark-green header with the LP wordmark, the white content card, and the
 * grey footer note. `contentHtml` is injected verbatim into the white content
 * cell, so callers own their body markup (paragraphs, CTAs, alert panels, …).
 * `headline` is treated as trusted/pre-escaped HTML (callers escape any
 * interpolated user data); `footerNote` is plain text and is escaped here.
 */
function buildLpEmailShell(opts: {
  headline: string;
  contentHtml: string;
  footerNote: string;
  maxWidth?: number;
}): string {
  const { headline, contentHtml, footerNote, maxWidth = 560 } = opts;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${headline}</title>
</head>
<body style="margin:0;padding:0;background:#f0f4f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background:#f0f4f0;padding:40px 20px">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="max-width:${maxWidth}px;width:100%">
          <tr>
            <td style="background:#003A30;border-radius:12px 12px 0 0;padding:32px 40px 28px">
              <div style="margin-bottom:20px">
                <span style="font-size:22px;font-weight:700;letter-spacing:-0.5px">
                  <span style="color:#C7E738">LP</span><span style="color:rgba(255,255,255,0.9)"> Studio</span>
                </span>
              </div>
              <h1 style="margin:0;color:#ffffff;font-size:22px;font-weight:600;line-height:1.3">${headline}</h1>
            </td>
          </tr>
          <tr>
            <td style="background:#ffffff;padding:32px 40px">
${contentHtml}
            </td>
          </tr>
          <tr>
            <td style="background:#f8faf8;border-radius:0 0 12px 12px;padding:20px 40px;border-top:1px solid #e5e7eb">
              <p style="margin:0;font-size:12px;color:#9ca3af;line-height:1.5">${escapeHtml(footerNote)}</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Auth-action email (magic link / password reset / email verification): a
 * single body paragraph, a lime CTA button, an optional expiry note, and the
 * "paste this link" fallback line — rendered inside the shared LP shell.
 */
function buildAuthActionEmailHtml(opts: {
  headline: string;
  bodyHtml: string;
  ctaLabel: string;
  ctaUrl: string;
  footerNote: string;
  expiryNote?: string;
}): string {
  const { headline, bodyHtml, ctaLabel, ctaUrl, footerNote, expiryNote } = opts;
  const contentHtml = `              <p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#374151">
                ${bodyHtml}
              </p>
              <table cellpadding="0" cellspacing="0" role="presentation">
                <tr>
                  <td style="background:#C7E738;border-radius:8px">
                    <a href="${escapeHtml(ctaUrl)}" target="_blank"
                       style="display:inline-block;padding:14px 28px;font-size:15px;font-weight:600;color:#003A30;text-decoration:none;letter-spacing:-0.1px">
                      ${escapeHtml(ctaLabel)} →
                    </a>
                  </td>
                </tr>
              </table>
              ${expiryNote ? `<p style="margin:24px 0 0;font-size:13px;color:#9ca3af;line-height:1.6">${escapeHtml(expiryNote)}</p>` : ""}
              <p style="margin:16px 0 0;font-size:12px;color:#b6bcc4;line-height:1.6;word-break:break-all">
                Or paste this link into your browser: ${escapeHtml(ctaUrl)}
              </p>`;
  return buildLpEmailShell({ headline, contentHtml, footerNote, maxWidth: 520 });
}

async function sendAuthActionEmail(opts: {
  to: string;
  subject: string;
  html: string;
  fromEmail?: string;
  replyTo?: string;
  logContext: Record<string, unknown>;
  logMessage: string;
}): Promise<boolean> {
  const apiKey = process.env["RESEND_API_KEY"];
  if (!apiKey) {
    logger.warn(`RESEND_API_KEY not set — skipping ${opts.logMessage}`);
    return false;
  }
  try {
    await retryFetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: opts.fromEmail ?? platformFromAddress(),
        reply_to: opts.replyTo ?? platformReplyTo(),
        to: [opts.to],
        subject: opts.subject,
        html: opts.html,
      }),
    });
    logger.info(opts.logContext, `${opts.logMessage} sent`);
    return true;
  } catch (err) {
    logger.error({ err, ...opts.logContext }, `Failed to send ${opts.logMessage}`);
    return false;
  }
}

/**
 * Passwordless sign-in ("magic link"). Returns true if Resend accepted the
 * message. The link verifies the address on redemption, so it doubles as
 * email verification.
 */
export async function sendMagicLinkEmail(payload: {
  recipientEmail: string;
  magicLinkUrl: string;
  expiryLabel: string;
}): Promise<boolean> {
  const { recipientEmail, magicLinkUrl, expiryLabel } = payload;
  const fallbackHtml = buildAuthActionEmailHtml({
    headline: "Your sign-in link",
    bodyHtml: "Click the button below to sign in to LP Studio. No password needed.",
    ctaLabel: "Sign in to LP Studio",
    ctaUrl: magicLinkUrl,
    expiryNote: `This link expires in ${expiryLabel} and can only be used once. If you didn't request it, you can safely ignore this email.`,
    footerNote: "You're receiving this because someone requested a sign-in link for this email address on LP Studio.",
  });
  const tpl = await renderSystemEmail("magic_link", {
    headline: "Your sign-in link",
    ctaUrl: magicLinkUrl,
    expiryLabel,
    recipientEmail,
    workspaceUrl: originOf(magicLinkUrl),
  });
  return sendAuthActionEmail({
    to: recipientEmail,
    subject: tpl?.subject ?? "Your LP Studio sign-in link",
    html: tpl?.html ?? fallbackHtml,
    logContext: { recipientEmail },
    logMessage: "magic-link email",
  });
}

/**
 * A Partner Workspace email to the customer, in the workspace's own email shell
 * (its logo, header colour and footer) rather than LP Studio's: the customer
 * knows the partner, not the tool. Falls back to the LP Studio frame when the
 * workspace has no brand to draw from, or when the shell renders to nothing
 * (a blank shell override), so a broken shell can never stop the link going out.
 */
async function buildRoomActionEmailHtml(tenantId: number, opts: { headline: string; bodyHtml: string; ctaLabel: string; ctaUrl: string; footerNote: string; expiryNote?: string }): Promise<string> {
  const fallback = buildAuthActionEmailHtml(opts);
  try {
    const resolved = await resolveTenantShell(tenantId);
    if (resolved.source === "platform") return fallback;
    const rendered = renderEmail({
      shell: resolved.shell,
      bodyHtml: roomActionEmailBody({ ...opts, buttonColor: resolved.shell.headerBg }),
      wrapInShell: true,
      vars: expandEmailVars({ headline: opts.headline, subject: opts.headline, physicalAddress: resolved.physicalAddress, workspaceUrl: originOf(opts.ctaUrl), workspaceHost: hostOf(opts.ctaUrl) }),
    });
    // The link must be in what we send: an override whose body slot is missing renders without it.
    if (!rendered.includes(escapeHtml(opts.ctaUrl))) throw new Error("room email rendered without its link");
    return rendered;
  } catch (err) {
    logger.error({ err, tenantId }, "Partner Workspace email: tenant shell failed; using the platform frame");
    return fallback;
  }
}

/**
 * Partner room access link: sent when a visitor to a room page asks to act
 * (upload a file, tick a task) with an address the room allows. The link
 * carries a signed room token (lib/partnerRoom.ts) and is not single-use, so
 * mail scanners opening it first do no harm.
 */
export async function sendRoomAccessEmail(payload: {
  recipientEmail: string;
  roomUrl: string;
  roomTitle: string;
  tenantId: number;
}): Promise<boolean> {
  const { recipientEmail, roomUrl, roomTitle, tenantId } = payload;
  const html = await buildRoomActionEmailHtml(tenantId, {
    headline: "Your link to the Partner Workspace",
    bodyHtml: `Use the button below to open <strong>${escapeHtml(roomTitle)}</strong> as yourself. From there you can upload files and mark tasks done.`,
    ctaLabel: "Open the Partner Workspace",
    ctaUrl: roomUrl,
    expiryNote: "This link works on this address for 90 days. If you didn't ask for it, you can safely ignore this email.",
    footerNote: "You're receiving this because someone entered this email address to get access to a shared Partner Workspace.",
  });
  // From the workspace that owns the room (its sending identity), not the platform.
  const sender = await resolveTenantSenderSafe(tenantId, "notifications");
  return sendAuthActionEmail({
    to: recipientEmail,
    subject: `Your link to ${roomTitle}`,
    html,
    fromEmail: sender.from,
    replyTo: sender.replyTo,
    logContext: { tenantId, room: roomTitle },
    logMessage: "room access email",
  });
}

/**
 * Partner room invitation: a team member invites one of the customer's people.
 * The link carries the same signed room token as an access link, so the person
 * arrives already recognised (no email check on the page).
 */
export async function sendRoomInviteEmail(payload: {
  recipientEmail: string;
  recipientName?: string | null;
  invitedBy: string;
  note?: string | null;
  roomUrl: string;
  roomTitle: string;
  tenantId: number;
}): Promise<boolean> {
  const { recipientEmail, roomUrl, roomTitle, tenantId } = payload;
  const first = (payload.recipientName ?? "").trim().split(/\s+/)[0];
  const note = (payload.note ?? "").trim();
  const html = await buildRoomActionEmailHtml(tenantId, {
    headline: `You're invited to ${roomTitle}`,
    bodyHtml: `${first ? `Hi ${escapeHtml(first)}, ` : ""}${escapeHtml(payload.invitedBy)} invited you to <strong>${escapeHtml(roomTitle)}</strong>: the shared Partner Workspace for our partnership, with the plan, the launch kit, upcoming dates and the team on both sides.${note ? `<br><br>${escapeHtml(note).replace(/\n/g, "<br>")}` : ""}`,
    ctaLabel: "Open the Partner Workspace",
    ctaUrl: roomUrl,
    expiryNote: "This link is yours and works for 90 days. Please don't forward it: anyone who opens it acts as you.",
    footerNote: "You're receiving this because a member of your partner's team invited you to a shared Partner Workspace.",
  });
  const sender = await resolveTenantSenderSafe(tenantId, "notifications");
  return sendAuthActionEmail({
    to: recipientEmail,
    subject: `${payload.invitedBy} invited you to ${roomTitle}`,
    html,
    fromEmail: sender.from,
    replyTo: sender.replyTo,
    logContext: { tenantId, room: roomTitle },
    logMessage: "room invite email",
  });
}

/** Gift shipped / delivered alert to the rep who sent it, from the workspace's own sending identity. */
export async function sendGiftRepAlertEmail(payload: { recipientEmail: string; subject: string; html: string; tenantId: number }): Promise<boolean> {
  const sender = await resolveTenantSenderSafe(payload.tenantId, "notifications");
  return sendAuthActionEmail({
    to: payload.recipientEmail,
    subject: payload.subject,
    html: payload.html,
    fromEmail: sender.from,
    replyTo: sender.replyTo,
    logContext: { tenantId: payload.tenantId },
    logMessage: "gift rep alert email",
  });
}

/** Partner room weekly digest to one customer address, from the workspace's own sending identity. */
export async function sendRoomDigestEmail(payload: { recipientEmail: string; subject: string; html: string; tenantId: number }): Promise<boolean> {
  const sender = await resolveTenantSenderSafe(payload.tenantId, "notifications");
  return sendAuthActionEmail({
    to: payload.recipientEmail,
    subject: payload.subject,
    html: payload.html,
    fromEmail: sender.from,
    replyTo: sender.replyTo,
    logContext: { tenantId: payload.tenantId },
    logMessage: "room digest email",
  });
}

/**
 * Forgot-password reset link. Returns true if Resend accepted the message.
 */
export async function sendPasswordResetEmail(payload: {
  recipientEmail: string;
  resetUrl: string;
  expiryLabel: string;
}): Promise<boolean> {
  const { recipientEmail, resetUrl, expiryLabel } = payload;
  const fallbackHtml = buildAuthActionEmailHtml({
    headline: "Reset your password",
    bodyHtml: "We received a request to reset the password for your LP Studio account. Click below to choose a new one.",
    ctaLabel: "Reset password",
    ctaUrl: resetUrl,
    expiryNote: `This link expires in ${expiryLabel} and can only be used once. If you didn't request a reset, you can safely ignore this email — your password won't change.`,
    footerNote: "You're receiving this because a password reset was requested for this email address on LP Studio.",
  });
  const tpl = await renderSystemEmail("password_reset", {
    headline: "Reset your password",
    ctaUrl: resetUrl,
    expiryLabel,
    recipientEmail,
    workspaceUrl: originOf(resetUrl),
  });
  return sendAuthActionEmail({
    to: recipientEmail,
    subject: tpl?.subject ?? "Reset your LP Studio password",
    html: tpl?.html ?? fallbackHtml,
    logContext: { recipientEmail },
    logMessage: "password-reset email",
  });
}

/**
 * Email-address verification link sent after email+password registration.
 * Returns true if Resend accepted the message.
 */
export async function sendEmailVerificationEmail(payload: {
  recipientEmail: string;
  verifyUrl: string;
  expiryLabel: string;
}): Promise<boolean> {
  const { recipientEmail, verifyUrl, expiryLabel } = payload;
  const fallbackHtml = buildAuthActionEmailHtml({
    headline: "Confirm your email",
    bodyHtml: "Welcome to LP Studio! Please confirm this is your email address to finish setting up your account.",
    ctaLabel: "Confirm email",
    ctaUrl: verifyUrl,
    expiryNote: `This link expires in ${expiryLabel}. If you didn't create an LP Studio account, you can safely ignore this email.`,
    footerNote: "You're receiving this because an LP Studio account was created with this email address.",
  });
  const tpl = await renderSystemEmail("email_verification", {
    headline: "Confirm your email",
    ctaUrl: verifyUrl,
    expiryLabel,
    recipientEmail,
    workspaceUrl: originOf(verifyUrl),
  });
  return sendAuthActionEmail({
    to: recipientEmail,
    subject: tpl?.subject ?? "Confirm your email for LP Studio",
    html: tpl?.html ?? fallbackHtml,
    logContext: { recipientEmail },
    logMessage: "email-verification email",
  });
}

export interface SlugRedirectExpiryPayload {
  recipientEmail: string;
  /** Tenant whose brand-derived shell co-brands the email (Task #615). */
  tenantId?: number;
  tenantName: string;
  oldUrl: string;
  currentUrl: string;
  expiresAt: Date;
  daysUntilExpiry: number;
  fromEmail?: string;
}

/**
 * Returns true if the email was accepted by Resend, false otherwise (including
 * "no API key configured"). Callers use this to decide whether to mark the
 * underlying record as notified — failing sends should be retried on the next
 * scan rather than silently skipped.
 */
export async function sendSlugRedirectExpiryWarning(payload: SlugRedirectExpiryPayload): Promise<boolean> {
  const apiKey = process.env["RESEND_API_KEY"];
  if (!apiKey) {
    logger.warn("RESEND_API_KEY not set — skipping slug redirect expiry warning");
    return false;
  }

  const { recipientEmail, tenantName, oldUrl, currentUrl, expiresAt, daysUntilExpiry } = payload;
  // Deliberately do NOT honor a per-tenant from-domain here — many tenant
  // domains aren't verified with Resend, which would cause hard rejections
  // and an admin who never gets warned. The platform sender is verified.
  const fromAddress = platformFromAddress();
  const expiryFormatted = expiresAt.toUTCString().replace(/ GMT$/, " UTC");
  const headline = `An old ${escapeHtml(tenantName)} URL is about to stop working`;
  const dayLabel = daysUntilExpiry === 1 ? "1 day" : `${daysUntilExpiry} days`;

  const contentHtml = `              <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#374151">
                After your workspace was renamed, links to the old URL kept working for 90 days. That window closes in <strong>${dayLabel}</strong> — once it does, anyone visiting the old URL will land on a "workspace not found" page.
              </p>

              <table cellpadding="0" cellspacing="0" role="presentation" style="margin:0 0 16px;width:100%">
                <tr>
                  <td style="background:#fef3c7;border:1px solid #fde68a;border-radius:6px;padding:12px 16px">
                    <div style="font-size:12px;color:#92400e;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;margin-bottom:4px">Old URL — stops working ${escapeHtml(expiryFormatted)}</div>
                    <div style="font-size:14px;color:#92400e;word-break:break-all">${escapeHtml(oldUrl)}</div>
                  </td>
                </tr>
              </table>
              <table cellpadding="0" cellspacing="0" role="presentation" style="margin:0 0 28px;width:100%">
                <tr>
                  <td style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:6px;padding:12px 16px">
                    <div style="font-size:12px;color:#166534;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;margin-bottom:4px">Current URL — keep using this one</div>
                    <a href="${escapeHtml(currentUrl)}" style="font-size:14px;color:#166534;text-decoration:none;font-weight:500;word-break:break-all">${escapeHtml(currentUrl)}</a>
                  </td>
                </tr>
              </table>

              <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#374151">
                What you can do:
              </p>
              <ul style="margin:0 0 24px;padding-left:20px;font-size:14px;line-height:1.7;color:#374151">
                <li>Forward this email to anyone who still uses the old URL so they update their bookmarks.</li>
                <li>Update emails, docs, and external links that point at the old URL.</li>
                <li>If you need more time, you can rename the workspace back to the old slug from Settings → General to refresh the redirect.</li>
              </ul>

              <table cellpadding="0" cellspacing="0" role="presentation">
                <tr>
                  <td style="background:#C7E738;border-radius:8px">
                    <a href="${escapeHtml(currentUrl)}" target="_blank"
                       style="display:inline-block;padding:14px 28px;font-size:15px;font-weight:600;color:#003A30;text-decoration:none;letter-spacing:-0.1px">
                      Open ${escapeHtml(tenantName)} →
                    </a>
                  </td>
                </tr>
              </table>`;
  const fallbackHtml = buildLpEmailShell({
    headline,
    contentHtml,
    footerNote: `You're receiving this because you're an admin on ${tenantName}.`,
  });

  const tpl = await renderSystemEmail("slug_redirect_expiry", {
    headline,
    expiryIntro: `After your workspace was renamed, links to the old URL kept working for 90 days. That window closes in ${dayLabel} — once it does, anyone visiting the old URL will land on a "workspace not found" page.`,
    oldUrl,
    currentUrl,
    expiryFormatted,
    tenantName,
    ctaUrl: currentUrl,
    workspaceUrl: originOf(currentUrl),
    recipientEmail,
  }, payload.tenantId);
  const subject = tpl?.subject ?? `Heads up: an old ${tenantName} URL stops working in ${dayLabel}`;
  const html = tpl?.html ?? fallbackHtml;

  try {
    await retryFetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromAddress,
        reply_to: platformReplyTo(),
        to: [recipientEmail],
        subject,
        html,
      }),
    });
    logger.info({ recipientEmail, tenantName, oldUrl, expiresAt: expiresAt.toISOString() }, "Slug redirect expiry warning sent");
    return true;
  } catch (err) {
    logger.error({ err, recipientEmail, oldUrl }, "Failed to send slug redirect expiry warning");
    return false;
  }
}

export interface PaymentFailedPayload {
  /** Every accepted workspace admin gets the same email. */
  recipientEmails: string[];
  /** Tenant whose brand-derived shell co-brands the email (Task #615). */
  tenantId?: number;
  tenantName: string;
  /** Link to the in-app Billing page where the card can be updated. */
  billingUrl: string;
  /** Stripe `attempt_count` for this invoice (1-based). */
  attemptCount: number;
  /** True once Stripe has exhausted its retries (no further attempt). */
  finalAttempt: boolean;
  /** Invoice amount due, in the smallest currency unit (e.g. cents). */
  amountDue: number | null;
  currency: string | null;
  /** Last 4 of the card on file, if known. */
  cardLast4?: string | null;
  fromEmail?: string;
}

/**
 * Dunning email — sent on every `invoice.payment_failed` Stripe event so a
 * tenant's workspace admins learn their renewal charge failed within minutes
 * and can fix the card before the subscription is cancelled.
 *
 * Returns true if Resend accepted the message, false otherwise (including
 * "no API key configured" / "no recipients").
 */
export async function sendPaymentFailedEmail(payload: PaymentFailedPayload): Promise<boolean> {
  const apiKey = process.env["RESEND_API_KEY"];
  if (!apiKey) {
    logger.warn("RESEND_API_KEY not set — skipping payment-failed email");
    return false;
  }
  const recipients = payload.recipientEmails.filter((e) => e && e.includes("@"));
  if (recipients.length === 0) {
    logger.warn({ tenantName: payload.tenantName }, "payment-failed email has no recipients — skipping");
    return false;
  }

  const { tenantName, billingUrl, attemptCount, finalAttempt, amountDue, currency, cardLast4 } = payload;
  // Per the slug-expiry precedent: always send from the verified platform
  // sender, never a per-tenant domain (most tenant domains aren't verified
  // with Resend, which would hard-bounce the one email that matters most).
  const fromAddress = platformFromAddress();

  const amountText =
    amountDue != null && currency
      ? (amountDue / 100).toLocaleString(undefined, {
          style: "currency",
          currency: currency.toUpperCase(),
          maximumFractionDigits: 2,
        })
      : null;
  const cardText = cardLast4 ? `the card ending in ${escapeHtml(cardLast4)}` : "your card on file";

  const headline = finalAttempt
    ? `Action needed: your ${escapeHtml(tenantName)} subscription payment failed`
    : `We couldn't process your ${escapeHtml(tenantName)} payment`;
  const intro = finalAttempt
    ? `We tried charging ${cardText}${amountText ? ` for ${amountText}` : ""} and the payment didn't go through. This was the final automatic attempt, so your paid plan has now been paused. Update your payment method to restore access.`
    : `We tried charging ${cardText}${amountText ? ` for ${amountText}` : ""} and it was declined. We'll retry automatically, but you can avoid any interruption by updating your payment method now.`;

  const contentHtml = `              <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#374151">
                ${intro}
              </p>

              <table cellpadding="0" cellspacing="0" role="presentation" style="margin:0 0 28px;width:100%">
                <tr>
                  <td style="background:#fef2f2;border:1px solid #fecaca;border-radius:6px;padding:12px 16px">
                    <div style="font-size:12px;color:#991b1b;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;margin-bottom:4px">Payment failed${attemptCount > 1 ? ` · attempt ${attemptCount}` : ""}</div>
                    <div style="font-size:14px;color:#991b1b">${amountText ? `${amountText} could not be charged to ${cardText}.` : `${cardText.charAt(0).toUpperCase()}${cardText.slice(1)} was declined.`}</div>
                  </td>
                </tr>
              </table>

              <table cellpadding="0" cellspacing="0" role="presentation">
                <tr>
                  <td style="background:#C7E738;border-radius:8px">
                    <a href="${escapeHtml(billingUrl)}" target="_blank"
                       style="display:inline-block;padding:14px 28px;font-size:15px;font-weight:600;color:#003A30;text-decoration:none;letter-spacing:-0.1px">
                      Update payment method →
                    </a>
                  </td>
                </tr>
              </table>

              <p style="margin:24px 0 0;font-size:13px;color:#9ca3af;line-height:1.6">
                Once your payment goes through, your plan stays active with no further action needed.
              </p>`;
  const fallbackHtml = buildLpEmailShell({
    headline,
    contentHtml,
    footerNote: `You're receiving this because you're an admin on ${tenantName}.`,
  });

  const fallbackSubject = finalAttempt
    ? `Your ${tenantName} subscription was paused — payment failed`
    : `Payment failed for ${tenantName} — update your card`;

  const alertLabel = `Payment failed${attemptCount > 1 ? ` · attempt ${attemptCount}` : ""}`;
  const alertText = amountText
    ? `${amountText} could not be charged to ${cardText}.`
    : `${cardText.charAt(0).toUpperCase()}${cardText.slice(1)} was declined.`;
  const tpl = await renderSystemEmail("payment_failed", {
    headline,
    dunningIntro: intro,
    alertLabel,
    alertText,
    tenantName,
    ctaUrl: billingUrl,
    workspaceUrl: originOf(billingUrl),
  }, payload.tenantId);
  const subject = tpl?.subject ?? fallbackSubject;
  const html = tpl?.html ?? fallbackHtml;

  try {
    await retryFetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: payload.fromEmail ?? fromAddress,
        reply_to: platformReplyTo(),
        to: recipients,
        subject,
        html,
      }),
    });
    logger.info({ tenantName, recipients, attemptCount, finalAttempt }, "Payment-failed email sent");
    return true;
  } catch (err) {
    logger.error({ err, tenantName, recipients }, "Failed to send payment-failed email");
    return false;
  }
}

export interface LeadPayload {
  leadId: number;
  pageId: number;
  pageSlug: string;
  pageTitle: string;
  variantName?: string;
  fields: Record<string, unknown>;
  submittedAt: string;
  utm?: {
    source?: string | null;
    medium?: string | null;
    campaign?: string | null;
    term?: string | null;
    content?: string | null;
    adId?: string | null;
  };
  /** GA4 client ID from the visitor's `_ga` cookie. */
  gaClientId?: string | null;
  clickIds?: {
    gclid?: string | null;
    fbclid?: string | null;
    gbraid?: string | null;
    wbraid?: string | null;
    msclkid?: string | null;
  };
}

export interface EmailRecipient {
  email: string;
}

export interface MarketoConfig {
  munchkinId: string;
  clientId: string;
  clientSecret: string;
  // Present when the credentials come from marketo_connections (the unified
  // store — always populated there). Absent in legacy contexts, where both
  // fall back to the munchkin-derived https://{munchkinId}.mktorest.com/*.
  restEndpoint?: string;
  identityEndpoint?: string;
  fieldMappings?: Record<string, string>;
}

function marketoRestBase(config: MarketoConfig): string {
  return (config.restEndpoint ?? `https://${config.munchkinId}.mktorest.com/rest`).replace(/\/$/, "");
}

function marketoIdentityBase(config: MarketoConfig): string {
  return (config.identityEndpoint ?? `https://${config.munchkinId}.mktorest.com/identity`).replace(/\/$/, "");
}

export interface SalesforceConfig {
  clientId: string;
  clientSecret: string;
  instanceUrl: string;
  username?: string;
  password?: string;
  fieldMappings?: Record<string, string>;
}

async function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function retryFetch(url: string, options: RequestInit, maxAttempts = 3): Promise<Response> {
  let lastError: unknown;
  const delayMs = [0, 1000, 4000, 16000]; // delays: immediate, 1s, 4s, 16s for attempts 0-3
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (attempt > 0) {
      const delay = delayMs[Math.min(attempt, delayMs.length - 1)];
      await sleep(delay);
    }
    try {
      const response = await fetch(url, options);
      if (response.ok) return response;
      lastError = new Error(`HTTP ${response.status}: ${response.statusText}`);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

export async function sendEmailNotification(
  recipients: string[],
  lead: LeadPayload,
  tenantId: number,
): Promise<void> {
  const apiKey = process.env["RESEND_API_KEY"];
  if (!apiKey) {
    logger.warn("RESEND_API_KEY not set — skipping email notification");
    return;
  }
  if (recipients.length === 0) return;

  let subject = `New lead: ${lead.pageTitle}`;
  let html: string | null = null;

  // Tenant-scope render (Task #588): author-editable template + brand-derived
  // shell. Falls through to the legacy hardcoded HTML below on any failure so a
  // lead notification can never be dropped because of a template/shell error.
  if (tenantId != null) {
    try {
      const rendered = await renderTenantEmail({
        tenantId,
        key: "lead_notification",
        vars: {
          pageTitle: lead.pageTitle,
          submittedAt: new Date(lead.submittedAt).toLocaleString(),
        },
        rawSlots: {
          fieldsTable: buildLeadFieldsTable(lead.fields),
          variantNote: buildLeadVariantNote(lead.variantName),
        },
      });
      if (rendered) {
        subject = rendered.subject;
        html = rendered.html;
        logger.info(
          { leadId: lead.leadId, shellSource: rendered.shellSource },
          "lead notification rendered via tenant shell",
        );
      }
    } catch (err) {
      logger.error(
        { err, leadId: lead.leadId },
        "tenant lead notification render failed — using legacy fallback",
      );
    }
  }

  if (html == null) {
    // Brand-neutral last-resort layout (Task #624): when the tenant template
    // can't render, fall back to a vendor-agnostic email — NO LP Studio or
    // Dandy colors/wording — so a co-branded tenant never receives an email
    // stamped with the platform's (or another customer's) brand.
    const fieldRows = Object.entries(lead.fields)
      .filter(([k]) => !k.startsWith("_"))
      .map(([k, v]) => `<tr><td style="padding:6px 12px;border-bottom:1px solid #f0ede4;font-weight:600;white-space:nowrap;color:#374151">${escapeHtml(k)}</td><td style="padding:6px 12px;border-bottom:1px solid #f0ede4;color:#4b5563">${escapeHtml(String(v ?? ""))}</td></tr>`)
      .join("");

    html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /></head>
<body style="font-family:system-ui,-apple-system,sans-serif;background:#f5f1e8;margin:0;padding:24px;color:#1f2937">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden">
  <div style="padding:24px 32px;border-bottom:1px solid #e5e7eb">
    <h1 style="margin:0;color:#1f2937;font-size:20px;font-weight:700">New lead</h1>
    <p style="margin:4px 0 0;color:#6b7280;font-size:14px">${escapeHtml(lead.pageTitle)} · ${new Date(lead.submittedAt).toLocaleString()}</p>
  </div>
  <div style="padding:24px 32px">
    <table style="width:100%;border-collapse:collapse;font-size:14px">
      <tbody>${fieldRows}</tbody>
    </table>
    ${lead.variantName ? `<p style="margin-top:16px;font-size:12px;color:#9ca3af">Variant: ${escapeHtml(lead.variantName)}</p>` : ""}
  </div>
</div>
</body>
</html>`;
  }

  // Send from the TENANT's resolved sender (verified custom domain → branded
  // subdomain → shared mail.lpstudio.ai), never the platform envelope: the
  // RESEND_FROM_EMAIL env behind platformFromAddress() pointed at Dandy's
  // domain in prod, which stamped every other tenant's lead alerts with it.
  const sender = await resolveTenantSenderSafe(tenantId, "notifications");
  try {
    await retryFetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: sender.from,
        ...(sender.replyTo ? { reply_to: sender.replyTo } : {}),
        to: recipients,
        subject,
        html,
      }),
    });
    logger.info({ leadId: lead.leadId, recipients }, "Email notification sent");
  } catch (err) {
    logger.error({ err, leadId: lead.leadId }, "Failed to send email notification");
  }
}

export async function deliverWebhook(webhookUrl: string, lead: LeadPayload): Promise<void> {
  try {
    await retryFetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(lead),
    });
    logger.info({ leadId: lead.leadId, webhookUrl }, "Webhook delivered");
  } catch (err) {
    logger.error({ err, leadId: lead.leadId, webhookUrl }, "Webhook delivery failed after retries");
  }
}

const marketoTokenCache = new Map<string, { token: string; expiresAt: number }>();

async function getMarketoToken(config: MarketoConfig): Promise<string> {
  const identityBase = marketoIdentityBase(config);
  const cacheKey = `${identityBase}:${config.clientId}`;
  const cached = marketoTokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;

  const url = `${identityBase}/oauth/token?grant_type=client_credentials&client_id=${encodeURIComponent(config.clientId)}&client_secret=${encodeURIComponent(config.clientSecret)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Marketo auth failed: ${res.status}`);
  const data = await res.json() as { access_token: string; expires_in: number };
  const token = data.access_token;
  marketoTokenCache.set(cacheKey, { token, expiresAt: Date.now() + data.expires_in * 1000 });
  return token;
}

export async function syncToMarketo(
  config: MarketoConfig,
  lead: LeadPayload,
  opts?: {
    /**
     * The visitor's raw `_mkto_trk` cookie value, captured client-side at
     * submit. When present (and shaped like a real Munchkin cookie), the
     * upserted lead is associated with it via Marketo's Associate Lead API so
     * the visitor's web activity lands on THIS lead. Carried outside
     * `lead.fields` deliberately — an unknown field name makes createOrUpdate
     * skip the whole record.
     */
    mktoTrk?: string | null;
    /** Marketo static list to add the lead to after the upsert (the form's listId). */
    listId?: string | null;
  },
): Promise<void> {
  try {
    const token = await getMarketoToken(config);
    const mappings = config.fieldMappings ?? {};
    const marketoFields: Record<string, unknown> = {};
    for (const [formField, value] of Object.entries(lead.fields)) {
      const marketoField = mappings[formField] ?? formField;
      marketoFields[marketoField] = value;
    }
    // Auto-inject UTM attribution from the URL when the form did not already
    // capture it. Marketo's createOrUpdate is all-or-nothing: a single
    // unrecognized field name causes the ENTIRE lead to be skipped (status
    // "skipped", no record created). So we must (a) match form submissions
    // case- and separator-insensitively (so "UTM Source" already covers
    // utm_source), and (b) refuse to inject a raw lowercase key like
    // "utm_source" when no mapping exists, since it is unlikely to be a valid
    // Marketo REST field name and would poison the whole sync.
    if (lead.utm || lead.clickIds || lead.gaClientId) {
      const canon = (s: string) => s.toLowerCase().replace(/[\s_\-]+/g, "");
      const submittedCanonKeys = new Set(Object.keys(lead.fields).map(canon));
      const mappedTargets = new Set(Object.keys(marketoFields));
      // `fieldMappings` is keyed by the form's LABEL ("UTM Source"), while the
      // keys below are URL-param style ("utm_source"). Index the mapping by the
      // same canonical form so either spelling resolves to the tenant's REST
      // field name. Without this, a label-keyed mapping (what the Forms UI
      // writes — see BlockForm's `fieldMappings` docs) never matched here and
      // every UTM was silently dropped on forms with no hidden UTM fields.
      const canonMappings = new Map<string, string>();
      for (const [label, target] of Object.entries(mappings)) {
        if (target) canonMappings.set(canon(label), target);
      }
      // [canonical aliases, value]. The first alias is the URL-param spelling;
      // the rest are label spellings a tenant may have mapped instead, since
      // "Microsoft Click ID" does not collapse to "msclkid" on its own.
      const attributionPairs: Array<[string[], string | null | undefined]> = [
        [["utm_source"],                    lead.utm?.source],
        [["utm_medium"],                    lead.utm?.medium],
        [["utm_campaign"],                  lead.utm?.campaign],
        [["utm_term"],                      lead.utm?.term],
        [["utm_content"],                   lead.utm?.content],
        [["utm_ad_id"],                     lead.utm?.adId],
        [["ga_client_id"],                  lead.gaClientId],
        [["gclid", "google click id"],      lead.clickIds?.gclid],
        [["fbclid", "facebook click id"],   lead.clickIds?.fbclid],
        [["gbraid"],                        lead.clickIds?.gbraid],
        [["wbraid"],                        lead.clickIds?.wbraid],
        [["msclkid", "microsoft click id"], lead.clickIds?.msclkid],
      ];
      for (const [aliases, value] of attributionPairs) {
        if (!value) continue;
        // Skip if the form already submitted any field whose label collapses
        // to one of these aliases (e.g. "UTM Source" → "utmsource").
        if (aliases.some(a => submittedCanonKeys.has(canon(a)))) continue;
        // Otherwise honor an explicit mapping for any of the aliases, if any.
        const key = aliases[0];
        const explicit = mappings[key]
          ?? aliases.map(a => canonMappings.get(canon(a))).find(Boolean);
        if (explicit && !mappedTargets.has(explicit)) {
          marketoFields[explicit] = value;
        }
        // Intentionally do NOT inject the raw lowercase URL-param key as a
        // Marketo field name — it usually is not a valid REST field name and
        // would cause Marketo to skip the whole record.
      }
    }

    const sentFields = Object.keys(marketoFields);
    const res = await retryFetch(`${marketoRestBase(config)}/v1/leads.json`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        action: "createOrUpdate",
        lookupField: "email",
        input: [marketoFields],
      }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Marketo leads API failed: ${res.status} ${text.slice(0, 500)}`);
    }
    // Marketo returns 200 OK even when the request itself failed at the API
    // level (errors[]) or when individual records were rejected (result[].reasons[]).
    // We must inspect the body to know whether the lead actually synced.
    const body = await res.json().catch(() => null) as {
      success?: boolean;
      requestId?: string;
      errors?: Array<{ code: string; message: string }>;
      result?: Array<{ id?: number; status?: string; reasons?: Array<{ code: string; message: string }> }>;
    } | null;
    if (!body || body.success === false) {
      logger.error({ leadId: lead.leadId, sentFields, body }, "Marketo API returned failure");
      return;
    }
    const record = body.result?.[0];
    const reasons = record?.reasons ?? [];
    if (reasons.length > 0) {
      logger.warn({ leadId: lead.leadId, marketoLeadId: record?.id, status: record?.status, sentFields, reasons }, "Marketo accepted lead but rejected some fields");
    } else {
      logger.info({ leadId: lead.leadId, marketoLeadId: record?.id, status: record?.status, sentFieldCount: sentFields.length }, "Lead synced to Marketo");
    }

    // The form's static list: add this person once Marketo has their record
    // (a "skipped" upsert still returns the matched lead's id). Best-effort;
    // a list failure never fails the sync. Digits only, so the id is safe in
    // the URL.
    const listId = String(opts?.listId ?? "").trim();
    if (record?.id && /^\d{1,12}$/.test(listId)) {
      try {
        const listRes = await retryFetch(
          `${marketoRestBase(config)}/v1/lists/${listId}/leads.json?id=${record.id}`,
          { method: "POST", headers: { "Authorization": `Bearer ${token}` } },
        );
        const listBody = await listRes.json().catch(() => null) as { success?: boolean; errors?: unknown; result?: Array<{ status?: string }> } | null;
        const status = listBody?.result?.[0]?.status;
        if (!listRes.ok || !listBody?.success || (status !== "added" && status !== "memberof")) {
          logger.warn({ leadId: lead.leadId, marketoLeadId: record.id, listId, status: listRes.status, listBody }, "Marketo list add failed");
        } else {
          logger.info({ leadId: lead.leadId, marketoLeadId: record.id, listId, listStatus: status }, "Lead added to Marketo list");
        }
      } catch (err) {
        logger.warn({ err, leadId: lead.leadId, listId }, "Marketo list add threw");
      }
    }

    // Munchkin cookie → lead association. Without this, the REST upsert
    // creates/updates the lead but the visitor's web activity stays anonymous
    // — or stuck on a stale ghost-submit-era lead their cookie was bound to —
    // because the Forms2 ghost submit that used to carry the cookie is
    // disabled (GHOST_SUBMIT_ENABLED=false). The shape check keeps arbitrary
    // client input out of the URL; a "skipped" status still returns the
    // matched lead's id, so existing leads associate too. Best-effort: an
    // association failure never fails the sync.
    const trk = (opts?.mktoTrk ?? "").trim();
    const marketoLeadId = record?.id;
    if (marketoLeadId && trk.length <= 500 && /^id:[A-Za-z0-9-]+&token:[\w.-]+$/.test(trk)) {
      try {
        const assocRes = await retryFetch(
          `${marketoRestBase(config)}/v1/leads/${marketoLeadId}/associate.json?cookie=${encodeURIComponent(trk)}`,
          {
            method: "POST",
            headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" },
          },
        );
        const assocBody = await assocRes.json().catch(() => null) as { success?: boolean; errors?: unknown } | null;
        if (!assocRes.ok || !assocBody?.success) {
          logger.warn({ leadId: lead.leadId, marketoLeadId, status: assocRes.status, assocBody }, "Marketo cookie association failed");
        } else {
          logger.info({ leadId: lead.leadId, marketoLeadId }, "Marketo cookie associated with lead");
        }
      } catch (err) {
        logger.warn({ err, leadId: lead.leadId, marketoLeadId }, "Marketo cookie association threw");
      }
    }
  } catch (err) {
    logger.error({ err, leadId: lead.leadId }, "Failed to sync lead to Marketo");
  }
}

export interface MarketoLinkLead {
  email: string;
  firstName: string;
  lastName: string;
  company: string;
  link: string;
  /** More lead fields to set, by REST API name. Blank values are left out. */
  extra?: Record<string, string>;
  /** The person's Salesforce contact (003…) or lead (00Q…) id, 15 or 18 characters, when known. */
  sfdcId?: string;
}

export interface MarketoStaticListResult {
  created: number;
  failed: number;
  addedToList: number;
  reasons: string[];
  /** Emails (lowercased) now on the static list. */
  listed: string[];
  /** Emails (lowercased) Marketo turned down, with why. */
  rejected: Record<string, string>;
  /** Emails (lowercased) Marketo had no record for and created. */
  newPeople: string[];
}

/**
 * Fetch the set of valid Lead REST field API names from a Marketo instance.
 * Used to validate the personalized-link field BEFORE sending any records, so
 * an unmapped/typo'd field name can never poison the whole createOrUpdate batch
 * (Marketo rejects the entire request when a field name is unknown).
 */
async function getMarketoLeadFieldNames(config: MarketoConfig, token: string): Promise<Set<string>> {
  const res = await retryFetch(
    `${marketoRestBase(config)}/v1/leads/describe.json`,
    { headers: { "Authorization": `Bearer ${token}` } },
  );
  const body = await res.json().catch(() => null) as {
    result?: Array<{ rest?: { name?: string } }>;
  } | null;
  const names = new Set<string>();
  for (const f of body?.result ?? []) {
    if (f.rest?.name) names.add(f.rest.name);
  }
  return names;
}

/**
 * Push a set of contacts (with their personalized microsite links) to Marketo:
 * createOrUpdate each lead by email — storing the link on a mapped field — then
 * add the successfully-synced records to an existing static list.
 *
 * Fail-closed: the link field is validated against the instance's field schema
 * up front; an invalid field name throws WITHOUT sending any records, so a
 * single bad mapping never poisons the whole sync. Per-record rejections are
 * counted as failed and excluded from the list-add step. Reuses the existing
 * Marketo auth/token cache and retry helpers.
 */
export async function syncLinksToMarketoStaticList(
  config: MarketoConfig,
  args: { rows: MarketoLinkLead[]; listId: string; linkFieldName: string; /** Add to the list without writing a link (tracking lists). */ allowNoLink?: boolean; /** Use each person's existing Marketo record (found by Salesforce id, else email) and create only those with none. */ preferExisting?: boolean },
): Promise<MarketoStaticListResult> {
  // Test mode (mirrors ASANA_FAKE_MODE): when MARKETO_FAKE_MODE === "1" the real
  // Marketo REST calls (token, field describe, createOrUpdate, list-add) are
  // bypassed and a synthetic success is returned. Lets the Playwright suite drive
  // the connected-destination export path end-to-end without a live Marketo
  // instance — none of those hosts resolve in the sandboxed E2E environment.
  if (process.env.MARKETO_FAKE_MODE === "1") {
    const created = args.rows.length;
    logger.info(
      { created, listId: args.listId, linkField: args.linkFieldName },
      "MARKETO_FAKE_MODE: skipping real Marketo sync, returning synthetic success",
    );
    return { created, failed: 0, addedToList: created, reasons: [], listed: args.rows.map((r) => r.email.toLowerCase()), rejected: {}, newPeople: [] };
  }

  const token = await getMarketoToken(config);
  const linkField = args.linkFieldName.trim();
  if (!linkField && !args.allowNoLink) throw new Error("A Marketo field for the personalized link is required.");

  // Validate the link field exists before sending anything (fail-closed).
  // If the describe call returns NO fields we cannot validate the mapping, so
  // refuse rather than blindly pushing — an empty schema means the credentials
  // lack read access or the API call silently failed, and proceeding would risk
  // writing every record to a non-existent field.
  const validFields = await getMarketoLeadFieldNames(config, token);
  if (validFields.size === 0) {
    throw new Error(
      "Could not read Marketo's lead field schema to validate the personalized-link field. " +
      "Check the Marketo API credentials and their lead-schema read permission, then try again.",
    );
  }
  if (linkField && !validFields.has(linkField)) {
    const sample = [...validFields].slice(0, 8).join(", ");
    throw new Error(
      `Marketo has no lead field named "${linkField}". Check the field's REST API name and try again.` +
      (sample ? ` Example available fields: ${sample}.` : ""),
    );
  }

  // The same for any extra fields: one unknown name would sink the whole batch.
  const extraNames = new Set(args.rows.flatMap((r) => Object.entries(r.extra ?? {}).filter(([, v]) => v).map(([k]) => k)));
  for (const name of extraNames) {
    if (!validFields.has(name)) throw new Error(`Marketo has no lead field named "${name}". Check the field's REST API name and try again.`);
  }

  const reasons: string[] = [];
  let created = 0;
  let failed = 0;
  const syncedLeadIds: number[] = [];
  const emailOfLead = new Map<number, string>();
  const listed: string[] = [];
  const rejected: Record<string, string> = {};
  /** Rows Marketo refused because several of its records share the email; settled below. */
  const duplicated: MarketoLinkLead[] = [];
  /** Emails (lowercased) Marketo had no record for, so it made one. */
  const newPeople: string[] = [];
  const matchFirst = args.preferExisting ? args.rows : [];
  /** With preferExisting: rows with no existing record, which go on to be created. */
  const unmatched: MarketoLinkLead[] = [];

  /** Marketo records matching these values of one field (email, sfdcContactId, sfdcLeadId), across pages. */
  const wanted = ["id", "email", "updatedAt", ...["sfdcContactId", "sfdcLeadId"].filter((f) => validFields.has(f))];
  const findBy = async (filterType: string, values: string[]): Promise<MarketoDuplicate[]> => {
    const found: MarketoDuplicate[] = [];
    const qs = new URLSearchParams({ filterType, filterValues: values.join(","), fields: wanted.join(","), batchSize: "300" });
    let next = "";
    for (let page = 0; page < 20; page++) {
      const res = await retryFetch(`${marketoRestBase(config)}/v1/leads.json?${qs}${next ? `&nextPageToken=${encodeURIComponent(next)}` : ""}`, { headers: { "Authorization": `Bearer ${token}` } });
      const body = await res.json().catch(() => null) as { success?: boolean; errors?: Array<{ message: string }>; result?: MarketoDuplicate[]; nextPageToken?: string } | null;
      if (!body || body.success === false) throw new Error(`Marketo lead lookup failed: ${body?.errors?.map((e) => e.message).join("; ") || "unknown error"}`);
      found.push(...(body.result ?? []));
      if (!body.nextPageToken) break;
      next = body.nextPageToken;
    }
    return found;
  };
  /**
   * Write the link and extra fields to records chosen by id, and queue them
   * for the list. Their name and company stay as Marketo has them.
   */
  const useRecords = async (chosen: Array<{ row: MarketoLinkLead; id: number }>): Promise<void> => {
    if (!chosen.length) return;
    const input = chosen.map(({ row, id }) => ({ id, ...Object.fromEntries(Object.entries(row.extra ?? {}).filter(([, v]) => v)), ...(linkField && row.link ? { [linkField]: row.link } : {}) }));
    const refused = new Set<number>();
    if (input.some((x) => Object.keys(x).length > 1)) {
      const res = await retryFetch(`${marketoRestBase(config)}/v1/leads.json`, {
        method: "POST", headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "updateOnly", lookupField: "id", input }),
      });
      const body = await res.json().catch(() => null) as { success?: boolean; errors?: Array<{ message: string }>; result?: Array<{ id?: number; reasons?: Array<{ message: string }> }> } | null;
      if (!body || body.success === false) throw new Error(`Marketo leads API failed: ${body?.errors?.map((e) => e.message).join("; ") || "Marketo rejected the request"}`);
      (body.result ?? []).forEach((rec, j) => {
        if (!rec.reasons?.length || !chosen[j]) return;
        refused.add(chosen[j].id); failed++;
        const why = rec.reasons.map((x) => x.message).join("; ");
        reasons.push(why); rejected[chosen[j].row.email.toLowerCase()] = why;
      });
    }
    for (const { row, id } of chosen) {
      if (refused.has(id)) continue;
      created++; syncedLeadIds.push(id); emailOfLead.set(id, row.email.toLowerCase());
    }
  };
  const CHUNK = 50;
  const giveUp = (slice: MarketoLinkLead[], why: string): void => {
    failed += slice.length; reasons.push(why);
    for (const r of slice) rejected[r.email.toLowerCase()] = why;
  };

  // Existing records first: find each person's record by Salesforce id when we
  // have one, else by email, and use it as it is. Asking Marketo to "create or
  // update by email" instead can make a second, unlinked person for someone it
  // already has as a Salesforce contact. Only people with no record at all go
  // on to be created.
  for (let i = 0; i < matchFirst.length; i += CHUNK) {
    const slice = matchFirst.slice(i, i + CHUNK);
    try {
      const chosen: Array<{ row: MarketoLinkLead; id: number }> = [];
      let rest = slice;
      for (const [field, prefix] of [["sfdcContactId", "003"], ["sfdcLeadId", "00Q"]] as const) {
        const withId = rest.filter((r) => sfdcId18(r.sfdcId).startsWith(prefix));
        if (!withId.length || !validFields.has(field)) continue;
        const found = await findBy(field, withId.map((r) => sfdcId18(r.sfdcId)));
        for (const row of withId) {
          const pick = pickMarketoDuplicate(found.filter((f) => sfdcId18(String(f[field] ?? "")) === sfdcId18(row.sfdcId)));
          if (pick) chosen.push({ row, id: pick.id });
        }
        const done = new Set(chosen.map((c) => c.row));
        rest = rest.filter((r) => !done.has(r));
      }
      if (rest.length) {
        const found = await findBy("email", rest.map((r) => r.email));
        for (const row of rest) {
          const pick = pickMarketoDuplicate(found.filter((f) => String(f.email ?? "").toLowerCase() === row.email.toLowerCase()));
          if (pick) chosen.push({ row, id: pick.id });
          else unmatched.push(row);
        }
      }
      await useRecords(chosen);
    } catch (err) {
      giveUp(slice, err instanceof Error ? err.message : String(err));
    }
  }

  // createOrUpdate in batches (Marketo caps at 300 records per request).
  const BATCH = 300;
  const upsert = async (toUpsert: MarketoLinkLead[]): Promise<void> => {
  for (let i = 0; i < toUpsert.length; i += BATCH) {
    const slice = toUpsert.slice(i, i + BATCH);
    const input = slice.map(r => ({
      email: r.email,
      firstName: r.firstName,
      lastName: r.lastName,
      company: r.company,
      ...Object.fromEntries(Object.entries(r.extra ?? {}).filter(([, v]) => v)),
      ...(linkField ? { [linkField]: r.link } : {}),
    }));
    try {
      const res = await retryFetch(`${marketoRestBase(config)}/v1/leads.json`, {
        method: "POST",
        headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "createOrUpdate", lookupField: "email", input }),
      });
      const body = await res.json().catch(() => null) as {
        success?: boolean;
        errors?: Array<{ code: string; message: string }>;
        result?: Array<{ id?: number; status?: string; reasons?: Array<{ code: string; message: string }> }>;
      } | null;
      if (!body || body.success === false) {
        const msg = body?.errors?.map(e => e.message).join("; ") || "Marketo rejected the request";
        throw new Error(`Marketo leads API failed: ${msg}`);
      }
      const results = body.result ?? [];
      for (let j = 0; j < results.length; j++) {
        const rec = results[j];
        if (rec.id && (!rec.reasons || rec.reasons.length === 0)) {
          created++;
          if (rec.status === "created" && slice[j]) newPeople.push(slice[j].email.toLowerCase());
          syncedLeadIds.push(rec.id);
          if (slice[j]) emailOfLead.set(rec.id, slice[j].email.toLowerCase());
        } else if (slice[j] && isDuplicateRefusal(rec.reasons)) {
          duplicated.push(slice[j]);
        } else {
          failed++;
          for (const reason of rec.reasons ?? []) reasons.push(reason.message);
          if (slice[j]) rejected[slice[j].email.toLowerCase()] = rec.reasons?.map((x) => x.message).join("; ") || "Marketo turned this person down";
        }
      }
    } catch (err) {
      // A whole createOrUpdate batch failed (network/HTTP/rejection). Record
      // the reason and count the slice as failed, then keep going so one bad
      // batch never aborts the entire sync — the successfully-synced records
      // from other batches still get added to the static list below.
      failed += slice.length;
      reasons.push(err instanceof Error ? err.message : String(err));
      for (const r of slice) rejected[r.email.toLowerCase()] = err instanceof Error ? err.message : String(err);
    }
  }
  };
  await upsert(args.preferExisting ? unmatched : args.rows);

  // People Marketo holds more than once: createOrUpdate by email won't choose
  // between the records, so look them up, choose one (see pickMarketoDuplicate),
  // write the link to that record by id and add it to the list with the rest.
  for (let i = 0; i < duplicated.length; i += CHUNK) {
    const slice = duplicated.slice(i, i + CHUNK);
    try {
      const found = await findBy("email", slice.map((r) => r.email));
      const chosen: Array<{ row: MarketoLinkLead; id: number }> = [];
      for (const row of slice) {
        const pick = pickMarketoDuplicate(found.filter((f) => String(f.email ?? "").toLowerCase() === row.email.toLowerCase()));
        if (pick) chosen.push({ row, id: pick.id });
        else { failed++; rejected[row.email.toLowerCase()] = "Marketo has this email more than once and none of the records could be read"; reasons.push(rejected[row.email.toLowerCase()]); }
      }
      await useRecords(chosen);
    } catch (err) {
      giveUp(slice, err instanceof Error ? err.message : String(err));
    }
  }

  // Add the synced records to the static list (chunk ids into the query string).
  let addedToList = 0;
  const ID_CHUNK = 100;
  for (let i = 0; i < syncedLeadIds.length; i += ID_CHUNK) {
    const ids = syncedLeadIds.slice(i, i + ID_CHUNK);
    const qs = ids.map(id => `id=${id}`).join("&");
    try {
      const res = await retryFetch(
        `${marketoRestBase(config)}/v1/lists/${encodeURIComponent(args.listId)}/leads.json?${qs}`,
        { method: "POST", headers: { "Authorization": `Bearer ${token}` } },
      );
      const body = await res.json().catch(() => null) as {
        success?: boolean;
        errors?: Array<{ code: string; message: string }>;
        result?: Array<{ id?: number; status?: string }>;
      } | null;
      if (!body || body.success === false) {
        const msg = body?.errors?.map(e => e.message).join("; ") || "unknown error";
        throw new Error(`Marketo could not add leads to list ${args.listId}: ${msg}`);
      }
      for (const rec of body.result ?? []) {
        if (rec.status !== "added" && rec.status !== "memberof") continue;
        addedToList++;
        const email = rec.id ? emailOfLead.get(rec.id) : undefined;
        if (email) listed.push(email);
      }
    } catch (err) {
      // The leads were already created/updated above — a failure to add this
      // chunk to the static list is a partial failure, not a total one. Record
      // it and continue so the remaining chunks still get added.
      reasons.push(err instanceof Error ? err.message : String(err));
    }
  }

  // De-duplicate reasons for a compact summary.
  const uniqueReasons = [...new Set(reasons)].slice(0, 5);
  logger.info({ created, failed, addedToList, listId: args.listId }, "Personalized links synced to Marketo static list");
  return { created, failed, addedToList, reasons: uniqueReasons, listed, rejected, newPeople };
}

// NOTE: The legacy per-tenant client_credentials Salesforce sync (getSalesforceToken
// + syncToSalesforce) was removed. Marketing form leads now sync exclusively via
// the tenant's OAuth connection to the shared platform Connected App — see the
// SFDC write-back block in routes/lp/leads.ts. The `SalesforceConfig` type is
// retained only for the per-form field-mapping shape stored on forms.

function escapeHtml(str: string): string {
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// ─── Custom domain status notifications (task #415) ──────────────────────────

export interface CustomDomainActivePayload {
  recipientEmail: string;
  tenantName: string;
  hostname: string;          // e.g. pages.acme.com
  publishedUrl: string;      // https://pages.acme.com
}

export interface CustomDomainStuckPayload {
  recipientEmail: string;
  tenantName: string;
  hostname: string;          // e.g. pages.acme.com
  cnameTarget: string;       // e.g. lpstudio.ai
  settingsUrl: string;       // link back to Settings → Domains
  hoursPending: number;      // for the email body
}

/**
 * Returns true if Resend accepted the email. Callers use this to decide
 * whether to stamp `notified_active_at` — failures stay un-stamped so
 * the next poll retries.
 */
export async function sendCustomDomainActiveEmail(payload: CustomDomainActivePayload): Promise<boolean> {
  const apiKey = process.env["RESEND_API_KEY"];
  if (!apiKey) {
    logger.warn("RESEND_API_KEY not set — skipping custom domain active email");
    return false;
  }
  const { recipientEmail, tenantName, hostname, publishedUrl } = payload;
  const fromAddress = platformFromAddress();
  const headline = `${escapeHtml(hostname)} is live`;

  const contentHtml = `              <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#374151">
                Your custom domain <strong>${escapeHtml(hostname)}</strong> is now serving traffic for <strong>${escapeHtml(tenantName)}</strong>. SSL is active and pages published on the new host load over HTTPS.
              </p>
              <table cellpadding="0" cellspacing="0" role="presentation">
                <tr>
                  <td style="background:#C7E738;border-radius:8px">
                    <a href="${escapeHtml(publishedUrl)}" target="_blank"
                       style="display:inline-block;padding:14px 28px;font-size:15px;font-weight:600;color:#003A30;text-decoration:none;letter-spacing:-0.1px">
                      Open ${escapeHtml(hostname)} →
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:24px 0 0;font-size:13px;color:#9ca3af;line-height:1.6">
                You can detach the domain anytime from Settings → Domains.
              </p>`;
  const html = buildLpEmailShell({
    headline,
    contentHtml,
    footerNote: `You're receiving this because you're an admin on ${tenantName}.`,
  });

  try {
    await retryFetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromAddress,
        reply_to: platformReplyTo(),
        to: [recipientEmail],
        subject: `${hostname} is live`,
        html,
      }),
    });
    logger.info({ recipientEmail, tenantName, hostname }, "Custom domain active email sent");
    return true;
  } catch (err) {
    logger.error({ err, recipientEmail, hostname }, "Failed to send custom domain active email");
    return false;
  }
}

/**
 * Returns true if Resend accepted the email. See sendCustomDomainActiveEmail
 * for the dedupe/idempotency contract.
 */
export async function sendCustomDomainStuckEmail(payload: CustomDomainStuckPayload): Promise<boolean> {
  const apiKey = process.env["RESEND_API_KEY"];
  if (!apiKey) {
    logger.warn("RESEND_API_KEY not set — skipping custom domain stuck email");
    return false;
  }
  const { recipientEmail, tenantName, hostname, cnameTarget, settingsUrl, hoursPending } = payload;
  const fromAddress = platformFromAddress();
  const headline = `${escapeHtml(hostname)} still needs DNS setup`;
  const hoursLabel = hoursPending === 1 ? "1 hour" : `${hoursPending} hours`;

  const contentHtml = `              <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#374151">
                You attached <strong>${escapeHtml(hostname)}</strong> to <strong>${escapeHtml(tenantName)}</strong> about ${hoursLabel} ago, but Cloudflare still hasn't seen a valid DNS record for it. Until that's fixed, visitors to the URL won't reach your pages.
              </p>
              <p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#374151">
                The most common cause is a missing or incorrect CNAME at your DNS provider. Add this record:
              </p>
              <div style="border:1px solid #e5e7eb;border-radius:6px;overflow:hidden;margin:0 0 24px">
                <table cellpadding="0" cellspacing="0" role="presentation" style="width:100%;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px">
                  <tr style="background:#f9fafb;color:#6b7280">
                    <td style="padding:8px 12px;width:64px">Type</td>
                    <td style="padding:8px 12px">Name</td>
                    <td style="padding:8px 12px">Target</td>
                  </tr>
                  <tr style="border-top:1px solid #e5e7eb;color:#111827">
                    <td style="padding:8px 12px">CNAME</td>
                    <td style="padding:8px 12px;word-break:break-all">${escapeHtml(hostname)}</td>
                    <td style="padding:8px 12px;word-break:break-all">${escapeHtml(cnameTarget)}</td>
                  </tr>
                </table>
              </div>
              <table cellpadding="0" cellspacing="0" role="presentation">
                <tr>
                  <td style="background:#C7E738;border-radius:8px">
                    <a href="${escapeHtml(settingsUrl)}" target="_blank"
                       style="display:inline-block;padding:14px 28px;font-size:15px;font-weight:600;color:#003A30;text-decoration:none;letter-spacing:-0.1px">
                      Open domain settings →
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:24px 0 0;font-size:13px;color:#9ca3af;line-height:1.6">
                Once the CNAME propagates, SSL activates automatically and we'll send a follow-up to confirm.
              </p>`;
  const html = buildLpEmailShell({
    headline,
    contentHtml,
    footerNote: `You're receiving this because you're an admin on ${tenantName}.`,
  });

  try {
    await retryFetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromAddress,
        reply_to: platformReplyTo(),
        to: [recipientEmail],
        subject: `Action needed: ${hostname} still isn't pointing to LP Studio`,
        html,
      }),
    });
    logger.info({ recipientEmail, tenantName, hostname, hoursPending }, "Custom domain stuck email sent");
    return true;
  } catch (err) {
    logger.error({ err, recipientEmail, hostname }, "Failed to send custom domain stuck email");
    return false;
  }
}

// ─── Custom email sending-domain verified notification (task #783) ───────────

export interface EmailDomainVerifiedPayload {
  recipientEmail: string;
  tenantName: string;
  domain: string;          // e.g. mail.acme.com — the verified sending domain
  settingsUrl: string;     // link back to Settings → Email domain
}

/**
 * Heads-up email fired once when a tenant's self-registered custom EMAIL sending
 * domain transitions to `verified` in Resend (detected out-of-band by the
 * emailDomainPoller, not just via the open Settings wizard). Returns true iff
 * Resend accepted the email — the poller uses this to decide whether to keep its
 * "already notified" claim or release it for a retry next scan.
 */
export async function sendEmailDomainVerifiedEmail(payload: EmailDomainVerifiedPayload): Promise<boolean> {
  const apiKey = process.env["RESEND_API_KEY"];
  if (!apiKey) {
    logger.warn("RESEND_API_KEY not set — skipping email domain verified email");
    return false;
  }
  const { recipientEmail, tenantName, domain, settingsUrl } = payload;
  const fromAddress = platformFromAddress();
  const headline = `Your sending domain ${escapeHtml(domain)} is verified`;

  const contentHtml = `              <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#374151">
                Good news — <strong>${escapeHtml(domain)}</strong> is now verified in our email provider. From now on, email for <strong>${escapeHtml(tenantName)}</strong> sends from your own domain instead of the shared default, which improves deliverability and brand trust.
              </p>
              <p style="margin:0 0 24px;font-size:14px;line-height:1.6;color:#374151">
                No further action is needed. New sends will use the verified domain automatically.
              </p>
              <table cellpadding="0" cellspacing="0" role="presentation">
                <tr>
                  <td style="background:#C7E738;border-radius:8px">
                    <a href="${escapeHtml(settingsUrl)}" target="_blank"
                       style="display:inline-block;padding:14px 28px;font-size:15px;font-weight:600;color:#003A30;text-decoration:none;letter-spacing:-0.1px">
                      Open email settings →
                    </a>
                  </td>
                </tr>
              </table>`;
  const html = buildLpEmailShell({
    headline: `Your sending domain is verified`,
    contentHtml,
    footerNote: `You're receiving this because you're an admin on ${tenantName}.`,
  });

  try {
    await retryFetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromAddress,
        reply_to: platformReplyTo(),
        to: [recipientEmail],
        subject: `${domain} is verified — your email now sends from your own domain`,
        html,
      }),
    });
    logger.info({ recipientEmail, tenantName, domain }, "Email domain verified email sent");
    return true;
  } catch (err) {
    logger.error({ err, recipientEmail, domain }, "Failed to send email domain verified email");
    return false;
  }
}
