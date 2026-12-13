import { describe, expect, it, vi } from "vitest";

vi.mock("@workspace/db", () => ({ db: {}, pool: {}, lpPagesTable: {}, lpIntegrationsTable: {}, salesContactsTable: {} }));
vi.mock("./lpIntegrationsStore", () => ({ getIntegration: vi.fn(), upsertIntegration: vi.fn() }));
vi.mock("./google-sheets", () => ({ readTabValues: vi.fn(), writeCells: vi.fn() }));
vi.mock("./giftPagesSheet", () => ({ campaignGiftPages: vi.fn(), GIFT_SOURCE_SLUGS: { mid: "holiday-gifts-mid", premium: "holiday-gifts-premium", swag: "holiday-gifts-swag" } }));
vi.mock("./sales/rep-directory", async () => ({ loadRepDirectory: vi.fn(), sanitizeGiftProps: (await vi.importActual<typeof import("./sales/rep-directory-match")>("./sales/rep-directory-match")).sanitizeGiftProps }));
vi.mock("./bulkGeneratePages", () => ({ generatePagesFromTemplate: vi.fn() }));
vi.mock("./logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { readGiftRequestsConfig, sheetIdFrom, DEFAULT_REQUEST_TABS } from "./giftRequestsSheet";

describe("gift requests setup", () => {
  it("reads a sheet id from a link or a bare id", () => {
    expect(sheetIdFrom("https://docs.google.com/spreadsheets/d/1dRdeVuucsVyzYs6spzVL6UIiOXvGG-ruxb9bHmHrF38/edit?gid=0#gid=0")).toBe("1dRdeVuucsVyzYs6spzVL6UIiOXvGG-ruxb9bHmHrF38");
    expect(sheetIdFrom(" 1dRdeVuucsVyzYs6spzVL6UIiOXvGG-ruxb9bHmHrF38 ")).toBe("1dRdeVuucsVyzYs6spzVL6UIiOXvGG-ruxb9bHmHrF38");
    expect(sheetIdFrom("https://example.com/sheet")).toBe("");
  });
  it("falls back to safe defaults", () => {
    const c = readGiftRequestsConfig(null);
    expect(c).toMatchObject({ sheetId: "", tabs: DEFAULT_REQUEST_TABS, defaultTier: "mid", perRun: 25, dayLimit: 300, repDayLimit: 100, sendVia: "off", presets: {}, lastRun: null });
    expect(readGiftRequestsConfig({ tabs: ["Pick recipients", "Gift requests"] }).tabs).toEqual(DEFAULT_REQUEST_TABS);
    expect(DEFAULT_REQUEST_TABS.slice(0, 2)).toEqual(["Pick existing contacts", "Add new recipients"]);
    expect(readGiftRequestsConfig({ perRun: 9999, dayLimit: -1, repDayLimit: 40, defaultTier: "gold", origin: "https://x.test/" })).toMatchObject({ perRun: 100, dayLimit: 300, repDayLimit: 40, defaultTier: "mid", origin: "https://x.test" });
    // The first version saved its own 100-a-day figure under another name; that no longer applies.
    expect(readGiftRequestsConfig({ perDay: 100, sendPerDay: 100 })).toMatchObject({ dayLimit: 300, repDayLimit: 100 });
  });
  it("keeps only complete presets", () => {
    const design = { "gift-hero": { headline: "Hi" } };
    const c = readGiftRequestsConfig({ presets: {
      premium: { templateId: 7, customer: design, prospect: design, gifts: ["AirPods"], savedBy: "a@b.test", savedAt: "2026-12-12T00:00:00Z" },
      mid: { templateId: 8, customer: design },
      swag: { templateId: "x", customer: design, prospect: design },
    } });
    expect(Object.keys(c.presets)).toEqual(["premium"]);
    expect(c.presets.premium).toMatchObject({ templateId: 7, gifts: ["AirPods"] });
  });
  it("keeps emailing on for a setup saved before there was a choice, and reads the Marketo target", () => {
    expect(readGiftRequestsConfig({ sendEnabled: true }).sendVia).toBe("email");
    expect(readGiftRequestsConfig({ sendEnabled: true, sendVia: "off" }).sendVia).toBe("off");
    expect(readGiftRequestsConfig({ sendVia: "fax" }).sendVia).toBe("off");
    expect(readGiftRequestsConfig({ sendVia: "marketo", marketo: { listId: " 1042 ", linkField: "giftLink", tierField: 7 } })).toMatchObject({ sendVia: "marketo", marketo: { listId: "1042", linkField: "giftLink", repNameField: "", repEmailField: "", tierField: "" } });
  });
});
