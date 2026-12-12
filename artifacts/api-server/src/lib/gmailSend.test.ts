import { describe, expect, it, vi } from "vitest";

vi.mock("@workspace/db", () => ({ db: {}, lpGoogleConnectionsTable: {} }));

import { buildPageEmailHtml, buildPageEmailMime, canDraftMail, buildDraftEmailHtml, buildDraftEmailMime, buildDraftEmailText, canSendMail, isEmailAddress, isWebUrl } from "./gmailSend";
import { GMAIL_COMPOSE_SCOPE, GMAIL_SEND_SCOPE, GOOGLE_WORKSPACE_SCOPES, googleConsentUrl } from "./googleWorkspace";

const email = { to: "ada@example.com", subject: "A holiday gift for you 🎁", message: "Hi Ada,\n<b>thanks</b>", pageUrl: "https://x.com/p/abc", imageUrl: "https://x.com/card.png", linkLabel: "" };
const part = (mime: string, n: number) => Buffer.from(mime.split(/Content-Transfer-Encoding: base64\r\n\r\n/)[n].split("\r\n--")[0].replace(/\r\n/g, ""), "base64").toString("utf8");

describe("sending a page from Gmail", () => {
  it("only asks Google for the send permission when sending is being set up", () => {
    expect(new URL(googleConsentUrl("s")).searchParams.get("scope")).toBe(GOOGLE_WORKSPACE_SCOPES.join(" "));
    expect(new URL(googleConsentUrl("s", { mail: true })).searchParams.get("scope")).toBe([...GOOGLE_WORKSPACE_SCOPES, GMAIL_SEND_SCOPE].join(" "));
  });
  it("can send only on a live connection that was granted the send permission", () => {
    expect(canSendMail({ scopes: `openid ${GMAIL_SEND_SCOPE}`, status: "connected" })).toBe(true);
    expect(canSendMail({ scopes: "openid email", status: "connected" })).toBe(false);
    expect(canSendMail({ scopes: GMAIL_SEND_SCOPE, status: "revoked" })).toBe(false);
    expect(canSendMail(null)).toBe(false);
  });
  it("asks for the drafts permission only when asked, and saving drafts needs it", () => {
    expect(new URL(googleConsentUrl("s", { drafts: true })).searchParams.get("scope")).toBe([...GOOGLE_WORKSPACE_SCOPES, GMAIL_SEND_SCOPE, GMAIL_COMPOSE_SCOPE].join(" "));
    expect(canDraftMail({ scopes: `${GMAIL_SEND_SCOPE} ${GMAIL_COMPOSE_SCOPE}`, status: "connected" })).toBe(true);
    expect(canDraftMail({ scopes: GMAIL_SEND_SCOPE, status: "connected" })).toBe(false);
    expect(canDraftMail({ scopes: `${GMAIL_SEND_SCOPE} ${GMAIL_COMPOSE_SCOPE}`, status: "revoked" })).toBe(false);
  });
  it("escapes the rep's message and links the preview picture to the page", () => {
    const html = buildPageEmailHtml(email);
    expect(html).toContain("Hi Ada,<br>&lt;b&gt;thanks&lt;/b&gt;");
    expect(html).toContain('<a href="https://x.com/p/abc"');
    expect(html).toContain('<img src="https://x.com/card.png"');
    expect(buildPageEmailHtml({ ...email, imageUrl: "" })).not.toContain("<img");
  });
  it("builds a two-part message with an encoded subject and no From header", () => {
    const mime = buildPageEmailMime(email, "B");
    expect(mime).toContain("To: ada@example.com\r\n");
    expect(mime).toContain(`Subject: =?UTF-8?B?${Buffer.from(email.subject).toString("base64")}?=`);
    expect(mime).not.toMatch(/^From:/m);
    expect(part(mime, 1)).toBe("Hi Ada,\n<b>thanks</b>\n\nhttps://x.com/p/abc\n");
    expect(part(mime, 2)).toBe(buildPageEmailHtml(email));
  });
  it("keeps a line break in the subject from adding a header", () => {
    expect(buildPageEmailMime({ ...email, subject: "Hi\r\nBcc: evil@example.com" }, "B")).not.toMatch(/^Bcc:/m);
  });
  it("sends a drafted email as rich text, with the page link line turned into the picture card", () => {
    const card = { pageUrl: "https://x.com/p/abc", imageUrl: "https://x.com/card.png", linkLabel: "" };
    const body = "Hi Ada,\n\n<b>look</b>:\n\nhttps://x.com/p/abc\n\nWorth a call?\n\nBest,\nSam";
    const html = buildDraftEmailHtml(body, card);
    expect(html).toContain("&lt;b&gt;look&lt;/b&gt;:</p>");
    expect(html).toContain('<img src="https://x.com/card.png"');
    expect(html).toContain("Visit your personalized page");
    expect(html.match(/x\.com\/p\/abc/g)?.length).toBe(2); // picture + label, no bare URL paragraph
    expect(html).toContain("Best,<br>Sam</p>");
    expect(html.indexOf("<img")).toBeLessThan(html.indexOf("Worth a call?"));
    // No card: the link stays a plain clickable link.
    expect(buildDraftEmailHtml(body)).toContain('<a href="https://x.com/p/abc" target="_blank"');
    expect(buildDraftEmailHtml(body)).not.toContain("<img");
    // Link line deleted by the rep: the card still goes in, above the sign-off.
    const cut = buildDraftEmailHtml("Hi Ada,\n\nWorth a call?\n\nBest,\nSam", card);
    expect(cut.indexOf("<img")).toBeGreaterThan(cut.indexOf("Worth a call?"));
    expect(cut.indexOf("<img")).toBeLessThan(cut.indexOf("Best,"));
    expect(buildDraftEmailText("Hi", card)).toBe("Hi\n\nhttps://x.com/p/abc\n");
    expect(buildDraftEmailText(body, card)).toBe(`${body}\n`);
    const mime = buildDraftEmailMime({ to: "ada@example.com", subject: "Hi\r\nBcc: evil@example.com", text: "T", html: "<p>H</p>" }, "B");
    expect(mime).toContain("To: ada@example.com\r\n");
    expect(mime).not.toMatch(/^(From|Bcc):/m);
    expect(part(mime, 1)).toBe("T");
    expect(part(mime, 2)).toBe("<p>H</p>");
  });
  it("accepts only real addresses and web links", () => {
    expect(isEmailAddress("ada@example.com")).toBe(true);
    for (const bad of ["ada@example.com, b@example.com", "ada@example.com\r\nBcc: x@y.z", "Ada <ada@example.com>", "ada", 5]) expect(isEmailAddress(bad)).toBe(false);
    expect(isWebUrl("https://x.com/p/abc")).toBe(true);
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "/p/abc", ""]) expect(isWebUrl(bad)).toBe(false);
  });
});
