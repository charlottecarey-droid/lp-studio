/**
 * The email that carries a gift link, for gift requests approved on the
 * sheet. Pure helpers: read the sheet's "Email templates" tab, fill a
 * template (or the rep's own words) for one person, and lay it out as a
 * plain, personal email (no banner, no card) for Gmail or the sending domain.
 *
 * An email with a blank still in it ("[your training]") is never sent: the
 * caller gets the reason back to show on the row.
 */

export interface EmailTemplate { name: string; subject: string; body: string }

/** Used when the sheet has no "Email templates" tab or no General template on it. */
export const BUILT_IN_GENERAL: EmailTemplate = {
  name: "General (fits anyone)",
  subject: "A small holiday thank-you from Dandy",
  body: "Hi [name],\n\nHappy holidays from all of us at Dandy! I wanted to send a small gift to say thank you for your time this year.\n\nPick whichever you'd like here: [link]. No strings attached.\n\nIs there anything I can help you or your team with before the end of the year?\n\nWishing you a wonderful holiday season,\n[rep]",
};

const key = (h: unknown): string => String(h ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

/** The "Email templates" tab: a name, a subject and the email on each row (other columns ignored). */
export function parseTemplatesTab(values: string[][]): EmailTemplate[] {
  const header = (values[0] ?? []).map(key);
  const name = header.findIndex((h) => h === "email_template" || h === "template" || h === "name");
  const subject = header.indexOf("subject");
  const body = header.findIndex((h) => h === "email" || h === "body" || h === "message");
  if (name < 0 || subject < 0 || body < 0) return [];
  const out: EmailTemplate[] = [];
  for (const r of values.slice(1)) {
    const t = { name: String(r[name] ?? "").trim(), subject: String(r[subject] ?? "").trim(), body: String(r[body] ?? "").replace(/\r\n/g, "\n").trim() };
    if (t.name && t.subject && t.body) out.push(t);
  }
  return out;
}

export interface EmailVars { firstName: string; company: string; link: string; repName: string; repPhone: string }

const TOKENS: Array<[RegExp, keyof EmailVars]> = [
  [/\[\s*(first[ _]?name|name)\s*\]|\{\{\s*first_name\s*\}\}/gi, "firstName"],
  [/\[\s*(gift[ _])?link\s*\]|\{\{\s*(gift_)?link\s*\}\}/gi, "link"],
  [/\[\s*(rep|rep[ _]name|your[ _]name)\s*\]|\{\{\s*rep_name\s*\}\}/gi, "repName"],
  [/\[\s*company\s*\]|\{\{\s*company\s*\}\}/gi, "company"],
  [/\[\s*(number|phone|rep[ _]phone)\s*\]|\{\{\s*rep_phone\s*\}\}/gi, "repPhone"],
];
/** A blank still to fill: "[your training]", "{{anything}}". */
const BLANK = /\[[^\[\]\n]{1,120}\]|\{\{[^{}\n]{1,60}\}\}/;

function fill(text: string, v: EmailVars): string {
  let out = text;
  // A value that's missing leaves its token in place, so it's caught as a blank.
  for (const [re, k] of TOKENS) if (v[k].trim()) out = out.replace(re, v[k].trim());
  return out;
}

export type ComposedEmail = { ok: true; subject: string; body: string; template: string } | { ok: false; why: string };

/** Shortest text taken as a rep's own email (anything shorter is a mistyped template name). */
const MIN_OWN_EMAIL = 60;

/**
 * The subject and body for one person. `cell` is the row's "Email template"
 * cell: blank (the General email), a template's name, or the rep's own email.
 */
export function composeGiftEmail(cell: string, templates: EmailTemplate[], v: EmailVars): ComposedEmail {
  const general = templates.find((t) => /^general\b/i.test(t.name)) ?? BUILT_IN_GENERAL;
  const typed = cell.replace(/\r\n/g, "\n").trim();
  const named = typed ? templates.find((t) => t.name.toLowerCase() === typed.toLowerCase()) : general;
  let template: EmailTemplate;
  if (named) template = named;
  else if (typed.length >= MIN_OWN_EMAIL) template = { name: "the rep's own email", subject: general.subject, body: typed };
  else return { ok: false, why: `"${typed.slice(0, 40)}" isn't one of the email templates. Pick one from the list, or type the whole email.` };

  const subject = fill(template.subject, v).replace(/\s+/g, " ").trim();
  let body = fill(template.body, v);
  const blank = BLANK.exec(body) ?? BLANK.exec(subject);
  if (blank) return { ok: false, why: `the "${template.name}" email still has ${blank[0]} to fill in. Type the finished email into the Email template cell, or leave it blank for the General email.` };
  if (!subject) return { ok: false, why: `the "${template.name}" email has no subject` };
  if (!body.includes(v.link)) body = `${body.trimEnd()}\n\nYour gift: ${v.link}`;
  return { ok: true, subject, body, template: template.name };
}

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The gift page's preview picture, shown under the email as a card that opens the page. */
export interface GiftEmailCard { imageUrl: string; linkLabel: string }
const DEFAULT_CARD_LABEL = "Choose your gift";
const isHttpUrl = (v: string): boolean => /^https?:\/\/[^\s"<>]+$/i.test(v);

/** The body as HTML: the same words, the gift link clickable, and the page's preview card underneath when there is one. */
export function giftEmailHtml(body: string, link: string, card?: GiftEmailCard | null): string {
  const anchor = `<a href="${esc(link)}" target="_blank">${esc(link)}</a>`;
  const html = esc(body).split(esc(link)).join(anchor).replace(/\n/g, "<br>");
  let preview = "";
  if (card && isHttpUrl(card.imageUrl)) {
    const label = esc(card.linkLabel.trim() || DEFAULT_CARD_LABEL);
    preview =
      `<p style="margin:16px 0 0;"><a href="${esc(link)}" target="_blank" style="text-decoration:none;"><img src="${esc(card.imageUrl)}" alt="${label}" width="480" style="display:block;width:480px;max-width:100%;border:1px solid #e4e7ec;border-radius:12px;" /></a></p>` +
      `<p style="margin:10px 0 0;"><a href="${esc(link)}" target="_blank" style="color:#2563eb;font-weight:bold;">${label} &rarr;</a></p>`;
  }
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111;">${html}${preview}</div>`;
}

const b64Lines = (s: string): string => Buffer.from(s, "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n");
const encodeHeader = (s: string): string => `=?UTF-8?B?${Buffer.from(s.replace(/[\r\n]+/g, " ").trim(), "utf8").toString("base64")}?=`;

/** The whole message as Gmail wants it. No From header: Gmail fills in the connected account. */
export function giftEmailMime(e: { to: string; subject: string; body: string; link: string; card?: GiftEmailCard | null }, boundary = `lp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`): string {
  return [
    // One address, on one line: a line break here would let a cell add headers of its own.
    `To: ${e.to.replace(/[\r\n]+/g, " ").trim()}`,
    `Subject: ${encodeHeader(e.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64Lines(`${e.body}\n`),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64Lines(giftEmailHtml(e.body, e.link, e.card)),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}
