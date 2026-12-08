import { describe, expect, it } from "vitest";
import { isClosedWon, statusForStage } from "./account-status";
import { mergedAccountFields } from "./account-merge";

describe("Closed - Won accounts are customers", () => {
  it("recognises the stage however it is written", () => {
    for (const s of ["Closed - Won", "Closed Won", "closed-won", " CLOSED – WON "]) expect(isClosedWon(s)).toBe(true);
    for (const s of ["Closed - Lost", "Opportunity", "", null, undefined]) expect(isClosedWon(s)).toBe(false);
  });
  it("makes the status customer only when won", () => {
    expect(statusForStage("Closed - Won", "prospect")).toBe("customer");
    expect(statusForStage("Engaged", "qualified")).toBe("qualified");
  });
  it("a merge that brings in a won stage makes the account a customer", () => {
    const base = { id: 1, name: "A", status: "prospect", abmStage: null } as unknown as Parameters<typeof mergedAccountFields>[0];
    const out = mergedAccountFields(base, [{ ...base, id: 2, abmStage: "Closed - Won" } as typeof base]);
    expect(out.abmStage).toBe("Closed - Won");
    expect(out.status).toBe("customer");
  });
});
