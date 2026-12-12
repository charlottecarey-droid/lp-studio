/**
 * Editing the page link inside a drafted email's plain-text body. The draft
 * lays the link out as: a lead-in ending in a colon, the link alone on the
 * next line, then the ask. Removing or switching the link works on that shape
 * and degrades safely if the rep has rewritten the body.
 */

const paragraphs = (body: string): string[] => body.split(/\n[ \t]*\n/).map((p) => p.trim()).filter(Boolean);
const isLink = (p: string, url: string): boolean => p.replace(/[.,;:]+$/, "") === url;
const SIGN_OFF = /^(best|thanks|cheers|regards|best regards|warmly|sincerely),?(\n|$)/i;

/** Take the link out, along with the lead-in that only existed to introduce it. */
export function removeLink(body: string, url: string): string {
  const paras = paragraphs(body);
  const at = paras.findIndex((p) => isLink(p, url));
  if (at === -1) return body.split(url).join("").replace(/[ \t]+\n/g, "\n");
  const dropLeadIn = at > 0 && /:$/.test(paras[at - 1]);
  paras.splice(dropLeadIn ? at - 1 : at, dropLeadIn ? 2 : 1);
  return paras.join("\n\n");
}

/** Point the email at `newUrl`: swap it for `oldUrl` when that is still there, else add it (with a lead-in) ahead of the ask. */
export function setLink(body: string, oldUrl: string | null, newUrl: string, leadIn: string): string {
  if (oldUrl && body.includes(oldUrl)) return body.split(oldUrl).join(newUrl);
  if (body.includes(newUrl)) return body;
  const paras = paragraphs(body);
  let at = paras.findIndex((p) => SIGN_OFF.test(p));
  if (at === -1) at = paras.length;
  // Keep a closing question ("Worth a quick call?") after the link, as the draft lays it out.
  if (at > 0 && /\?$/.test(paras[at - 1]) && paras[at - 1].length < 80) at -= 1;
  paras.splice(at, 0, leadIn, newUrl);
  return paras.join("\n\n");
}
