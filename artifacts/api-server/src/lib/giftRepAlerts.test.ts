import { describe, expect, it, vi } from "vitest";
vi.mock("@workspace/db", () => ({ db: {}, lpPagesTable: {} }));
import { niceDate, repAlertEmail, repDigests, type RepAlertItem } from "./giftRepAlerts";

const item = (pageId: number, recipientEmail: string, over: Partial<RepAlertItem> = {}): RepAlertItem => ({
  pageId, recipientEmail, repEmail: "rep@dandy.test", name: "Amy Lee", firstName: "Amy", company: "Acme Dental", gift: "Candle set", link: "https://x.test/p/1",
  shipped: true, delivered: false, shippedOn: "2026-12-10", deliveredOn: "", ...over,
});
const isRep = (e: string): boolean => e.endsWith("@dandy.test");

describe("which gifts a rep is told about", () => {
  it("only gifts the kind applies to, that they haven't heard about", () => {
    const items = [item(1, "a@acme.com"), item(2, "b@acme.com", { shipped: false }), item(3, "c@acme.com")];
    const told = new Map([[3, new Set(["c@acme.com"])]]);
    const { digests } = repDigests(items, "shipped", told, isRep, 200);
    expect(digests).toEqual([{ repEmail: "rep@dandy.test", kind: "shipped", items: [items[0]] }]);
    expect(repDigests(items, "delivered", new Map(), isRep, 200).digests).toEqual([]);
  });
  it("one digest per rep, whatever case the address was typed in", () => {
    const items = [item(1, "a@acme.com", { repEmail: "Rep@Dandy.test" }), item(2, "b@acme.com"), item(3, "c@acme.com", { repEmail: "other@dandy.test" })];
    expect(repDigests(items, "shipped", new Map(), isRep, 200).digests.map((d) => [d.repEmail, d.items.length])).toEqual([["rep@dandy.test", 2], ["other@dandy.test", 1]]);
  });
  it("nobody outside the rep library, and no page without a rep", () => {
    const items = [item(1, "a@acme.com", { repEmail: "someone@gmail.com" }), item(2, "b@acme.com", { repEmail: "" })];
    expect(repDigests(items, "shipped", new Map(), isRep, 200)).toEqual({ digests: [], waiting: 0 });
  });
  it("a person on a team page is told about by their own email, not the page", () => {
    const items = [item(9, "one@office.com"), item(9, "two@office.com")];
    const told = new Map([[9, new Set(["one@office.com"])]]);
    expect(repDigests(items, "shipped", told, isRep, 200).digests[0].items.map((i) => i.recipientEmail)).toEqual(["two@office.com"]);
  });
  it("holds the rest past the cap", () => {
    const r = repDigests([item(1, "a@acme.com"), item(2, "b@acme.com"), item(3, "c@acme.com")], "shipped", new Map(), isRep, 2);
    expect(r.digests[0].items).toHaveLength(2);
    expect(r.waiting).toBe(1);
  });
});

describe("the email", () => {
  it("names the one person, their gift and the date", () => {
    const mail = repAlertEmail({ repEmail: "rep@dandy.test", kind: "delivered", items: [item(1, "a@acme.com", { delivered: true, deliveredOn: "2026-12-12" })] }, "Sam");
    expect(mail.subject).toBe("Amy Lee's gift has been delivered");
    expect(mail.html).toContain("Hi Sam,");
    expect(mail.html).toContain("Acme Dental · Candle set · delivered December 12");
  });
  it("lists several, and falls back to the email when there's no name", () => {
    const mail = repAlertEmail({ repEmail: "rep@dandy.test", kind: "shipped", items: [item(1, "a@acme.com"), item(2, "b@acme.com", { name: "", shippedOn: "" })] }, "");
    expect(mail.subject).toBe("2 of your gifts have shipped");
    expect(mail.html).toContain("b@acme.com");
    expect(mail.html).toContain("Hi,");
    expect(mail.html).toContain("as each one is delivered");
  });
  it("can't be broken by what someone typed on a gift form", () => {
    const mail = repAlertEmail({ repEmail: "rep@dandy.test", kind: "shipped", items: [item(1, "a@acme.com", { name: "<script>x</script>", company: "A & B" })] }, "Sam");
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain("A &amp; B");
  });
  it("reads a date, and gives nothing for anything else", () => {
    expect(niceDate("2026-12-05")).toBe("December 5");
    expect(niceDate("")).toBe("");
    expect(niceDate("soon")).toBe("");
  });
});
