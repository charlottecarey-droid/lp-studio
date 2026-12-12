import { describe, expect, it } from "vitest";
import { csvCell, giftClaimsCsv } from "./giftClaimsCsv";

describe("csvCell", () => {
  it("quotes commas, quotes and newlines", () => {
    expect(csvCell('12 Main St, "Apt 4"')).toBe('"12 Main St, ""Apt 4"""');
    expect(csvCell("a\nb")).toBe('"a\nb"');
  });
  it("defuses formulas but keeps phone numbers and negatives", () => {
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("+1 555 0100")).toBe("+1 555 0100");
    expect(csvCell("-3")).toBe("-3");
  });
  it("blanks null", () => { expect(csvCell(null)).toBe(""); });
  it("defuses formulas that start like a number, or with a tab", () => {
    expect(csvCell("-1+cmd|' /C calc'!A0")).toBe("'-1+cmd|' /C calc'!A0");
    expect(csvCell("+1+HYPERLINK(1)")).toBe("'+1+HYPERLINK(1)");
    expect(csvCell("\t=1+1")).toBe("'\t=1+1");
    expect(csvCell("+1 (555) 010-0100")).toBe("+1 (555) 010-0100");
    expect(csvCell("-3.5")).toBe("-3.5");
  });
});

describe("giftClaimsCsv", () => {
  it("lays claims out like the orders tab, oldest first, fields in first-seen order", () => {
    const csv = giftClaimsCsv([
      { leadId: 2, submittedAt: new Date("2026-12-02T00:00:00Z"), pageTitle: "P2", pageSlug: "gift-b", variantName: "", fields: { Gift: "Hoodie", Size: "M", "Rep Email": "r@x.com", _hp: "x" }, sf: ["003", "001", "Contact"] },
      { leadId: 1, submittedAt: new Date("2026-12-01T00:00:00Z"), pageTitle: "P1", pageSlug: "gift-a", variantName: "Control", fields: { Gift: "AirPods", "Rep Email": "r@x.com" } },
    ]);
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe("Timestamp,Page,Slug,Variant,Gift,Rep Email,Size,Salesforce Contact ID,Salesforce Account ID,Salesforce match,LP Studio lead ID");
    expect(lines[1]).toBe("2026-12-01T00:00:00.000Z,P1,gift-a,Control,AirPods,r@x.com,,,,,1");
    expect(lines[2]).toBe("2026-12-02T00:00:00.000Z,P2,gift-b,,Hoodie,r@x.com,M,003,001,Contact,2");
  });
  it("is just the header with no claims", () => {
    expect(giftClaimsCsv([]).split("\r\n")[0]).toMatch(/^Timestamp,Page,Slug,Variant,Salesforce Contact ID/);
  });
});

import { claimAsLeadRow, claimsMissingFromTab } from "./giftClaimsCsv";

describe("claimsMissingFromTab", () => {
  const c = (slug: string, at = "2026-12-01T00:00:00Z") => ({ leadId: 1, submittedAt: new Date(at), pageTitle: "P", pageSlug: slug, variantName: "", fields: { Gift: "G" }, sf: ["003", "001", "matched"] as const });
  it("checks each claim on a page claimed more than once (a shared gift link) by its timestamp", () => {
    const tab = [["2026-12-02T00:00:00.000Z", "Shared", "mb2-gift"]];
    const claims = [c("mb2-gift", "2026-12-02T00:00:00Z"), c("mb2-gift", "2026-12-03T00:00:00Z"), c("mb2-gift", "2026-12-04T00:00:00Z")];
    expect(claimsMissingFromTab(claims, tab).map((x) => x.submittedAt.toISOString())).toEqual(["2026-12-03T00:00:00.000Z", "2026-12-04T00:00:00.000Z"]);
  });
  it("finds claims whose page slug is nowhere on the tab, even with no header and drifted columns", () => {
    const tab = [["", "", "", "gift-a"], ["t", "p", "gift-b"]];
    expect(claimsMissingFromTab([c("gift-a"), c("gift-b"), c("gift-c")], tab).map((x) => x.pageSlug)).toEqual(["gift-c"]);
  });
  it("turns a claim into the row the live writer would add", () => {
    expect(claimAsLeadRow(c("gift-a")).fields).toEqual({ Gift: "G", "Salesforce Contact ID": "003", "Salesforce Account ID": "001", "Salesforce match": "matched" });
  });
});
