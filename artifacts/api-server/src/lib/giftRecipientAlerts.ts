/**
 * Emails to the person RECEIVING a gift when it ships and when it's delivered.
 * A customer-facing email, so it has its own admin switch (off by default),
 * skips anyone who unsubscribed or bounced, and never covers a gift that had
 * already shipped or arrived when the switch was turned on (see
 * baselineRecipientAlerts in giftRequestsSheet).
 *
 * It is an automated notice from the brand, in the workspace's own email shell
 * (logo, header colour), from the workspace's sending address. It is NOT from
 * the rep: a rep mid-conversation shouldn't have a note appear in their name.
 * A reply does go to the rep, who is the one who can help.
 * One email per person and kind; when a gift's ship and delivered dates turn up
 * together, only "delivered" is sent.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, lpBrandSettingsTable, salesContactsTable } from "@workspace/db";
import { escapeHtml, expandEmailVars, renderEmail, type EmailShell } from "./emailRender";
import { ensureFooterAddress, resolveTenantShell } from "./tenantEmailShell";
import { resolveTenantSender } from "./tenantSender";
import type { AlertKind, RepAlertItem } from "./giftRepAlerts";

export interface RecipientAlert { kind: AlertKind; item: RepAlertItem; /** Delivered is going instead of shipped: remember shipped as told too. */ skipsShipped: boolean }

const toldHas = (told: Map<number, Set<string>>, it: RepAlertItem): boolean => !!told.get(it.pageId)?.has(it.recipientEmail);

/** Who to email now, up to `cap`. `blocked`: addresses that must not be written to (unsubscribed, bounced). */
export function recipientAlerts(items: RepAlertItem[], told: Record<AlertKind, Map<number, Set<string>>>, blocked: Set<string>, cap: number): { send: RecipientAlert[]; waiting: number } {
  const send: RecipientAlert[] = [];
  const seen = new Set<string>();
  let waiting = 0;
  for (const it of items) {
    const key = `${it.pageId}|${it.recipientEmail}`;
    if (seen.has(key) || blocked.has(it.recipientEmail)) continue;
    seen.add(key);
    const shipDue = it.shipped && !toldHas(told.shipped, it);
    const deliveredDue = it.delivered && !toldHas(told.delivered, it);
    if (!shipDue && !deliveredDue) continue;
    if (send.length >= cap) { waiting++; continue; }
    send.push(deliveredDue ? { kind: "delivered", item: it, skipsShipped: shipDue } : { kind: "shipped", item: it, skipsShipped: false });
  }
  return { send, waiting };
}

export interface RecipientMail { subject: string; hello: string; lines: string[]; text: string }

/** The words for one person. `brand` is the company the gift is from. No dates: the sheet's dates aren't kept exact enough to quote to a customer. */
export function recipientAlertEmail(a: RecipientAlert, brand: string): RecipientMail {
  const first = a.item.firstName.trim();
  const gift = a.item.gift.trim();
  const from = brand.trim();
  const thing = `Your gift${from ? ` from ${from}` : ""}${gift ? ` (${gift})` : ""}`;
  const subject = a.kind === "shipped" ? "Your gift has shipped" : "Your gift has arrived";
  const lines = a.kind === "shipped"
    ? [`${thing} has shipped and is on its way to you.`, "If you have any questions, just reply to this email."]
    : [`${thing} should have arrived by now. We hope you enjoy it.`, "If it hasn't turned up or something isn't right, just reply to this email."];
  const hello = first ? `Hi ${first},` : "Hi,";
  return { subject, hello, lines, text: [hello, ...lines].join("\n\n") };
}

const FONT = "'Inter','Helvetica Neue',Helvetica,Arial,sans-serif";

/**
 * The branded page for one email: the workspace's shell around a headline and
 * the message. The shell's usual footer links to workspace email settings, which
 * a customer can't open, so this carries its own: why they got it, and who from.
 */
export function recipientAlertHtml(mail: RecipientMail, shell: EmailShell, brand: string, physicalAddress = ""): string {
  const from = brand.trim();
  const p = (text: string, top: number) => `<p style="margin:${top}px 0 0 0;font-family:${FONT};font-size:16px;line-height:1.62;color:#2A2722;">${escapeHtml(text)}</p>`;
  const body = `<h1 style="margin:0;font-family:${FONT};font-size:30px;line-height:1.15;font-weight:700;letter-spacing:-0.02em;color:#1A1815;">${escapeHtml(mail.subject)}</h1>
              ${p(mail.hello, 22)}
              ${mail.lines.map((l) => p(l, 14)).join("\n              ")}`;
  const small = (text: string, color: string) => `<p style="margin:0 0 6px 0;font-family:${FONT};font-size:11px;line-height:1.6;color:${color};">${text}</p>`;
  const footer = `<table role="presentation" class="container" cellpadding="0" cellspacing="0" border="0" width="720" style="max-width:720px;background:#F6F2E9;">
          <tr><td class="px-pad" style="padding:48px 56px 0 56px;"><div style="height:1px;background:rgba(26,24,21,0.10);line-height:1px;font-size:1px;">&nbsp;</div></td></tr>
          <tr><td class="px-pad" style="padding:28px 56px 48px 56px;">
              ${small(`This is an automated update about a gift${from ? ` from ${escapeHtml(from)}` : ""}.`, "#8B857C")}
              ${small(`&copy; {{currentYear}}${from ? ` ${escapeHtml(from)}` : ""}`, "#B5AEA2")}
          </td></tr>
        </table>`;
  return renderEmail({
    shell: { ...shell, footerHtml: ensureFooterAddress(footer, physicalAddress) },
    bodyHtml: body.replace(/\{\{/g, "&#123;&#123;"),
    wrapInShell: true,
    vars: expandEmailVars({ headline: mail.subject, subject: mail.subject, preheaderText: mail.lines[0] ?? "" }),
  });
}

/** The company name gifts are from: the workspace's brand name. */
export async function giftBrandName(tenantId: number): Promise<string> {
  const [row] = await db.select({ name: sql<string | null>`${lpBrandSettingsTable.config}->>'brandName'` }).from(lpBrandSettingsTable).where(eq(lpBrandSettingsTable.tenantId, tenantId)).limit(1);
  return (row?.name ?? "").trim();
}

/** Of these addresses, the ones whose contact has unsubscribed or bounced. */
export async function blockedRecipients(tenantId: number, emails: string[]): Promise<Set<string>> {
  const wanted = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (!wanted.length) return new Set();
  const rows = await db.select({ email: sql<string>`lower(${salesContactsTable.email})` }).from(salesContactsTable)
    .where(and(eq(salesContactsTable.tenantId, tenantId), inArray(sql`lower(${salesContactsTable.email})`, wanted), inArray(salesContactsTable.status, ["unsubscribed", "bounced"])));
  return new Set(rows.map((r) => r.email));
}

/** Send one, from the workspace's own sending address and name (never the rep's); a reply goes to the rep when the page has one. Says why when it didn't go. */
export async function sendRecipientAlert(tenantId: number, to: string, mail: RecipientMail, brand: string, repEmail = ""): Promise<{ ok: true } | { ok: false; error: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { ok: false, error: "the sending domain isn't set up" };
  try {
    const resolved = await resolveTenantShell(tenantId);
    // No brand to draw from would mean LP Studio's own frame in front of a customer: hold it instead.
    if (resolved.source === "platform") return { ok: false, error: "the workspace's email branding couldn't be loaded" };
    const html = recipientAlertHtml(mail, resolved.shell, brand, resolved.physicalAddress);
    const sender = await resolveTenantSender(tenantId, "sales");
    const replyTo = repEmail.trim() || sender.replyTo;
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ from: sender.from, ...(replyTo ? { reply_to: replyTo } : {}), to: [to], subject: mail.subject, html, text: mail.text }),
    });
    if (!resp.ok) return { ok: false, error: (await resp.text()).slice(0, 200) };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err).slice(0, 200) };
  }
}
