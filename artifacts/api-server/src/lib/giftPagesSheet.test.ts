import { describe, expect, it } from "vitest";
import { giftPagesSheetValues, GIFT_PAGES_HEADER, giftStatusOf, isTestGiftPage } from "./giftPagesSheetRows";

describe("giftPagesSheetValues", () => {
  it("emits one row per page, aligned with the header", () => {
    const rows = giftPagesSheetValues([{
      id: 7, slug: "gift-abc", title: "Holiday Gift — Pat", status: "draft", createdBy: null,
      createdAt: new Date("2026-12-01T10:00:00Z"), updatedAt: new Date("2026-12-02T10:00:00Z"), orders: 2, url: "https://x.test/p/tok",
      redeemedAt: new Date("2026-12-03T10:00:00Z"), giftChosen: "Yeti Mug", shipDate: "2026-12-05", sentVia: "email",
      recipientEmail: "pat@x.com", sf: { contactId: 4, sfContactId: "003A", sfAccountId: "001A", accountName: "Acme" },
    }]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveLength(GIFT_PAGES_HEADER.length);
    expect(rows[0]).toEqual(["Holiday Gift — Pat", "shipped", "email", "Yeti Mug", "2026-12-03T10:00:00.000Z", "2026-12-05", "", "draft", "https://x.test/p/tok", "gift-abc", "", "2026-12-01T10:00:00.000Z", "2026-12-02T10:00:00.000Z", "2", "7", "pat@x.com", "003A", "001A", "matched"]);
  });

  it("derives the gift status from the furthest stage reached", () => {
    const base = { status: "published", orders: 0 };
    expect(giftStatusOf({ ...base, status: "draft" })).toBe("draft");
    expect(giftStatusOf(base)).toBe("sent");
    expect(giftStatusOf({ ...base, orders: 1 })).toBe("redeemed");
    expect(giftStatusOf({ ...base, orders: 1, shipDate: "2026-12-05" })).toBe("shipped");
    expect(giftStatusOf({ ...base, orders: 1, shipDate: "2026-12-05", deliveredDate: "2026-12-08" })).toBe("delivered");
  });

  it("treats pages addressed to a test email, or named as tests, as testing", () => {
    const tests = ["charlotte.carey@meetdandy.com"];
    expect(isTestGiftPage({ recipientEmail: "Charlotte.Carey@meetdandy.com" }, tests)).toBe(true);
    expect(isTestGiftPage({ recipientEmail: "x@y.com", slug: "gift-test-abc" }, tests)).toBe(true);
    expect(isTestGiftPage({ recipientEmail: "", title: "Test gift page" }, tests)).toBe(true);
    // Built by the marketing team for a rep, not yet claimed: real.
    expect(isTestGiftPage({ recipientEmail: "x@y.com", slug: "gift-a1b2c3" }, tests)).toBe(false);
    // A shared team page with no recipient: real.
    expect(isTestGiftPage({ recipientEmail: "", slug: "mb2-gift", title: "Holiday Gift" }, tests)).toBe(false);
    expect(isTestGiftPage({ recipientEmail: "", slug: "contest-gifts" }, tests)).toBe(false);
  });
});
