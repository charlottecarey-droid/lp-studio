import { describe, expect, it, vi } from "vitest";

vi.mock("@workspace/db", () => ({ db: {}, lpGoogleConnectionsTable: {} }));

import { buildPageEmailHtml, buildPageEmailMime, canSendMail, isEmailAddress, isWebUrl } from "./gmailSend";
import { GMAIL_SEND_SCOPE, GOOGLE_WORKSPACE_SCOPES, googleConsentUrl } from "./googleWorkspace";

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
  it("accepts only real addresses and web links", () => {
    expect(isEmailAddress("ada@example.com")).toBe(true);
    for (const bad of ["ada@example.com, b@example.com", "ada@example.com\r\nBcc: x@y.z", "Ada <ada@example.com>", "ada", 5]) expect(isEmailAddress(bad)).toBe(false);
    expect(isWebUrl("https://x.com/p/abc")).toBe(true);
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "/p/abc", ""]) expect(isWebUrl(bad)).toBe(false);
  });
});
