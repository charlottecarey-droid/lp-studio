import { describe, expect, it, vi } from "vitest";
vi.mock("@workspace/db", () => ({ db: {}, lpPagesTable: {} }));
import { marketoDate, trackingBatch, trackingExtra, type TrackPage } from "./giftMarketoTracking";

const page = (id: number, email: string, over: Partial<TrackPage> = {}): TrackPage => ({
  id, email, firstName: "Jo", lastName: "Lee", company: "Acme", link: `https://x.test/p/tok${id}`, claimed: false, listed: { page: false, claimed: false }, ...over,
});

describe("who goes to a Marketo tracking list", () => {
  it("page made: everyone not yet listed, once per email, newest page first", () => {
    const pages = [page(3, "a@acme.com"), page(2, "b@acme.com", { listed: { page: true, claimed: false } }), page(1, "a@acme.com")];
    const b = trackingBatch(pages, "page", 300);
    expect(b.leads.map((l) => l.id)).toEqual([3]);
    // Both of that person's pages are marked, so the older one isn't pushed later.
    expect(b.pagesFor(["A@acme.com"])).toEqual([3, 1]);
  });
  it("claimed: only people who claimed and aren't on that list yet", () => {
    const pages = [page(1, "a@acme.com", { claimed: true }), page(2, "b@acme.com"), page(3, "c@acme.com", { claimed: true, listed: { page: true, claimed: true } })];
    expect(trackingBatch(pages, "claimed", 300).leads.map((l) => l.email)).toEqual(["a@acme.com"]);
  });
  it("holds the rest for a later check past the cap, and marks only who Marketo took", () => {
    const b = trackingBatch([page(1, "a@acme.com"), page(2, "b@acme.com"), page(3, "c@acme.com")], "page", 2);
    expect(b.leads.map((l) => l.email)).toEqual(["a@acme.com", "b@acme.com"]);
    expect(b.waiting).toBe(1);
    expect(b.pagesFor(["b@acme.com", "c@acme.com"])).toEqual([2]);
  });
});

describe("shipped and delivered lists", () => {
  const pages = [
    page(1, "a@acme.com", { claimed: true, shipped: true, shippedOn: "2026-12-10" }),
    page(2, "b@acme.com", { claimed: true, shipped: true, delivered: true, listed: { shipped: true } }),
    page(3, "c@acme.com", { claimed: true }),
  ];
  it("shipped: people with a ship date who aren't on that list yet", () => {
    expect(trackingBatch(pages, "shipped", 300).leads.map((l) => l.id)).toEqual([1]);
  });
  it("delivered: people with a delivered date", () => {
    expect(trackingBatch(pages, "delivered", 300).leads.map((l) => l.id)).toEqual([2]);
  });
});

describe("gift details on the lead", () => {
  const fields = { giftField: "giftChosen", claimedDateField: "giftClaimed", shipDateField: "giftShipped", deliveredDateField: "giftDelivered" };
  const p = page(1, "a@acme.com", { claimed: true, gift: "Yeti Mug", claimedOn: "2026-12-12", shipped: true, shippedOn: "2026-12-14", delivered: true, deliveredOn: "" });
  it("each list carries its own details", () => {
    expect(trackingExtra(p, "page", fields)).toEqual({});
    expect(trackingExtra(p, "claimed", fields)).toEqual({ giftChosen: "Yeti Mug", giftClaimed: "2026-12-12" });
    expect(trackingExtra(p, "shipped", fields)).toEqual({ giftShipped: "2026-12-14" });
  });
  it("leaves out fields that aren't named and values that are blank", () => {
    expect(trackingExtra(p, "claimed", { giftField: "giftChosen" })).toEqual({ giftChosen: "Yeti Mug" });
    expect(trackingExtra(p, "delivered", fields)).toEqual({});
    expect(trackingExtra(p, "claimed", {})).toEqual({});
  });
  it("people already on the claimed list go once more to get their details, then never again", () => {
    const listed = [page(1, "a@acme.com", { claimed: true, listed: { claimed: true } }), page(2, "b@acme.com", { claimed: true, listed: { claimed: true }, detailed: true })];
    expect(trackingBatch(listed, "claimed", 300).leads).toEqual([]);
    expect(trackingBatch(listed, "claimed", 300, true).leads.map((l) => l.id)).toEqual([1]);
    // Only the claimed list is resent for details.
    expect(trackingBatch([page(1, "a@acme.com", { listed: { page: true } })], "page", 300, true).leads).toEqual([]);
  });
});

describe("dates for Marketo", () => {
  it("reads the ways a date is typed on the sheet", () => {
    expect(marketoDate("12/10/2026")).toBe("2026-12-10");
    expect(marketoDate("1/5/27")).toBe("2027-01-05");
    expect(marketoDate("2026-12-10")).toBe("2026-12-10");
    expect(marketoDate("2026-12-10T15:04:05.000Z")).toBe("2026-12-10");
    expect(marketoDate("Dec 10, 2026")).toBe("2026-12-10");
    expect(marketoDate(new Date("2026-12-12T23:30:00Z"))).toBe("2026-12-12");
  });
  it("gives nothing for what isn't a date", () => {
    for (const v of ["", "shipped", "yes", "13/45/2026", "2026-02-30", "12", null, undefined]) expect(marketoDate(v)).toBe("");
  });
});
