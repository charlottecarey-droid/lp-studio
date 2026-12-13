import { describe, expect, it } from "vitest";
import { GIFT_PAGES_HEADER, datesForOrder, giftPagesTabRows, keptPagesTabRows, readPagesTabEdits, teamOrdersBySlug, type GiftPageRow } from "./giftPagesSheetRows";

const at = new Date("2026-12-12T12:00:00Z");
const page = (over: Partial<GiftPageRow>): GiftPageRow => ({ id: 1, slug: "gift-1", title: "Gift", status: "published", createdBy: null, createdAt: at, updatedAt: at, orders: 0, ...over });
const col = (name: string) => GIFT_PAGES_HEADER.indexOf(name);
const pages = [page({ id: 7, slug: "mb2-gift", title: "MB2 Gift Master", team: true, orders: 2 }), page({ id: 8, slug: "gift-solo", recipientEmail: "solo@acme.com", orders: 1 })];
const orders = [
  { slug: "mb2-gift", email: "Jo@MB2.com", gift: "Yeti Mug", timestamp: "2026-12-13T10:00:00.000Z" },
  { slug: "mb2-gift", email: "bo@mb2.com", gift: "Candy Trio", timestamp: "2026-12-13T11:00:00.000Z" },
  { slug: "mb2-gift", email: "jo@mb2.com", gift: "Hoodie" },
  { slug: "mb2-gift", email: "", gift: "No email" },
  { slug: "gift-solo", email: "solo@acme.com", gift: "AirPods" },
];
/** The tab as LP Studio wrote it, then with dates typed on it. */
const tab = (typed: Record<string, [string, string]>, extra?: Record<string, string>) => {
  const rows = giftPagesTabRows(pages, teamOrdersBySlug(pages, orders), readPagesTabEdits([]));
  return [[...GIFT_PAGES_HEADER, "Tracking"], ...rows.map((r) => {
    const cells = [...r.cells, extra?.[r.recipient] ?? ""];
    const t = typed[r.recipient || r.slug];
    if (t) { cells[col("Ship date")] = t[0]; cells[col("Delivered date")] = t[1]; }
    return cells;
  })];
};

describe("a team page on the Gifting Landing Pages tab", () => {
  it("gets its own row, then one per person who claimed (first order each), and single pages stay one row", () => {
    const rows = giftPagesTabRows(pages, teamOrdersBySlug(pages, orders), readPagesTabEdits([]));
    expect(rows.map((r) => [r.slug, r.recipient])).toEqual([["mb2-gift", ""], ["mb2-gift", "jo@mb2.com"], ["mb2-gift", "bo@mb2.com"], ["gift-solo", ""]]);
    const jo = rows[1].cells;
    expect([jo[col("Page")], jo[col("Gift status")], jo[col("Gift chosen")], jo[col("Redeemed")], jo[col("Orders")], jo[col("Recipient email")], jo[col("Slug")]])
      .toEqual(["MB2 Gift Master", "redeemed", "Yeti Mug", "2026-12-13T10:00:00.000Z", "1", "jo@mb2.com", "mb2-gift"]);
    expect(rows[0].cells[col("Orders")]).toBe("2");
  });
  it("keeps each person's typed dates and notes to that person across a rewrite", () => {
    const edits = readPagesTabEdits(tab({ "jo@mb2.com": ["12/15/2026", ""], "bo@mb2.com": ["12/16/2026", "12/19/2026"] }, { "jo@mb2.com": "1Z-JO" }));
    expect(edits.byRecipient.get("mb2-gift|jo@mb2.com")).toEqual({ shipDate: "12/15/2026", deliveredDate: "", extras: ["1Z-JO"] });
    // The page's own row has no dates, so nothing stands for the whole team.
    expect(edits.bySlug.get("mb2-gift")).toMatchObject({ shipDate: "", deliveredDate: "" });
    const again = giftPagesTabRows(pages, teamOrdersBySlug(pages, orders), edits);
    expect(again.map((r) => [r.recipient, r.cells[col("Gift status")], r.cells[col("Ship date")], r.cells[col("Delivered date")]])).toEqual([
      ["", "redeemed", "", ""], ["jo@mb2.com", "shipped", "12/15/2026", ""], ["bo@mb2.com", "delivered", "12/16/2026", "12/19/2026"], ["", "redeemed", "", ""],
    ]);
  });
  it("one person's date never marks the rest of the team, even if the page's own row is gone or the tab is sorted", () => {
    const values = tab({ "jo@mb2.com": ["12/15/2026", ""] });
    const sorted = [values[0], values[2], values[3]]; // the page row deleted
    const edits = readPagesTabEdits(sorted);
    expect(edits.bySlug.has("mb2-gift")).toBe(false);
    expect(datesForOrder(edits, { slug: "mb2-gift", email: "bo@mb2.com" })).toEqual({ shipDate: "", deliveredDate: "" });
    expect(datesForOrder(edits, { slug: "mb2-gift", email: "JO@mb2.com" })).toEqual({ shipDate: "12/15/2026", deliveredDate: "" });
  });
  it("a date on the page's own row stands for everyone who has none of their own", () => {
    const edits = readPagesTabEdits(tab({ "mb2-gift": ["12/20/2026", ""], "bo@mb2.com": ["12/16/2026", ""] }));
    expect(datesForOrder(edits, { slug: "mb2-gift", email: "jo@mb2.com" }).shipDate).toBe("12/20/2026");
    expect(datesForOrder(edits, { slug: "mb2-gift", email: "bo@mb2.com" }).shipDate).toBe("12/16/2026");
  });
  it("a single-person page still reads its one row, with or without the recipient on the order", () => {
    const edits = readPagesTabEdits(tab({ "gift-solo": ["12/14/2026", ""] }));
    expect(edits.bySlug.get("gift-solo")?.shipDate).toBe("12/14/2026");
    expect(datesForOrder(edits, { slug: "gift-solo", email: "someone-else@acme.com" }).shipDate).toBe("12/14/2026");
    expect(datesForOrder(edits, { slug: "gift-solo" }).shipDate).toBe("12/14/2026");
  });
  it("its rows are rewritten each time, not kept as hand-typed leftovers", () => {
    const edits = readPagesTabEdits(tab({}));
    expect(keptPagesTabRows(edits, new Set(pages.map((p) => p.slug)), [...GIFT_PAGES_HEADER, "Tracking"])).toEqual([]);
  });
  it("orders on a page that isn't a team page don't get rows", () => {
    expect([...teamOrdersBySlug(pages, orders).keys()]).toEqual(["mb2-gift"]);
  });
});
