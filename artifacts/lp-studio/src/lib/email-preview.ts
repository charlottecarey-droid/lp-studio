/**
 * "Copy email preview" — the Userled-style embed for outreach emails.
 *
 * Email clients don't unfurl pasted links (no Slack-style cards), so the way
 * this works everywhere (Gmail, Outlook, Superhuman) is a RICH-HTML clipboard
 * payload: a linked screenshot of the page plus a text link underneath. The
 * rep clicks one button, pastes into their compose window, and the recipient
 * sees a real preview of their personalized page that clicks through to it.
 *
 * The image comes from `POST /api/lp/pages/:id/email-preview`, which resolves
 * the page's OG share-card cascade and lazily captures a fresh self-hosted
 * screenshot (lib/pageScreenshot.ts — correct fonts) when the page has none.
 *
 * Clipboard notes:
 *  - `ClipboardItem` with a text/html part is what makes Gmail paste the
 *    image+link block; text/plain carries the bare URL for plain composers.
 *  - Requires a secure context + user gesture — always call from a click
 *    handler. On any failure we fall back to copying the plain link so the
 *    button never leaves the rep empty-handed.
 */

/** Caption on the link under the pasted card. The page title used to be used
 *  here, which reads like a filename in an email ("Acme Dental — Custom
 *  Proposal →"); an action phrase performs better and is overridable per page
 *  in the builder. */
export const DEFAULT_CARD_LINK_LABEL = "Visit your personalized page";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Pure snippet builder — exported for tests. `imageUrl` must be absolute
 *  (email clients fetch it with no page context). */
export function buildEmailPreviewHtml(args: {
  pageUrl: string;
  imageUrl: string;
  title?: string | null;
}): string {
  const href = escapeHtml(args.pageUrl);
  const img = escapeHtml(args.imageUrl);
  const label = escapeHtml((args.title ?? "").trim() || DEFAULT_CARD_LINK_LABEL);
  return (
    `<div>` +
    `<a href="${href}" target="_blank" style="text-decoration:none;">` +
    `<img src="${img}" alt="${label}" width="480" ` +
    `style="display:block;width:480px;max-width:100%;border:1px solid #e4e7ec;border-radius:12px;" />` +
    `</a>` +
    `<p style="margin:10px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.4;">` +
    `<a href="${href}" target="_blank" style="color:#2563eb;font-weight:bold;">${label} &rarr;</a>` +
    `</p>` +
    `</div>`
  );
}

/** "Ava Nguyen" → "Ava". Returns "" when there's nothing usable, so callers
 *  fall back to a name-less greeting instead of writing "Hey ,". */
export function firstNameOf(name: string | null | undefined): string {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  // An email-shaped "name" is not a first name.
  return first.includes("@") ? "" : first;
}

/** Workspace-editable defaults (Settings → Email → Sending). Exported so the
 *  settings form can show them as placeholders rather than duplicating copy. */
export const DEFAULT_OUTREACH_SUBJECT = "{{page_title}}";
export const DEFAULT_OUTREACH_INTRO = "Hey {{first_name}},\n\nI put together a page just for you:";

/** Tokens a workspace may use in the outreach templates. */
export const OUTREACH_TOKENS = ["{{first_name}}", "{{page_title}}"] as const;

/** Substitute the outreach tokens, then repair the punctuation a missing name
 *  leaves behind — "Hey {{first_name}}," with no name must read "Hey," and
 *  never "Hey ,". */
export function fillOutreachTokens(
  template: string,
  vars: { firstName: string; pageTitle: string },
): string {
  return template
    .replace(/\{\{\s*first_name\s*\}\}/gi, vars.firstName)
    .replace(/\{\{\s*page_title\s*\}\}/gi, vars.pageTitle)
    .replace(/[ \t]+([,.!?])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/**
 * Subject + plain-text body for a one-click outreach compose.
 *
 * The body deliberately carries the URL even though the rep is about to paste
 * the rich card over/under it: a compose URL cannot transport an image, so the
 * paste is a manual step, and an un-pasted send must still be a working email
 * rather than "Hey Ava," followed by nothing.
 */
export function buildOutreachEmail(args: {
  firstName?: string | null;
  pageTitle?: string | null;
  url: string;
  /** Workspace overrides; blank/absent falls back to the built-in default. */
  subjectTemplate?: string | null;
  introTemplate?: string | null;
}): { subject: string; body: string } {
  const vars = {
    firstName: firstNameOf(args.firstName),
    pageTitle: (args.pageTitle ?? "").trim(),
  };
  const subject =
    fillOutreachTokens((args.subjectTemplate ?? "").trim() || DEFAULT_OUTREACH_SUBJECT, vars) ||
    vars.pageTitle ||
    "A page for you";
  const intro =
    fillOutreachTokens((args.introTemplate ?? "").trim() || DEFAULT_OUTREACH_INTRO, vars) ||
    fillOutreachTokens(DEFAULT_OUTREACH_INTRO, vars);
  return { subject, body: `${intro}\n${args.url}\n\n` };
}

/** `mailto:` for whatever the rep's OS has registered — the sibling of the
 *  Gmail-web path, same plain-text limitation. */
export function buildMailtoUrl(args: {
  to?: string | null;
  subject: string;
  body: string;
}): string {
  const params = new URLSearchParams({ subject: args.subject, body: args.body });
  // URLSearchParams encodes spaces as "+", which mail clients render literally
  // in a mailto body; %20 is the safe encoding here.
  const qs = params.toString().replace(/\+/g, "%20");
  return `mailto:${encodeURIComponent((args.to ?? "").trim())}?${qs}`;
}

/** Gmail web compose URL. Gmail ignores HTML in `body`, which is why the card
 *  itself rides the clipboard instead. */
export function buildGmailComposeUrl(args: {
  to?: string | null;
  subject: string;
  body: string;
}): string {
  const params = new URLSearchParams({ view: "cm", fs: "1", su: args.subject, body: args.body });
  const to = (args.to ?? "").trim();
  if (to) params.set("to", to);
  return `https://mail.google.com/mail/?${params.toString()}`;
}

export type EmailPreviewCopyResult = "rich" | "link-only";

type ResolvedPreview = { absImageUrl: string; linkLabel: string };

/** Ask the server for the page's card image. Never rejects: a failure is an
 *  empty image, which the caller turns into a link-only copy. */
async function fetchEmailPreview(pageId: number): Promise<ResolvedPreview> {
  try {
    const res = await fetch(`/api/lp/pages/${pageId}/email-preview`, { method: "POST" });
    if (res.ok) {
      const data = (await res.json()) as { imageUrl?: string; linkLabel?: string | null };
      const imageUrl = (data.imageUrl ?? "").trim();
      return {
        absImageUrl: imageUrl ? new URL(imageUrl, window.location.origin).toString() : "",
        linkLabel: (data.linkLabel ?? "").trim(),
      };
    }
  } catch {
    /* fall through to link-only */
  }
  return { absImageUrl: "", linkLabel: "" };
}

/**
 * Fetch (or lazily capture) the page's preview image, then put the rich
 * image+link snippet on the clipboard. Falls back to copying the bare link
 * when the capture fails or the browser can't write HTML clipboard items.
 *
 * The clipboard write is STARTED before the image is known, with the HTML part
 * handed over as a promise. Browsers only allow a clipboard write for a few
 * seconds after the click, and a page with no stored card takes ~10s or more
 * to capture, so waiting for the image first meant the write was refused and
 * the rep was left with a bare link (every first copy of a gift page made from
 * the sheet). A write started inside the click stays allowed however long the
 * capture takes.
 */
export async function copyEmailPreview(args: {
  pageId: number;
  /** The link the recipient should land on (usually the personalized /p/ URL). */
  pageUrl: string;
  title?: string | null;
}): Promise<EmailPreviewCopyResult> {
  const preview = fetchEmailPreview(args.pageId);
  const plain = () => new Blob([args.pageUrl], { type: "text/plain" });
  const canWriteItems = typeof ClipboardItem !== "undefined" && !!navigator.clipboard?.write;

  if (canWriteItems) {
    let rich = false;
    const html = preview.then((p) => {
      rich = !!p.absImageUrl;
      const markup = rich
        ? buildEmailPreviewHtml({
            pageUrl: args.pageUrl,
            imageUrl: p.absImageUrl,
            // The page's own label wins; otherwise the built-in action phrase.
            // args.title is deliberately NOT used — see DEFAULT_CARD_LINK_LABEL.
            title: p.linkLabel || null,
          })
        : `<a href="${escapeHtml(args.pageUrl)}">${escapeHtml(args.pageUrl)}</a>`;
      return new Blob([markup], { type: "text/html" });
    });
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/html": html, "text/plain": plain() })]);
      return rich ? "rich" : "link-only";
    } catch {
      /* a browser that won't take a promise here, or a refused write: try the plain order below */
    }

    const p = await preview;
    if (p.absImageUrl) {
      try {
        await navigator.clipboard.write([new ClipboardItem({ "text/html": await html, "text/plain": plain() })]);
        return "rich";
      } catch {
        /* fall through to link-only */
      }
    }
  }

  await preview;
  await navigator.clipboard.writeText(args.pageUrl);
  return "link-only";
}
