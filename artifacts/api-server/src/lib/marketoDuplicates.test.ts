import { describe, expect, it } from "vitest";
import { isDuplicateRefusal, pickMarketoDuplicate, sfdcId18 } from "./marketoDuplicates";

describe("someone Marketo holds more than once", () => {
  it("uses the Salesforce contact, then the Salesforce lead", () => {
    const recs = [
      { id: 1, updatedAt: "2026-12-10T00:00:00Z" },
      { id: 2, sfdcLeadId: "00Q1", updatedAt: "2026-01-01T00:00:00Z" },
      { id: 3, sfdcContactId: "0031", updatedAt: "2025-01-01T00:00:00Z" },
    ];
    expect(pickMarketoDuplicate(recs)?.id).toBe(3);
    expect(pickMarketoDuplicate(recs.slice(0, 2))?.id).toBe(2);
  });
  it("otherwise the most recently updated, then the oldest record", () => {
    expect(pickMarketoDuplicate([{ id: 5, updatedAt: "2026-01-01T00:00:00Z" }, { id: 9, updatedAt: "2026-06-01T00:00:00Z" }])?.id).toBe(9);
    expect(pickMarketoDuplicate([{ id: 9 }, { id: 5 }])?.id).toBe(5);
    expect(pickMarketoDuplicate([{ id: 9, updatedAt: "junk" }, { id: 5, updatedAt: null }])?.id).toBe(5);
  });
  it("has nothing to pick from an empty list", () => {
    expect(pickMarketoDuplicate([])).toBeNull();
  });
  it("recognises Marketo's duplicate refusal and nothing else", () => {
    expect(isDuplicateRefusal([{ code: "1005", message: "Multiple lead match lookup criteria" }])).toBe(true);
    expect(isDuplicateRefusal([{ message: "Multiple lead match lookup criteria" }])).toBe(true);
    expect(isDuplicateRefusal([{ code: "1003", message: "Value for required field 'email' not specified" }])).toBe(false);
    expect(isDuplicateRefusal(undefined)).toBe(false);
  });
});

describe("Salesforce ids", () => {
  it("turns a 15-character id into the 18-character one Marketo stores", () => {
    expect(sfdcId18("0035d00007I9QAC")).toHaveLength(18);
    expect(sfdcId18("0035d00007I9QAC").slice(0, 15)).toBe("0035d00007I9QAC");
    // Salesforce's published example.
    expect(sfdcId18("001A0000006Vm9u")).toBe("001A0000006Vm9uIAC");
  });
  it("leaves an 18-character id alone and rejects anything else", () => {
    expect(sfdcId18(" 001A0000006Vm9uIAC ")).toBe("001A0000006Vm9uIAC");
    for (const v of ["", "12345", "not an id at all!", null, undefined]) expect(sfdcId18(v)).toBe("");
  });
});

