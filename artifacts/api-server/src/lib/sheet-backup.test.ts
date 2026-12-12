import { describe, expect, it, vi } from "vitest";
import { backupSheetConfig, columnLetter, placeByHeader, writeToSheets, type SheetsConfig } from "./google-sheets";

const main = { serviceAccountEmail: "sa@x.iam", privateKey: "k", sheetId: "MAIN", tabName: "Holiday Gifts" } as SheetsConfig;

describe("backupSheetConfig", () => {
  it("is the main config pointed at the backup spreadsheet", () => {
    expect(backupSheetConfig(main, { backupSheetId: " BACKUP " })).toEqual({ ...main, sheetId: "BACKUP" });
  });
  it("is null when unset, blank or the same sheet", () => {
    expect(backupSheetConfig(main, null)).toBeNull();
    expect(backupSheetConfig(main, { backupSheetId: "  " })).toBeNull();
    expect(backupSheetConfig(main, { backupSheetId: "MAIN" })).toBeNull();
  });
});

describe("writeToSheets", () => {
  const backup = { ...main, sheetId: "BACKUP" };
  it("writes to both", async () => {
    const seen: string[] = [];
    await writeToSheets(main, backup, async (c) => { seen.push(c.sheetId); }, "row");
    expect(seen.sort()).toEqual(["BACKUP", "MAIN"]);
  });
  it("still writes the main sheet when the backup fails, and doesn't throw", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const seen: string[] = [];
    await writeToSheets(main, backup, async (c) => { if (c.sheetId === "BACKUP") throw new Error("no access"); seen.push(c.sheetId); }, "row");
    expect(seen).toEqual(["MAIN"]);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
  it("still writes the backup when the main sheet fails, then throws", async () => {
    const seen: string[] = [];
    await expect(writeToSheets(main, backup, async (c) => { if (c.sheetId === "MAIN") throw new Error("gone"); seen.push(c.sheetId); }, "row")).rejects.toThrow("gone");
    expect(seen).toEqual(["BACKUP"]);
  });
  it("only writes the main sheet with no backup", async () => {
    const seen: string[] = [];
    await writeToSheets(main, null, async (c) => { seen.push(c.sheetId); }, "row");
    expect(seen).toEqual(["MAIN"]);
  });
});

import { toCells } from "./google-sheets";

describe("toCells", () => {
  it("writes text as plain strings, blanks as empty cells", () => {
    expect(toCells(["=SUM(A1)", "", null, 5], "text")).toEqual([{ userEnteredValue: { stringValue: "=SUM(A1)" } }, {}, {}, { userEnteredValue: { stringValue: "5" } }]);
  });
  it("keeps numbers as numbers when typed", () => {
    expect(toCells([3, "Premium"], "typed")).toEqual([{ userEnteredValue: { numberValue: 3 } }, { userEnteredValue: { stringValue: "Premium" } }]);
  });
});

describe("placeByHeader", () => {
  it("lays a row out under the tab's own (reordered, re-cased, extra) columns", () => {
    const r = placeByHeader(["Name", "rep email ", "Notes", "Premium"], ["Rep email", "Name", "Premium", "Swag"], ["a@x.co", "Ann", 2, 1]);
    expect(r.row).toEqual(["Ann", "a@x.co", "", 2, 1]);
    expect(r.added).toEqual(["Swag"]);
  });
  it("column letters", () => {
    expect([0, 25, 26, 51, 52].map(columnLetter)).toEqual(["A", "Z", "AA", "AZ", "BA"]);
  });
});
