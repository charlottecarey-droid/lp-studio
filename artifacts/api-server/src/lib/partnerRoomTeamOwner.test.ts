import { describe, expect, it } from "vitest";
import { addTeamPeople, setTeamOwner, withRepDetails } from "./partnerRoomTeam";
import { buildRepNameIndex } from "./sales/rep-directory-match";

const hub = (ours: Record<string, unknown>[]) => [{ type: "room-workspace", props: { team: [{ title: "Dandy team", members: ours }, { title: "[Partner] team", members: [{ name: "Pat Partner", role: "COO" }] }] } }];
const ours = (blocks: unknown[] | null) => ((blocks as { props: { team: { members: Record<string, unknown>[] }[] } }[])[0].props.team[0].members);

describe("setTeamOwner", () => {
  it("swaps the Account owner for the sheet's owner, keeping everyone else", () => {
    const next = setTeamOwner(hub([{ name: "Faith Iacone", role: "Account owner", email: "faith@x.com" }, { name: "Sam Support", role: "Implementation" }]), { name: "Nifemi Ojutalayo", email: "Nifemi@X.com" });
    expect(ours(next)).toEqual([{ name: "Nifemi Ojutalayo", role: "Account owner", email: "nifemi@x.com" }, { name: "Sam Support", role: "Implementation" }]);
  });
  it("drops the old owner's email when the new one's isn't known", () => {
    expect(ours(setTeamOwner(hub([{ name: "Old Owner", role: "Account owner", email: "old@x.com" }]), { name: "New Owner" }))).toEqual([{ name: "New Owner", role: "Account owner" }]);
  });
  it("adds the owner first when there's no Account owner yet; no change when it already names them", () => {
    expect(ours(setTeamOwner(hub([{ name: "Sam Support", role: "Implementation" }]), { name: "Molly Reilly" }))[0]).toEqual({ name: "Molly Reilly", role: "Account owner" });
    expect(setTeamOwner(hub([{ name: "Molly Reilly", role: "Account owner" }]), { name: "molly reilly" })).toBeNull();
    expect(setTeamOwner(hub([]), { name: " " })).toBeNull();
  });
});

describe("the account owner and the Sales Reps library", () => {
  const reps = buildRepNameIndex([
    { name: "Molly Reilly", role: "Account Manager", calendlyUrl: "https://cp/molly" },
    { name: "molly  reilly", email: "Molly@X.com", phone: "555-0100", photo: "/img/molly.webp" },
    { name: "Sam Support", email: "sam@x.com" },
  ]);

  it("matches by name, case and spacing aside, and merges duplicate library records", () => {
    expect(withRepDetails({ name: " MOLLY reilly ", role: "Account owner" }, reps)).toEqual({ name: " MOLLY reilly ", role: "Account owner", email: "molly@x.com", phone: "555-0100", bookingUrl: "https://cp/molly", photoUrl: "/img/molly.webp" });
    expect(withRepDetails({ name: "Nobody Here" }, reps)).toEqual({ name: "Nobody Here" });
    expect(withRepDetails({ name: "Molly Reilly", email: "molly@login.com" }, reps).email).toBe("molly@login.com");
  });

  it("a new hub's owner arrives with their library details", () => {
    const next = addTeamPeople(hub([]), "ours", [withRepDetails({ name: "Molly Reilly", role: "Account owner" }, reps)], { first: true });
    expect(ours(next)[0]).toEqual({ name: "Molly Reilly", role: "Account owner", email: "molly@x.com", phone: "555-0100", bookingUrl: "https://cp/molly", photoUrl: "/img/molly.webp" });
  });

  it("an owner already named gets only the details still missing", () => {
    const next = setTeamOwner(hub([{ name: "Molly Reilly", role: "Account owner", phone: "typed by hand", owns: "Everything" }]), withRepDetails({ name: "Molly Reilly" }, reps));
    expect(ours(next)[0]).toEqual({ name: "Molly Reilly", role: "Account owner", phone: "typed by hand", owns: "Everything", email: "molly@x.com", bookingUrl: "https://cp/molly", photoUrl: "/img/molly.webp" });
    expect(setTeamOwner(next, withRepDetails({ name: "Molly Reilly" }, reps))).toBeNull();
  });

  it("a change of owner drops the last owner's photo, phone and booking link", () => {
    const before = hub([{ name: "Molly Reilly", role: "Account owner", email: "molly@x.com", phone: "555-0100", bookingUrl: "https://cp/molly", photoUrl: "/img/molly.webp" }]);
    expect(ours(setTeamOwner(before, withRepDetails({ name: "Sam Support" }, reps)))[0]).toEqual({ name: "Sam Support", role: "Account owner", email: "sam@x.com" });
  });
});
