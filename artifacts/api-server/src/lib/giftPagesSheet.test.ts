import { describe, expect, it } from "vitest";
import { giftPagesSheetValues, GIFT_PAGES_HEADER, giftStatusOf, isTestGiftPage, keptPagesTabRows, readPagesTabEdits } from "./giftPagesSheetRows";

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

describe("readPagesTabEdits", () => {
  const tab = [
    ["Page", "Gift status", "Ship date", "Delivered date", "Slug", "Tracking #", "Notes"],
    ["A", "shipped", "2026-12-05", "", "gift-a", "1Z999", "left at desk"],
    ["B", "sent", "", "", "gift-b", "", ""],
    ["Hand-added", "", "2026-12-01", "", "", "", "sent by FedEx"],
  ];
  it("drops rows LP Studio wrote for pages since deleted (they have a Page ID)", () => {
    const e = readPagesTabEdits([["Page", "Slug", "Page ID"], ["Deleted test page", "gift-gone", "123"], ["Typed by hand", "", ""]]);
    const kept = keptPagesTabRows(e, new Set(["gift-a"]), [...GIFT_PAGES_HEADER]);
    expect(kept.map((r) => r[GIFT_PAGES_HEADER.indexOf("Page")])).toEqual(["Typed by hand"]);
  });
  it("keeps dates and the team's own columns typed on the tab, by slug", () => {
    const e = readPagesTabEdits(tab);
    expect(e.extraHeader).toEqual(["Tracking #", "Notes"]);
    expect(e.bySlug.get("gift-a")).toEqual({ shipDate: "2026-12-05", deliveredDate: "", extras: ["1Z999", "left at desk"] });
    expect(e.bySlug.get("gift-b")?.shipDate).toBe("");
  });
  it("keeps rows that aren't LP Studio pages, under the new header by name", () => {
    const e = readPagesTabEdits(tab);
    const header = [...GIFT_PAGES_HEADER, ...e.extraHeader];
    const kept = keptPagesTabRows(e, new Set(["gift-a", "gift-b"]), header);
    expect(kept).toHaveLength(1);
    expect(kept[0][header.indexOf("Page")]).toBe("Hand-added");
    expect(kept[0][header.indexOf("Ship date")]).toBe("2026-12-01");
    expect(kept[0][header.indexOf("Notes")]).toBe("sent by FedEx");
  });
  it("an empty or missing tab keeps nothing", () => {
    const e = readPagesTabEdits([]);
    expect(e.extraHeader).toEqual([]);
    expect(keptPagesTabRows(e, new Set(), GIFT_PAGES_HEADER)).toEqual([]);
  });
});

import { pagesTabWithHeader, readPagesTabEdits as readEdits, GIFT_PAGES_HEADER as PAGES_HEADER } from "./giftPagesSheetRows";

describe("Gifting Landing Pages tab that lost its header row", () => {
  const slugAt = PAGES_HEADER.indexOf("Slug");
  const shipAt = PAGES_HEADER.indexOf("Ship date");
  const rowFor = (slug: string, ship: string, extra?: string) => {
    const r = PAGES_HEADER.map(() => "");
    r[0] = `Gift for ${slug}`; r[slugAt] = slug; r[shipAt] = ship;
    return extra ? [...r, extra] : r;
  };
  const known = new Set(["gift-a", "gift-b"]);

  it("leaves a tab with its header, and an empty tab, as they are", () => {
    const ok = [PAGES_HEADER, rowFor("gift-a", "12/5")];
    expect(pagesTabWithHeader(ok, known)).toBe(ok);
    expect(pagesTabWithHeader([], known)).toEqual([]);
  });

  it("reads the rows as LP Studio laid them out when row 1 is gone, keeping typed dates and extra columns", () => {
    const fixedUp = pagesTabWithHeader([rowFor("gift-a", "12/5", "tracking 123"), rowFor("gift-b", "")], known);
    expect(fixedUp).not.toBeNull();
    const edits = readEdits(fixedUp!);
    expect(edits.bySlug.get("gift-a")).toMatchObject({ shipDate: "12/5", extras: ["tracking 123"] });
    expect(edits.extraHeader).toEqual([`Column ${PAGES_HEADER.length + 1}`]);
  });

  it("gives up (null) when the rows aren't recognisably LP Studio's, so the tab isn't rewritten", () => {
    expect(pagesTabWithHeader([["notes", "more notes"], ["x", "y"]], known)).toBeNull();
  });
});
