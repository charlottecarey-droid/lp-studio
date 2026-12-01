import { describe, expect, it } from "vitest";
import { giftPagesSheetValues, GIFT_PAGES_HEADER, isTestGiftPage } from "./giftPagesSheetRows";

describe("giftPagesSheetValues", () => {
  it("emits one row per page, aligned with the header", () => {
    const rows = giftPagesSheetValues([{
      id: 7, slug: "gift-abc", title: "Holiday Gift — Pat", status: "draft", createdBy: null,
      createdAt: new Date("2026-12-01T10:00:00Z"), updatedAt: new Date("2026-12-02T10:00:00Z"), orders: 2, url: "https://x.test/p/tok",
      recipientEmail: "pat@x.com", sf: { contactId: 4, sfContactId: "003A", sfAccountId: "001A", accountName: "Acme" },
    }]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveLength(GIFT_PAGES_HEADER.length);
    expect(rows[0]).toEqual(["Holiday Gift — Pat", "draft", "https://x.test/p/tok", "gift-abc", "", "2026-12-01T10:00:00.000Z", "2026-12-02T10:00:00.000Z", "2", "7", "pat@x.com", "003A", "001A", "matched"]);
  });

  it("treats pages made by, or addressed to, a test email as testing", () => {
    const tests = ["charlotte.carey@meetdandy.com"];
    expect(isTestGiftPage({ createdBy: "Charlotte.Carey@meetdandy.com", recipientEmail: "x@y.com" }, tests)).toBe(true);
    expect(isTestGiftPage({ createdBy: "tanner@meetdandy.com", recipientEmail: "charlotte.carey@meetdandy.com" }, tests)).toBe(true);
    expect(isTestGiftPage({ createdBy: "tanner@meetdandy.com", recipientEmail: "x@y.com" }, tests)).toBe(false);
  });
});
