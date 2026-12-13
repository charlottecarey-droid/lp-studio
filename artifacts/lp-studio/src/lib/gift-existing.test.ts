import { describe, expect, it } from "vitest";
import { existingLine } from "./gift-existing";

describe("already has a gift", () => {
  it("says what they claimed", () => {
    expect(existingLine({ email: "a@x.com", madeBy: "sheet", claimed: true, gift: "Yeti Mug" })).toBe("already claimed Yeti Mug");
    expect(existingLine({ email: "a@x.com", madeBy: "", claimed: true, gift: "" })).toBe("already claimed a gift");
  });
  it("says where an unclaimed page came from", () => {
    expect(existingLine({ email: "a@x.com", madeBy: "sheet", claimed: false, gift: "", createdAt: "2026-12-12T18:00:00.000Z" })).toMatch(/^page made .*12.* from the reps' sheet, not claimed yet$/);
    expect(existingLine({ email: "a@x.com", madeBy: "wizard", claimed: false, gift: "" })).toBe("page made in the wizard, not claimed yet");
    expect(existingLine({ email: "a@x.com", madeBy: "", claimed: false, gift: "", createdAt: "nonsense" })).toBe("page made, not claimed yet");
  });
});
