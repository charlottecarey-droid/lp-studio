import { describe, expect, it } from "vitest";
import { existingGiftRecipients, pagesInCampaign, type GiftPageRow } from "./giftPagesSheetRows";

const page = (over: Partial<GiftPageRow>): GiftPageRow => ({
  id: 1, slug: "gift-1", title: "Gift", status: "published", createdBy: null, createdAt: new Date("2026-12-12T12:00:00Z"), updatedAt: new Date("2026-12-12T12:00:00Z"), orders: 0, ...over,
});

describe("this campaign's gift pages", () => {
  const pages = [page({ id: 1, formId: 4165 }), page({ id: 2, formId: 5000 }), page({ id: 3 })];
  it("are the ones on the default gift pages' form", () => {
    expect(pagesInCampaign(pages, [4165]).map((p) => p.id)).toEqual([1]);
    expect(pagesInCampaign(pages, [5000]).map((p) => p.id)).toEqual([2]);
  });
  it("a new gift form starts the next campaign with no pages", () => {
    expect(pagesInCampaign(pages, [6000])).toEqual([]);
  });
  it("counts every page when there is no default form to go by", () => {
    expect(pagesInCampaign(pages, []).map((p) => p.id)).toEqual([1, 2, 3]);
  });
});

describe("who already has a gift", () => {
  const pages = [
    page({ id: 3, recipientEmail: "jo@acme.com", url: "https://x.test/p/new", createdBy: "rep@dandy.test", createdAt: new Date("2026-12-13T09:00:00Z") }),
    page({ id: 2, recipientEmail: "jo@acme.com", url: "https://x.test/p/old", createdBy: "gift-requests-sheet" }),
    page({ id: 1, recipientEmail: "bo@acme.com", url: "https://x.test/p/bo", createdBy: "gift-requests-sheet", orders: 1, giftChosen: "Yeti Mug" }),
  ];
  const orders = [{ email: "cy@acme.com", gift: "Candy Trio" }, { email: "", gift: "Hoodie" }];
  it("reports the newest page for each person, who made it, and whether it was claimed", () => {
    expect(existingGiftRecipients(["jo@acme.com", "bo@acme.com", "new@acme.com"], pages, orders)).toEqual([
      { email: "jo@acme.com", url: "https://x.test/p/new", createdAt: "2026-12-13T09:00:00.000Z", madeBy: "wizard", claimed: false, gift: "" },
      { email: "bo@acme.com", url: "https://x.test/p/bo", createdAt: "2026-12-12T12:00:00.000Z", madeBy: "sheet", claimed: true, gift: "Yeti Mug" },
    ]);
  });
  it("counts an order on the sheet even with no page for that email", () => {
    expect(existingGiftRecipients(["cy@acme.com"], pages, orders)).toEqual([{ email: "cy@acme.com", madeBy: "", claimed: true, gift: "Candy Trio" }]);
  });
  it("an order on the sheet marks a page claimed even before LP Studio's own count catches up", () => {
    const got = existingGiftRecipients(["jo@acme.com"], pages, [{ email: "jo@acme.com", gift: "AirPods" }]);
    expect([got[0].claimed, got[0].gift]).toEqual([true, "AirPods"]);
  });
  it("finds nobody for an empty list or blank order emails", () => {
    expect(existingGiftRecipients([], pages, orders)).toEqual([]);
    expect(existingGiftRecipients([""], [], orders)).toEqual([]);
  });
});
