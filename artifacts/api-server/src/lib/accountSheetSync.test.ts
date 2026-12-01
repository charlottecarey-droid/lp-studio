import { describe, expect, it, vi } from "vitest";

vi.mock("@workspace/db", () => ({ db: {}, salesAccountsTable: {} }));
vi.mock("./partnerRoomSheets", () => ({ roomSheetsRequest: vi.fn(), sheetProblem: vi.fn() }));

import { parseAccountSheet, planAccountSync, type ExistingAccount } from "./accountSheetSync";

const A = "001AAAAAAAAAAAAAAA";
const B = "001BBBBBBBBBBBBBBB";
const acct = (id: number, name: string, sf: string | null, owner: string | null = null): ExistingAccount => ({ id, name, displayName: null, salesforceId: sf, owner });

describe("account sheet sync", () => {
  it("reads id, name and owner columns", () => {
    const p = parseAccountSheet([["Account Name", "Account ID", "Account Owner"], ["Acme Dental", A, "Jo Smith"], ["", "", ""]]);
    expect(p?.rows).toEqual([{ row: 2, name: "Acme Dental", sfdcId: A, owner: "Jo Smith" }]);
  });
  it("matches by id, then name; updates id and owner", () => {
    const rows = parseAccountSheet([["Account Name", "Account ID", "Account Owner"], ["Acme Dental", A, "Jo"], ["Beta DSO", B, "Al"]])!.rows;
    const plan = planAccountSync(rows, [acct(1, "Acme Dental", null, "Old"), acct(2, "Other", B, "Al")]);
    expect(plan.changes).toEqual([{ accountId: 1, name: "Acme Dental", salesforceId: { from: null, to: A }, owner: { from: "Old", to: "Jo" } }]);
    expect(plan.unchanged).toBe(1);
  });
  it("reports unmatched, duplicate names and id clashes", () => {
    const rows = parseAccountSheet([["Account Name", "Account ID"], ["Ghost", A], ["Twin", B], ["Acme", B]])!.rows;
    const plan = planAccountSync(rows, [acct(1, "Twin", null), acct(2, "Twin", null), acct(3, "Acme", null)]);
    expect(plan.unmatched).toHaveLength(1);
    expect(plan.conflicts.map((c) => c.row)).toEqual([3]);
  });
});
