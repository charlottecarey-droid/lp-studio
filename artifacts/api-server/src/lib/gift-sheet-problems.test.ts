import { describe, expect, it } from "vitest";
import { describeSheetReadError, sheetContentProblems, type RepAllocation } from "./gift-sheet-status";

const reps = new Map<string, RepAllocation>([["a@x.com", { email: "a@x.com", name: "A", allocated: { premium: 1, mid: 0, swag: 0 } }]]);

describe("describeSheetReadError", () => {
  it("names sheet protection when a write hits a protected range", () => {
    expect(describeSheetReadError(new Error("You are trying to edit a protected cell or object. Please contact the spreadsheet owner to remove protection if you need to edit."), "Gifting Landing Pages")).toMatch(/protected/);
  });
  it("names a missing tab", () => {
    expect(describeSheetReadError(new Error("Unable to parse range: 'Holiday Gifts'!A:ZZ"), "Holiday Gifts")).toMatch(/no tab named "Holiday Gifts"/);
  });
  it("explains lost sharing", () => {
    expect(describeSheetReadError({ code: 403, message: "The caller does not have permission" }, "Leads")).toMatch(/isn't shared with the Google Sheets service account/);
  });
  it("explains a missing sheet", () => {
    expect(describeSheetReadError({ code: 404, message: "Requested entity was not found." }, "Leads")).toMatch(/can't be found/);
  });
  it("explains bad credentials", () => {
    expect(describeSheetReadError(new Error("invalid_grant: Invalid JWT Signature."), "Leads")).toMatch(/credentials/);
  });
  it("passes anything else through", () => {
    expect(describeSheetReadError(new Error("socket hang up"), "Leads")).toBe("The gifting sheet couldn't be read: socket hang up.");
  });
});

describe("sheetContentProblems: Slug column", () => {
  it("flags a claims tab with no Slug column", () => {
    const reps = new Map<string, RepAllocation>([["a@x.com", { email: "a@x.com", name: "A", allocated: { premium: 1, mid: 1, swag: 1 } }]]);
    expect(sheetContentProblems([["Gift", "Rep Email"]], "Leads", reps)[0]).toMatch(/no "Slug" column/);
  });
});

describe("sheetContentProblems", () => {
  it("is empty for a healthy sheet", () => {
    expect(sheetContentProblems([["Gift", "Slug", "Rep Email"]], "Leads", reps)).toEqual([]);
  });
  it("flags a missing Gift column", () => {
    expect(sheetContentProblems([["Item", "Rep Email"]], "Leads", reps)[0]).toMatch(/no "Gift" column/);
  });
  it("flags a missing Rep Email column", () => {
    expect(sheetContentProblems([["Gift", "Slug", "Rep"]], "Leads", reps)[0]).toMatch(/no "Rep Email" column/);
  });
  it("flags an empty or missing Allocations tab", () => {
    expect(sheetContentProblems([["Gift", "Slug", "Rep Email"]], "Leads", new Map())).toEqual([expect.stringMatching(/"Allocations" tab is missing/)]);
  });
});
