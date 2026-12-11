import { describe, expect, it } from "vitest";
import { parseCustomerWaves, roomCustomerWaves, setRoomCustomerWaves } from "./partnerRoom";

describe("customer waves", () => {
  it("cleans the list: trimmed, no blanks, no repeats (any case)", () => {
    expect(parseCustomerWaves([" Pilot ", "pilot", "", 4, "__none"])).toEqual(["Pilot", "__none"]);
    expect(parseCustomerWaves("nope")).toEqual([]);
  });
  it("saves on the workspace block only, and reads back", () => {
    const blocks = [{ type: "hero", props: {} }, { type: "room-workspace", props: { partnerName: "GE" } }];
    const next = setRoomCustomerWaves(blocks, ["Pilot"])!;
    expect(roomCustomerWaves(next)).toEqual(["Pilot"]);
    expect((next[1] as { props: { partnerName: string } }).props.partnerName).toBe("GE");
    expect(next[0]).toBe(blocks[0]);
    expect(roomCustomerWaves(blocks)).toEqual([]);
    expect(setRoomCustomerWaves([{ type: "hero" }], ["Pilot"])).toBeNull();
  });
});
