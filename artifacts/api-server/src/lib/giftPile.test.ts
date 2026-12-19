import { describe, expect, it } from "vitest";
import { parseGiftPilePatch, parseRestock, pileActive, readGiftPileSetting, sharedPile, stockRows } from "./giftPile";

describe("shared gift pile", () => {
  const now = new Date("2026-12-19T15:00:00Z");

  it("is off until switched on", () => {
    expect(pileActive(readGiftPileSetting(null), now)).toBe(false);
    expect(pileActive({ enabled: false, startsAt: "2026-12-01T00:00:00Z" }, now)).toBe(false);
  });
  it("is on right away with no start date, and from the start date with one", () => {
    expect(pileActive({ enabled: true, startsAt: null }, now)).toBe(true);
    expect(pileActive({ enabled: true, startsAt: "2026-12-19T15:00:00Z" }, now)).toBe(true);
    expect(pileActive({ enabled: true, startsAt: "2026-12-20T15:00:00Z" }, now)).toBe(false);
  });
  it("reads a stored row, dropping a start date that isn't one", () => {
    expect(readGiftPileSetting({ enabled: true, config: { startsAt: "2026-12-20T09:00:00-06:00", updatedBy: "a@x.com" } }))
      .toEqual({ enabled: true, startsAt: "2026-12-20T15:00:00.000Z", updatedBy: "a@x.com" });
    expect(readGiftPileSetting({ enabled: true, config: { startsAt: "soon" } }).startsAt).toBeNull();
  });
  it("validates an admin's change", () => {
    expect(parseGiftPilePatch({ enabled: true })).toEqual({ enabled: true, startsAt: null });
    expect(parseGiftPilePatch({ enabled: true, startsAt: "2026-12-20T15:00:00Z" })).toEqual({ enabled: true, startsAt: "2026-12-20T15:00:00.000Z" });
    expect(parseGiftPilePatch({ enabled: false, startsAt: "2026-12-20T15:00:00Z" })).toEqual({ enabled: false, startsAt: null });
    expect(parseGiftPilePatch({ enabled: true, startsAt: "soon" })).toHaveProperty("error");
    expect(parseGiftPilePatch({})).toHaveProperty("error");
  });
  it("counts the pile per tier from stock and every claim", () => {
    const data = {
      stock: new Map([["robe", 10], ["candle", 5], ["mug", 20], ["mystery", 3]]),
      tiers: new Map([["robe", "premium" as const], ["candle", "premium" as const], ["mug", "swag" as const]]),
      claimed: new Map([["robe", 4], ["candle", 6], ["mug", 1], ["mystery", 2]]),
    };
    expect(sharedPile(data)).toEqual([
      { tier: "premium", ordered: 15, claimed: 10, left: 6 },
      { tier: "mid", ordered: 0, claimed: 0, left: 0 },
      { tier: "swag", ordered: 20, claimed: 1, left: 19 },
    ]);
  });
  it("lists the gifts an admin can restock, with where each Ordered cell is", () => {
    const inv = [
      ["Kit", "Gift name on the form (must match)", "Ordered", "Claimed", "Tier"],
      ["AirPods kit", "Branded AirPods kit", "75", "0", "Premium"],
      ["Hoodie", "Premium Zip Up Hoodie", "1,042", "0", "Swag"],
      ["Total", "", "1117", "0", ""],
      ["Swag budget (cap)", "$10,000", "", "", ""],
    ];
    expect(stockRows(inv)).toEqual({ orderedCol: 2, rows: [
      { name: "Branded AirPods kit", tier: "premium", ordered: 75, row: 2 },
      { name: "Premium Zip Up Hoodie", tier: "swag", ordered: 1042, row: 3 },
    ] });
    expect(stockRows([["Gift", "Qty"]])).toEqual({ orderedCol: -1, rows: [] });
  });
  it("validates a restock", () => {
    expect(parseRestock({ gift: " Hoodie ", add: 20 })).toEqual({ gift: "Hoodie", add: 20 });
    expect(parseRestock({ gift: "Hoodie", add: -5 })).toEqual({ gift: "Hoodie", add: -5 });
    for (const bad of [{ gift: "Hoodie", add: 0 }, { gift: "Hoodie", add: 1.5 }, { gift: "", add: 5 }, { gift: "Hoodie", add: 99999 }]) expect(parseRestock(bad)).toHaveProperty("error");
  });
});
