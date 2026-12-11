import { describe, expect, it } from "vitest";
import { hubTeamContacts } from "./partnerRoomTeam";

const blocks = [{ type: "room-workspace", props: { team: [
  { title: "Dandy", members: [{ name: "John", role: "Partnerships", email: "john@meetdandy.com" }] },
  { title: "GE", members: [
    { name: "Karan Shetty", role: "VP Ops", email: "Karan.Shetty@ge.com" },
    { name: "Hidden", email: "h@ge.com", hidden: true },
    { name: "No email" },
    { name: "Karan again", email: "karan.shetty@ge.com" },
  ] },
] } }];

describe("hubTeamContacts", () => {
  it("lists only hub team people with an email, skipping own company, hidden and duplicates", () => {
    const out = hubTeamContacts(blocks, [{ name: "Karan S", title: "x", email: "karan.shetty@ge.com", level: "vp" }, { name: "Other", title: "", email: "o@ge.com", level: "" }], "meetdandy.com");
    expect(out).toEqual([{ name: "Karan Shetty", title: "VP Ops", email: "karan.shetty@ge.com", level: "vp" }]);
  });
});
