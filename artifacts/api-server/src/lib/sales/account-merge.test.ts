/**
 * Duplicate detection + merge field rules — pure-function tests.
 */
import { describe, it, expect } from "vitest";
import {
  findDuplicateGroups,
  mergedAccountFields,
  pickPrimary,
  hasSalesforceConflict,
  type MergeAccount,
} from "./account-merge";

let nextId = 1;
function acct(over: Partial<MergeAccount> & { name: string }): MergeAccount {
  return {
    id: nextId++, displayName: null, salesforceId: null, domain: null, owner: null,
    industry: null, segment: null, parentAccountId: null, status: "prospect",
    abmTier: null, abmStage: null, practiceSegment: null, numLocations: null,
    msaSigned: null, enterprisePilot: null, dsoSize: null, privateEquityFirm: null,
    address: null, city: null, state: null, zip: null, country: null, notes: null,
    accountTeam: {}, metadata: {}, createdAt: "2026-01-01T00:00:00Z", contactCount: 0,
    ...over,
  };
}

describe("findDuplicateGroups", () => {
  it("groups accounts whose names differ only by decoration", () => {
    const a = acct({ name: "Pure Smiles - HQ" });
    const b = acct({ name: "Pure Smiles, LLC" });
    const c = acct({ name: "Bright Dental" });
    const groups = findDuplicateGroups([a, b, c]);
    expect(groups).toHaveLength(1);
    expect(groups[0].accountIds).toEqual([a.id, b.id]);
    expect(groups[0].reasons).toEqual(["name"]);
  });

  it("matches on the display name too", () => {
    const a = acct({ name: "PS Holdings 4411", displayName: "Pure Smiles" });
    const b = acct({ name: "Pure Smiles" });
    expect(findDuplicateGroups([a, b])).toHaveLength(1);
  });

  it("groups by website, ignoring scheme and www", () => {
    const a = acct({ name: "Pure Smiles", domain: "https://www.puresmiles.com/" });
    const b = acct({ name: "puresmiles.com", domain: "puresmiles.com" });
    const [g] = findDuplicateGroups([a, b]);
    expect(g.reasons).toEqual(["website"]);
  });

  it("never groups on a shared mail provider", () => {
    const a = acct({ name: "gmail.com", domain: "gmail.com", id: 9001 });
    const b = acct({ name: "Dr. Lee", domain: "gmail.com" });
    expect(findDuplicateGroups([a, b])).toHaveLength(0);
  });

  it("treats 15- and 18-character Salesforce ids as the same record", () => {
    const a = acct({ name: "A Corp", salesforceId: "001ABCDEFGHIJKL" });
    const b = acct({ name: "Different Name", salesforceId: "001ABCDEFGHIJKLMNO" });
    const [g] = findDuplicateGroups([a, b]);
    expect(g.reasons).toEqual(["salesforce"]);
  });

  it("doesn't group two Salesforce accounts that only share a website", () => {
    const a = acct({ name: "Pure Smiles Austin", domain: "puresmiles.com", salesforceId: "001AAAAAAAAAAAA" });
    const b = acct({ name: "Pure Smiles Dallas", domain: "puresmiles.com", salesforceId: "001BBBBBBBBBBBB" });
    expect(findDuplicateGroups([a, b])).toHaveLength(0);
  });

  it("doesn't group a parent with its child", () => {
    const parent = acct({ name: "Pure Smiles" });
    const child = acct({ name: "Pure Smiles", parentAccountId: parent.id });
    expect(findDuplicateGroups([parent, child])).toHaveLength(0);
  });

  it("respects a dismissal recorded on either account", () => {
    const a = acct({ name: "Pure Smiles" });
    const b = acct({ name: "Pure Smiles", metadata: { notDuplicateOf: [a.id] } });
    expect(findDuplicateGroups([a, b])).toHaveLength(0);
  });

  it("skips the importers' catch-all accounts", () => {
    const a = acct({ name: "Marketo Imported (Unlinked)" });
    const b = acct({ name: "Marketo Imported (Unlinked)" });
    expect(findDuplicateGroups([a, b])).toHaveLength(0);
  });

  it("suggests keeping the Salesforce-linked account, then the one with most contacts", () => {
    const plain = acct({ name: "Pure Smiles", contactCount: 12 });
    const linked = acct({ name: "Pure Smiles", salesforceId: "001AAAAAAAAAAAA", contactCount: 1 });
    expect(findDuplicateGroups([plain, linked])[0].suggestedPrimaryId).toBe(linked.id);

    const few = acct({ name: "Bright", contactCount: 1 });
    const many = acct({ name: "Bright", contactCount: 5 });
    expect(pickPrimary([few, many]).id).toBe(many.id);
  });

  it("lists Salesforce and name matches ahead of website-only ones", () => {
    const w1 = acct({ name: "Alpha", domain: "shared.io" });
    const w2 = acct({ name: "Beta", domain: "shared.io" });
    const n1 = acct({ name: "Gamma" });
    const n2 = acct({ name: "Gamma Inc" });
    const groups = findDuplicateGroups([w1, w2, n1, n2]);
    expect(groups.map((g) => g.reasons[0])).toEqual(["name", "website"]);
  });
});

describe("mergedAccountFields", () => {
  it("keeps the kept account's values and fills only its blanks", () => {
    const primary = acct({ name: "Pure Smiles", owner: "Eric", domain: null });
    const other = acct({ name: "Pure Smiles LLC", owner: "Someone Else", domain: "puresmiles.com", industry: "Dental" });
    const out = mergedAccountFields(primary, [other]);
    expect(out.owner).toBeUndefined();
    expect(out.domain).toBe("puresmiles.com");
    expect(out.industry).toBe("Dental");
    expect(out.name).toBeUndefined();
  });

  it("takes over a Salesforce id when the kept account has none", () => {
    const primary = acct({ name: "Pure Smiles" });
    const other = acct({ name: "Pure Smiles", salesforceId: "001AAAAAAAAAAAA" });
    const out = mergedAccountFields(primary, [other]);
    expect(out.salesforceId).toBe("001AAAAAAAAAAAA");
    expect((out.metadata as Record<string, unknown> | undefined)?.mergedSalesforceIds).toBeUndefined();
  });

  it("remembers a Salesforce id that loses out", () => {
    const primary = acct({ name: "Pure Smiles", salesforceId: "001AAAAAAAAAAAA" });
    const other = acct({ name: "Pure Smiles", salesforceId: "001BBBBBBBBBBBB" });
    expect(hasSalesforceConflict([primary, other])).toBe(true);
    const out = mergedAccountFields(primary, [other]);
    expect(out.salesforceId).toBeUndefined();
    expect((out.metadata as Record<string, unknown>).mergedSalesforceIds).toEqual(["001BBBBBBBBBBBB"]);
  });

  it("joins notes without repeating identical ones", () => {
    const primary = acct({ name: "A", notes: "Met at the show" });
    const out = mergedAccountFields(primary, [acct({ name: "A", notes: "Met at the show" }), acct({ name: "A", notes: "Wants a pilot" })]);
    expect(out.notes).toBe("Met at the show\n\nWants a pilot");
  });

  it("combines account teams, one entry per person", () => {
    const primary = acct({ name: "A", accountTeam: { members: [{ name: "Eric Y", email: "eric@x.com", source: "manual" }] } });
    const other = acct({ name: "A", accountTeam: { members: [
      { name: "Eric Yapalater", email: "ERIC@x.com", source: "salesforce" },
      { name: "Dana", source: "manual" },
    ] } });
    const out = mergedAccountFields(primary, [other]);
    expect(out.accountTeam?.members?.map((m) => m.name)).toEqual(["Eric Y", "Dana"]);
  });

  it("never leaves the kept account pointing at a merged-away parent", () => {
    const other = acct({ name: "A" });
    const primary = acct({ name: "A" });
    const third = acct({ name: "A", parentAccountId: other.id });
    expect(mergedAccountFields(primary, [other, third]).parentAccountId).toBeUndefined();
  });

  it("changes nothing when there is nothing to take", () => {
    const primary = acct({ name: "A", owner: "Eric" });
    expect(mergedAccountFields(primary, [acct({ name: "A" })])).toEqual({});
  });

  it("drops dismissals that point at accounts being merged away", () => {
    const other = acct({ name: "A" });
    const primary = acct({ name: "A", metadata: { notDuplicateOf: [other.id, 777] } });
    const out = mergedAccountFields(primary, [other]);
    expect((out.metadata as Record<string, unknown>).notDuplicateOf).toEqual([777]);
  });
});
