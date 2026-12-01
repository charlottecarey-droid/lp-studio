import { describe, expect, it } from "vitest";
import { matchLabel, normEmail, pickBestMatch, sfSheetColumns } from "./sfdc-match";

const m = (contactId: number, sfContactId = "", sfAccountId = ""): Parameters<typeof pickBestMatch>[0][number] => ({ contactId, sfContactId, sfAccountId, accountName: "A" });

describe("sfdc match", () => {
  it("prefers the contact with a Salesforce ID, then the lowest id", () => {
    expect(pickBestMatch([m(1), m(5, "003B", "001B"), m(3, "003A", "001A")])?.contactId).toBe(3);
    expect(pickBestMatch([m(9), m(2)])?.contactId).toBe(2);
    expect(pickBestMatch([])).toBeNull();
  });
  it("labels and columns", () => {
    expect(sfSheetColumns(m(1, "003A", "001A"))).toEqual(["003A", "001A", "matched"]);
    expect(sfSheetColumns(m(1))).toEqual(["", "", "no Salesforce ID"]);
    expect(sfSheetColumns(null)).toEqual(["", "", "no contact"]);
    expect(matchLabel(undefined)).toBe("no contact");
  });
  it("normalises emails", () => { expect(normEmail("  A@B.com ")).toBe("a@b.com"); expect(normEmail(5)).toBe(""); });
});
