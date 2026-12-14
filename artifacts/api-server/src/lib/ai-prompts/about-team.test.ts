import { describe, it, expect } from "vitest";
import {
  ABOUT_TEAM_SCHEMA_LINE,
  buildAboutTeamSection,
  enforceRealAboutTeamMembers,
  mentionsAboutOrTeam,
} from "./about-team";

const saved = [
  { name: "Dana Reyes", role: "Editor", email: "dana@example.com", photo: "https://cdn.example.com/dana.jpg" },
];

describe("about-team prompt pieces", () => {
  it("advertises the block with the real-people rule", () => {
    expect(ABOUT_TEAM_SCHEMA_LINE.startsWith('- "about-team":')).toBe(true);
    expect(ABOUT_TEAM_SCHEMA_LINE).toContain("never invent a person");
  });

  it("lists saved people, or says there are none", () => {
    expect(buildAboutTeamSection(saved)).toContain("Name: Dana Reyes | Role: Editor");
    expect(buildAboutTeamSection([])).toContain("(none saved)");
  });

  it("detects about / team requests", () => {
    expect(mentionsAboutOrTeam("make an about us page")).toBe(true);
    expect(mentionsAboutOrTeam("a page for our denture offer")).toBe(false);
  });
});

describe("enforceRealAboutTeamMembers", () => {
  it("keeps saved people with their saved details and removes invented ones", () => {
    const blocks = [
      {
        type: "about-team",
        props: {
          members: [
            { name: "dana reyes", role: "Chief Visionary", photo: "https://stock.example.com/x.jpg", bio: "Writes." },
            { name: "Elena Marsh", role: "Founder & CEO", photo: "https://stock.example.com/y.jpg" },
          ],
        },
      },
    ];
    const out = enforceRealAboutTeamMembers(blocks, saved, "make an about us page");
    expect(out).toEqual({ removed: 1, emptied: 0 });
    expect(blocks[0].props.members).toEqual([
      { name: "Dana Reyes", role: "Editor", email: "dana@example.com", photo: "https://cdn.example.com/dana.jpg", bio: "Writes." },
    ]);
  });

  it("keeps a person the request names, without a photo", () => {
    const blocks = [
      { type: "about-team", props: { members: [{ name: "Joe Lynch", role: "Host", photo: "https://stock.example.com/z.jpg" }] } },
    ];
    enforceRealAboutTeamMembers(blocks, [], "About page. Our host is Joe Lynch.");
    expect(blocks[0].props.members).toEqual([{ name: "Joe Lynch", role: "Host", photo: "" }]);
  });

  it("keeps the block but empties it when nobody is real", () => {
    const blocks = [
      { type: "about-team", props: { headline: "The people behind it", members: [{ name: "Priya Nair" }, { name: "Marcus" }] } },
      { type: "benefits-grid", props: { members: [{ name: "untouched" }] } },
    ];
    const out = enforceRealAboutTeamMembers(blocks, [], "about us page, mention marcus");
    expect(out).toEqual({ removed: 2, emptied: 1 });
    expect(blocks[0].props.members).toEqual([]);
    expect(blocks[0].props.headline).toBe("The people behind it");
    expect(blocks[1].props.members).toHaveLength(1);
  });
});
