/**
 * Sending a page email from a rep's own Gmail, through their "Connect Google"
 * grant (lib/googleWorkspace.ts). The send permission is optional on that
 * grant: only connections whose stored scopes include GMAIL_SEND_SCOPE can
 * send. Send-only: nothing here can read a mailbox.
 *
 * The message is built here, from plain text and URLs, so a caller can never
 * hand Gmail arbitrary HTML.
 */
import { GMAIL_SEND_SCOPE, googleAccessToken } from "./googleWorkspace";

const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

export const isEmailAddress = (v: unknown): v is string => typeof v === "string" && v.length <= 254 && EMAIL_RE.test(v);

/** http(s) only, so a link or image in the email can never be javascript:, data: or a bare path. */
export function isWebUrl(v: unknown): v is string {
  if (typeof v !== "string" || v.length > 2000) return false;
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export const canSendMail = (row: { scopes: string; status: string } | null | undefined): boolean =>
  !!row && row.status === "connected" && row.scopes.split(/\s+/).includes(GMAIL_SEND_SCOPE);

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface PageEmail {
  to: string;
  subject: string;
  /** The rep's own words, plain text. */
  message: string;
  pageUrl: string;
  /** Absolute URL of the page's preview picture; "" sends the link alone. */
  imageUrl: string;
  linkLabel: string;
}

/** The same linked-preview card "Copy email preview" pastes (lp-studio/src/lib/email-preview.ts), under the rep's message. */
export function buildPageEmailHtml(e: Pick<PageEmail, "message" | "pageUrl" | "imageUrl" | "linkLabel">): string {
  const href = esc(e.pageUrl);
  const label = esc(e.linkLabel.trim() || "Visit your personalized page");
  const text = esc(e.message.trim()).replace(/\r?\n/g, "<br>");
  const card = e.imageUrl
    ? `<a href="${href}" target="_blank" style="text-decoration:none;"><img src="${esc(e.imageUrl)}" alt="${label}" width="480" style="display:block;width:480px;max-width:100%;border:1px solid #e4e7ec;border-radius:12px;" /></a>`
    : "";
  return (
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111;">` +
    (text ? `<p style="margin:0 0 14px;">${text}</p>` : "") +
    card +
    `<p style="margin:10px 0 0;"><a href="${href}" target="_blank" style="color:#2563eb;font-weight:bold;">${label} &rarr;</a></p>` +
    `</div>`
  );
}

const b64Lines = (s: string): string => Buffer.from(s, "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n");
/** RFC 2047, so a subject with an accent or emoji survives; also keeps line breaks out of the header. */
const encodeHeader = (s: string): string => `=?UTF-8?B?${Buffer.from(s.replace(/[\r\n]+/g, " ").trim(), "utf8").toString("base64")}?=`;

/** The whole message as Gmail wants it. No From header: Gmail fills in the connected account. */
export function buildPageEmailMime(e: PageEmail, boundary = `lp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`): string {
  const plain = `${e.message.trim()}${e.message.trim() ? "\n\n" : ""}${e.pageUrl}\n`;
  return [
    `To: ${e.to}`,
    `Subject: ${encodeHeader(e.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64Lines(plain),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64Lines(buildPageEmailHtml(e)),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

/** A drafted plain-text email as HTML: escaped, line breaks kept, bare http(s) links made clickable. */
export function buildTextEmailHtml(body: string): string {
  const html = esc(body.trim())
    .replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)\]]/g, (u) => `<a href="${u}" target="_blank" style="color:#2563eb;">${u}</a>`)
    .replace(/\r?\n/g, "<br>");
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111;">${html}</div>`;
}

/** A rep's drafted email (plain text in, never caller HTML). No From header: Gmail fills in the connected account. */
export function buildTextEmailMime(e: { to: string; subject: string; body: string }, boundary = `lp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`): string {
  return [
    `To: ${e.to}`,
    `Subject: ${encodeHeader(e.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64Lines(`${e.body.trim()}\n`),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64Lines(buildTextEmailHtml(e.body)),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

export type GmailSendResult = { ok: true; messageId: string } | { ok: false; reason: "reconnect" | "failed"; error: string };

/** Send one message as the connection's Google account. */
export async function sendGmail(connectionId: number, mime: string): Promise<GmailSendResult> {
  const token = await googleAccessToken(connectionId);
  if (!token) return { ok: false, reason: "reconnect", error: "Google access was removed or expired. Connect Google again in Settings." };
  const resp = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: Buffer.from(mime, "utf8").toString("base64url") }),
  });
  const json = (await resp.json().catch(() => ({}))) as { id?: unknown; error?: { message?: unknown } };
  if (resp.ok && typeof json.id === "string") return { ok: true, messageId: json.id };
  const detail = typeof json.error?.message === "string" ? json.error.message : `Google returned ${resp.status}`;
  // 401/403 = the grant no longer covers sending (permission unticked, Gmail API off, access removed).
  if (resp.status === 401 || resp.status === 403) return { ok: false, reason: "reconnect", error: `Google wouldn't send from this account (${detail}). Connect Google again in Settings and keep "Send email" ticked.` };
  return { ok: false, reason: "failed", error: `Gmail couldn't send this email (${detail}).` };
}
