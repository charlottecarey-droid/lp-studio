import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { baselineAllocations, ordersFromSavedClaims, withBackup } from "./gift-backup";
import { repGiftSummary, type GiftSheetData } from "./gift-sheet-status";

const saved = [
  { slug: "gift-b", createdAt: new Date("2026-12-02T00:00:00Z"), fields: { Gift: "Dandy Meta Ray-Bans", "Rep Email": "x@y.com" }, pageRepEmail: "Rep.One@example.com" },
  { slug: "gift-a", createdAt: new Date("2026-12-01T00:00:00Z"), fields: { Gift: "Yeti Mug and Wireless Charger Duo", rep_email: "rep.one@example.com", Fallback: "Swag" }, pageRepEmail: null },
  { slug: "gift-c", createdAt: new Date("2026-12-03T00:00:00Z"), fields: { Email: "no-gift@x.com" }, pageRepEmail: "a@b.com" },
];

describe("ordersFromSavedClaims", () => {
  it("turns saved claims into order rows, oldest first, page rep first", () => {
    const { orders, claimed } = ordersFromSavedClaims(saved);
    expect(orders.map((o) => [o.slug, o.repEmail, o.fallback])).toEqual([
      ["gift-a", "rep.one@example.com", "swag"],
      ["gift-b", "rep.one@example.com", ""],
    ]);
    expect(claimed.get("dandy meta ray-bans")).toBe(1);
  });
});

const ALLOC = JSON.stringify([
  { email: "Rep.One@example.com", name: "Rep One", premium: 2, mid: 14, swag: 2 },
  { email: "r2@x.com", name: "R2", premium: 1, mid: 1, swag: 1 },
  { name: "no email" },
]);

describe("withBackup", () => {
  beforeEach(() => { process.env.GIFT_BACKUP_ALLOCATIONS = ALLOC; });
  afterEach(() => { delete process.env.GIFT_BACKUP_ALLOCATIONS; });
  it("uses everything from the backup when the sheet can't be read", () => {
    const { data, used } = withBackup(null, false, saved);
    expect(used).toHaveLength(3);
    expect(data.allocations?.get("rep.one@example.com")?.allocated).toEqual({ premium: 2, mid: 14, swag: 2 });
    expect(data.stock.get("dandy meta ray-bans")).toBe(75);
    const s = repGiftSummary(data, "rep.one@example.com");
    expect(s.tiers.find((t) => t.tier === "premium")?.redeemed).toBe(1);
    expect(s.tiers.find((t) => t.tier === "mid")?.redeemed).toBe(0); // fallback swag isn't the rep's
  });
  it("keeps every working part of the sheet", () => {
    const sheet: GiftSheetData = {
      stock: new Map([["x", 1]]), tiers: new Map([["x", "premium"]]), claimed: new Map([["x", 1]]),
      orders: [{ slug: "s", gift: "x", shipDate: "", repEmail: "r@x.com" }],
      allocations: new Map([["r@x.com", { email: "r@x.com", name: "R", allocated: { premium: 1, mid: 0, swag: 0 } }]]),
    };
    const { data, used } = withBackup(sheet, true, null);
    expect(used).toEqual([]);
    expect(data).toEqual(sheet);
  });
  it("swaps only the claims when the claims tab lost its header", () => {
    const sheet: GiftSheetData = { stock: new Map([["x", 1]]), tiers: new Map([["x", "premium"]]), claimed: new Map(), orders: [], allocations: new Map([["r@x.com", { email: "r@x.com", name: "R", allocated: { premium: 1, mid: 0, swag: 0 } }]]) };
    const { data, used } = withBackup(sheet, false, saved);
    expect(used).toEqual(["claimed gifts from the claims saved in LP Studio"]);
    expect(data.orders).toHaveLength(2);
    expect(data.allocations?.size).toBe(1);
  });
  it("reads the allocation list from the setting, skipping rows without an email", () => {
    expect(baselineAllocations().size).toBe(2);
    expect(baselineAllocations("not json").size).toBe(0);
  });
  it("leaves allocations alone when the setting isn't there", () => {
    delete process.env.GIFT_BACKUP_ALLOCATIONS;
    const { data, used } = withBackup(null, false, saved);
    expect(data.allocations?.size ?? 0).toBe(0);
    expect(used).not.toContain("allocations from the original allocation list");
  });
});
