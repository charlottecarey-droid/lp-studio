import { describe, expect, it, vi } from "vitest";
vi.mock("@workspace/db", () => ({ db: {}, lpPagesTable: {}, lpLeadsTable: {} }));
import { marketoDate, teamClaimBatch, teamClaimFrom, withTeamDates, trackingBatch, trackingExtra, type TrackPage } from "./giftMarketoTracking";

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

describe("the sending rep on the lead", () => {
  const f = { giftField: "gift", repNameField: "repName", repEmailField: "repEmail" };
  it("goes with every list's push when the fields are named", () => {
    const p = page(1, "a@acme.com", { gift: "Mug", repEmail: "rep@dandy.test", repName: "Sam Rep" });
    expect(trackingExtra(p, "page", f)).toEqual({ repName: "Sam Rep", repEmail: "rep@dandy.test" });
    expect(trackingExtra(p, "claimed", f)).toEqual({ gift: "Mug", repName: "Sam Rep", repEmail: "rep@dandy.test" });
    expect(trackingExtra(p, "delivered", { repEmailField: "repEmail" })).toEqual({ repEmail: "rep@dandy.test" });
    expect(trackingExtra(page(2, "b@acme.com"), "page", f)).toEqual({});
  });
  it("people already on the page-made list go once more to get their rep, only if the page has one", () => {
    const listed = { page: true, claimed: false };
    const pages = [page(1, "a@acme.com", { listed, repEmail: "rep@dandy.test" }), page(2, "b@acme.com", { listed }), page(3, "c@acme.com", { listed, repEmail: "rep@dandy.test", repDetailed: true })];
    expect(trackingBatch(pages, "page", 300).leads).toEqual([]);
    expect(trackingBatch(pages, "page", 300, false, true).leads.map((l) => l.email)).toEqual(["a@acme.com"]);
    expect(trackingBatch(pages, "claimed", 300, false, true).leads).toEqual([]);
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

describe("people who claim on a team page", () => {
  const when = new Date("2026-12-13T15:00:00Z");
  it("are read from what they typed on the form", () => {
    expect(teamClaimFrom(9, { Email: " Jo@MB2.com ", "First name": "Jo", "Last name": "Lee", "Company / Practice": "MB2 Dental", Gift: "Yeti Mug" }, when, { shipped: new Set(["jo@mb2.com"]) })).toEqual({
      pageId: 9, email: "jo@mb2.com", firstName: "Jo", lastName: "Lee", company: "MB2 Dental", gift: "Yeti Mug", claimedOn: "2026-12-13", listed: { claimed: false, shipped: true, delivered: false },
    });
  });
  it("are skipped when the email isn't a usable address", () => {
    for (const Email of ["", "not an email", "a@b", "Holiday gift from dandy - no response required"]) expect(teamClaimFrom(9, { Email }, when, {})).toBeNull();
  });
  it("go to the list once each, and are remembered on their page", () => {
    const c = (pageId: number, email: string, listed = false) => ({ pageId, email, firstName: "", lastName: "", company: "", gift: "", claimedOn: "", listed: { claimed: listed } });
    const b = teamClaimBatch([c(9, "a@mb2.com"), c(9, "b@mb2.com", true), c(9, "a@mb2.com"), c(10, "c@mb2.com"), c(10, "d@mb2.com")], "claimed", 2);
    expect(b.leads.map((l) => l.email)).toEqual(["a@mb2.com", "c@mb2.com"]);
    expect(b.waiting).toBe(1);
    // Only those Marketo took are remembered.
    expect([...b.marksFor(["A@mb2.com"])]).toEqual([[9, ["a@mb2.com"]]]);
  });
  it("go to shipped and delivered on their own dates, not the rest of the team's", () => {
    const c = (email: string) => ({ pageId: 9, email, firstName: "", lastName: "", company: "", gift: "", claimedOn: "", listed: {} });
    const dated = withTeamDates([c("a@mb2.com"), c("b@mb2.com"), c("c@mb2.com")], new Map([[9, "mb2-gift"]]), new Map([
      ["mb2-gift|a@mb2.com", { shipDate: "12/15/2026", deliveredDate: "" }],
      ["mb2-gift|b@mb2.com", { shipDate: "12/15/2026", deliveredDate: "12/18/2026" }],
    ]));
    expect(teamClaimBatch(dated, "shipped", 300).leads.map((l) => [l.email, l.shippedOn])).toEqual([["a@mb2.com", "2026-12-15"], ["b@mb2.com", "2026-12-15"]]);
    expect(teamClaimBatch(dated, "delivered", 300).leads.map((l) => [l.email, l.deliveredOn])).toEqual([["b@mb2.com", "2026-12-18"]]);
    expect(teamClaimBatch(dated, "claimed", 300).leads).toHaveLength(3);
  });
});

