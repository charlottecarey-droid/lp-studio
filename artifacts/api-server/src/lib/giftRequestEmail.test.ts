import { describe, expect, it } from "vitest";
import { BUILT_IN_GENERAL, composeGiftEmail, giftEmailHtml, giftEmailMime, parseTemplatesTab, type EmailVars } from "./giftRequestEmail";

const v: EmailVars = { firstName: "Jordan", company: "Acme Dental", link: "https://x.test/p/abc", repName: "Sam Rep", repPhone: "" };
const TAB = [
  ["#", "Email template", "Use it for", "Subject", "Email", "What happened"],
  ["1", "Existing customer", "…", "Happy Holidays from Dandy!", "Hi [name],\n\nThanks for bearing with us on [your training]! Gift: [link]\n\nBest,\n[rep]", ""],
  ["2", "New customer", "…", "Thank-You from Dandy!", "Hi [name],\n\nWe're excited to have you.\n\n[link]\n\n[rep]", ""],
  ["4", "General (fits anyone)", "…", "A thank-you from [rep]", "Hi [name],\n\nA small gift for the team at [company].\n\n[rep]", ""],
  ["5", "Upcoming meeting or event", "…", "Gift", "Hi [name], call me at [number]. [link] [rep]", ""],
  ["", "", "Swap in your own details wherever you see [brackets].", "", "", ""],
];
const templates = parseTemplatesTab(TAB);

describe("gift email", () => {
  it("reads the templates tab and skips rows that aren't templates", () => {
    expect(templates.map((t) => t.name)).toEqual(["Existing customer", "New customer", "General (fits anyone)", "Upcoming meeting or event"]);
    expect(parseTemplatesTab([["Name", "Notes"]])).toEqual([]);
  });
  it("a blank cell sends the General email, with the link added when the email has none", () => {
    const e = composeGiftEmail("", templates, v);
    expect(e).toEqual({ ok: true, template: "General (fits anyone)", subject: "A thank-you from Sam Rep", body: "Hi Jordan,\n\nA small gift for the team at Acme Dental.\n\nSam Rep\n\nYour gift: https://x.test/p/abc" });
  });
  it("falls back to the built-in General email when the sheet has no templates", () => {
    const e = composeGiftEmail("", [], v);
    expect(e.ok && e.body).toContain("Pick whichever you'd like here: https://x.test/p/abc.");
    expect(e.ok && e.subject).toBe(BUILT_IN_GENERAL.subject);
  });
  it("fills a named template (any capitals)", () => {
    const e = composeGiftEmail("new CUSTOMER", templates, v);
    expect(e).toMatchObject({ ok: true, subject: "Thank-You from Dandy!", body: "Hi Jordan,\n\nWe're excited to have you.\n\nhttps://x.test/p/abc\n\nSam Rep" });
  });
  it("won't send an email with a blank still in it", () => {
    const e = composeGiftEmail("Existing customer", templates, v);
    expect(e.ok).toBe(false);
    expect(!e.ok && e.why).toContain("[your training]");
    // A token with nothing to put in it counts as a blank too.
    const noPhone = composeGiftEmail("Upcoming meeting or event", templates, v);
    expect(!noPhone.ok && noPhone.why).toContain("[number]");
    expect(composeGiftEmail("Upcoming meeting or event", templates, { ...v, repPhone: "555-0100" }).ok).toBe(true);
  });
  it("sends the rep's own email, and refuses a mistyped template name", () => {
    const own = "Hi [name],\n\nGreat seeing you in Austin last week. I wanted to send a small thank-you: [link]\n\nTalk soon,\n[rep]";
    const e = composeGiftEmail(own, templates, v);
    expect(e).toMatchObject({ ok: true, template: "the rep's own email", subject: "A thank-you from Sam Rep" });
    expect(e.ok && e.body).toBe("Hi Jordan,\n\nGreat seeing you in Austin last week. I wanted to send a small thank-you: https://x.test/p/abc\n\nTalk soon,\nSam Rep");
    const typo = composeGiftEmail("Existng customer", templates, v);
    expect(!typo.ok && typo.why).toContain("isn't one of the email templates");
  });
  it("lays the email out plainly, with the link clickable and nothing injected", () => {
    const html = giftEmailHtml("Hi <b>Jo</b>,\nGift: https://x.test/p/abc", "https://x.test/p/abc");
    expect(html).toContain("Hi &lt;b&gt;Jo&lt;/b&gt;,<br>Gift: <a href=\"https://x.test/p/abc\" target=\"_blank\">https://x.test/p/abc</a>");
    const mime = giftEmailMime({ to: "jo@acme.com", subject: "Héllo\nBcc: x@y.z", body: "Hi", link: "https://x.test/p/abc" }, "b");
    expect(mime.split("\r\n").slice(0, 2)).toEqual(["To: jo@acme.com", `Subject: =?UTF-8?B?${Buffer.from("Héllo Bcc: x@y.z", "utf8").toString("base64")}?=`]);
  });
  it("keeps the recipient on one line, so a cell can't add headers of its own", () => {
    const mime = giftEmailMime({ to: "jo@acme.com\r\nBcc: x@y.z", subject: "Hi", body: "Hi", link: "https://x.test/p/abc" }, "b");
    expect(mime.split("\r\n")[0]).toBe("To: jo@acme.com Bcc: x@y.z");
    expect(mime.split("\r\n").filter((l) => /^bcc:/i.test(l))).toEqual([]);
  });
  it("every built-in placeholder is filled, and a missing value stops the email instead of sending a gap", () => {
    const all = composeGiftEmail("[name] at [company], from [rep]. Call [number]. Here it is: [link]. " + "x".repeat(40), [], { ...v, repPhone: "555-0100" });
    expect(all.ok && all.body).toBe("Jordan at Acme Dental, from Sam Rep. Call 555-0100. Here it is: https://x.test/p/abc. " + "x".repeat(40));
    const gap = composeGiftEmail("", templates, { ...v, company: "" });
    expect(!gap.ok && gap.why).toContain("[company]");
  });
  it("never sends without the gift link in the body", () => {
    for (const cell of ["", "New customer", "A whole email of my own that is long enough to count as one, with no link in it at all."]) {
      const e = composeGiftEmail(cell, templates, v);
      expect(e.ok && e.body.includes("https://x.test/p/abc")).toBe(true);
    }
  });
  it("puts the page's preview card under the words, linked to the gift, when there is one", () => {
    const html = giftEmailHtml("Hi Jo,\nGift: https://x.test/p/abc", "https://x.test/p/abc", { imageUrl: "https://x.test/api/storage/card.png", linkLabel: "" });
    expect(html).toContain('<a href="https://x.test/p/abc" target="_blank" style="text-decoration:none;"><img src="https://x.test/api/storage/card.png" alt="Choose your gift" width="480"');
    expect(html).toContain("Choose your gift &rarr;</a>");
    expect(html.indexOf("Hi Jo")).toBeLessThan(html.indexOf("<img"));
    expect(giftEmailHtml("Hi", "https://x.test/p/abc", { imageUrl: "https://x.test/c.png", linkLabel: "Open <your> gift" })).toContain("Open &lt;your&gt; gift &rarr;");
  });
  it("sends the plain email when there is no picture, or its address isn't a web address", () => {
    const plain = giftEmailHtml("Hi", "https://x.test/p/abc");
    expect(plain).not.toContain("<img");
    for (const bad of ["", "/api/storage/card.png", "javascript:alert(1)", 'https://x.test/a.png" onerror="x']) expect(giftEmailHtml("Hi", "https://x.test/p/abc", { imageUrl: bad, linkLabel: "" })).toBe(plain);
  });
  it("carries the card into the message Gmail sends", () => {
    const mime = giftEmailMime({ to: "jo@acme.com", subject: "Hi", body: "Hi", link: "https://x.test/p/abc", card: { imageUrl: "https://x.test/c.png", linkLabel: "" } }, "b");
    const htmlPart = Buffer.from(mime.split("Content-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n")[1].split("\r\n--b--")[0].replace(/\r\n/g, ""), "base64").toString("utf8");
    expect(htmlPart).toContain('<img src="https://x.test/c.png"');
  });
});
