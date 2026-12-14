import { describe, expect, it, vi } from "vitest";
vi.mock("@workspace/db", () => ({ db: {}, lpPagesTable: {}, salesContactsTable: {} }));
vi.mock("./tenantSender", () => ({ resolveTenantSender: async () => ({ from: "x@y.test" }) }));
import { recipientAlertEmail, recipientAlertHtml, recipientAlerts } from "./giftRecipientAlerts";
import type { RepAlertItem } from "./giftRepAlerts";

const item = (pageId: number, recipientEmail: string, over: Partial<RepAlertItem> = {}): RepAlertItem => ({
  pageId, recipientEmail, repEmail: "rep@dandy.test", name: "Amy Lee", firstName: "Amy", company: "Acme Dental", gift: "Candle set", link: "",
  shipped: false, delivered: false, shippedOn: "", deliveredOn: "", ...over,
});
const none = { shipped: new Map<number, Set<string>>(), delivered: new Map<number, Set<string>>() };

describe("which recipients are emailed", () => {
  it("nobody whose gift has no date yet, and nobody already told", () => {
    const items = [item(1, "a@acme.com"), item(2, "b@acme.com", { shipped: true }), item(3, "c@acme.com", { shipped: true })];
    const told = { ...none, shipped: new Map([[3, new Set(["c@acme.com"])]]) };
    expect(recipientAlerts(items, told, new Set(), 100).send.map((a) => [a.item.recipientEmail, a.kind])).toEqual([["b@acme.com", "shipped"]]);
  });
  it("delivered wins when both are new, and shipped is then remembered too", () => {
    const [a] = recipientAlerts([item(1, "a@acme.com", { shipped: true, delivered: true })], none, new Set(), 100).send;
    expect([a.kind, a.skipsShipped]).toEqual(["delivered", true]);
    const told = { ...none, shipped: new Map([[1, new Set(["a@acme.com"])]]) };
    expect(recipientAlerts([item(1, "a@acme.com", { shipped: true, delivered: true })], told, new Set(), 100).send[0].skipsShipped).toBe(false);
  });
  it("leaves out blocked addresses and holds the rest past the cap", () => {
    const items = [item(1, "a@acme.com", { shipped: true }), item(2, "b@acme.com", { shipped: true }), item(3, "c@acme.com", { shipped: true })];
    const r = recipientAlerts(items, none, new Set(["a@acme.com"]), 1);
    expect(r.send.map((a) => a.item.recipientEmail)).toEqual(["b@acme.com"]);
    expect(r.waiting).toBe(1);
  });
});

describe("the email", () => {
  const shell = { shellHtml: "<html><title>{{subject}}</title>{{logoHtml}}<main>{{body}}</main>{{footerHtml}}</html>", logoHtml: "<img alt=\"Dandy\">", headerBg: "#003A30", footerHtml: "<a href=\"{{unsubscribeUrl}}\">Manage email preferences</a>" };
  it("shipped: greets them and names the gift, with no date and no rep", () => {
    const m = recipientAlertEmail({ kind: "shipped", item: item(1, "a@acme.com", { shipped: true, shippedOn: "2026-12-10" }), skipsShipped: false }, "Dandy");
    expect(m.subject).toBe("Your gift has shipped");
    expect(m.text).toBe("Hi Amy,\n\nYour gift from Dandy (Candle set) has shipped and is on its way to you.\n\nIf you have any questions, just reply to this email.");
  });
  it("delivered: works with no first name, gift or brand", () => {
    const m = recipientAlertEmail({ kind: "delivered", item: item(1, "a@acme.com", { delivered: true, firstName: "", gift: "" }), skipsShipped: false }, "");
    expect(m.subject).toBe("Your gift has arrived");
    expect(m.text).toBe("Hi,\n\nYour gift should have arrived by now. We hope you enjoy it.\n\nIf it hasn't turned up or something isn't right, just reply to this email.");
  });
  it("is the workspace's branded page, with its own footer in place of the settings link", () => {
    const m = recipientAlertEmail({ kind: "shipped", item: item(1, "a@acme.com", { shipped: true }), skipsShipped: false }, "Dandy");
    const html = recipientAlertHtml(m, shell, "Dandy");
    expect(html).toContain("<img alt=\"Dandy\">");
    expect(html).toContain(">Your gift has shipped</h1>");
    expect(html).toContain("Hi Amy,");
    expect(html).toContain("automated update about a gift from Dandy");
    expect(html).not.toContain("Manage email preferences");
    expect(html).not.toContain("{{");
  });
  it("can't be broken by what someone typed on a gift form", () => {
    const m = recipientAlertEmail({ kind: "shipped", item: item(1, "a@acme.com", { shipped: true, firstName: "<b>x</b> {{logoHtml}}" }), skipsShipped: false }, "Dandy");
    const html = recipientAlertHtml(m, shell, "Dandy");
    expect(html).not.toContain("<b>x</b>");
    expect(html.match(/<img/g)).toHaveLength(1);
  });
});
