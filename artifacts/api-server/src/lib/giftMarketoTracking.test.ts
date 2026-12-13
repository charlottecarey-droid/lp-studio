import { describe, expect, it, vi } from "vitest";
vi.mock("@workspace/db", () => ({ db: {}, lpPagesTable: {} }));
import { trackingBatch, type TrackPage } from "./giftMarketoTracking";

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
