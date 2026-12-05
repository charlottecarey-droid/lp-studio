import { describe, expect, it } from "vitest";
import { HUB_SEARCH, HUB_VIEWS, hubNav, hubViewForSetup, hubViewFrom, isHubView, searchHub } from "./room-nav";

const label = (v: string) => hubNav().flatMap((g) => g.items).find((i) => i.key === v)?.label ?? v;
const all = () => true;

describe("the hub page's list of sections", () => {
  it("lists every section once, and names the launch files by stage", () => {
    expect(new Set(HUB_VIEWS).size).toBe(HUB_VIEWS.length);
    expect(HUB_VIEWS[0]).toBe("todo");
    expect(label("kit")).toBe("Launch kit");
    expect(hubNav("Marketing files").flatMap((g) => g.items).find((i) => i.key === "kit")?.label).toBe("Marketing files");
  });
  it("lands old tab and Settings addresses on the section that replaced them", () => {
    expect(hubViewFrom("activity")).toBe("todo");
    expect(hubViewFrom(null)).toBe("todo");
    expect(hubViewFrom("performance")).toBe("engagement");
    expect(hubViewFrom("kit")).toBe("kit");
    expect(hubViewFrom("goals")).toBe("goals");
    expect(hubViewFrom("settings")).toBe("cover");
    expect(hubViewFrom("settings", "account")).toBe("cover");
    expect(hubViewFrom("settings", "notify")).toBe("notify");
    expect(hubViewFrom("settings", "access")).toBe("access");
    expect(hubViewFrom("settings", "plan")).toBe("plan");
  });
  it("sends each setup step to where it is done", () => {
    expect(hubViewForSetup("account")).toBe("cover");
    expect(hubViewForSetup("invite")).toBe("invites");
    expect(hubViewForSetup("signup")).toBe("kit");
    expect(hubViewForSetup("notify")).toBe("notify");
  });
  it("knows a section name from anything else", () => {
    expect(isHubView("connections")).toBe(true);
    expect(isHubView("settings")).toBe(false);
    expect(isHubView(null)).toBe(false);
  });
});

describe("searching the hub's settings", () => {
  it("only points at sections that exist", () => {
    for (const e of HUB_SEARCH) expect(HUB_VIEWS).toContain(e.view);
  });
  it("finds a setting by its label or by the words a rep would use", () => {
    expect(searchHub("salesforce", all, label)[0]).toMatchObject({ view: "connections", label: "Salesforce account ID", section: "Connections" });
    expect(searchHub("logo size", all, label).map((r) => r.label)).toEqual(["Customer logo size", "Your logo size"]);
    expect(searchHub("domain", all, label)[0]).toMatchObject({ view: "access" });
    expect(searchHub("slack chan", all, label)[0]).toMatchObject({ view: "notify", label: "Slack channel" });
    expect(searchHub("archive", all, label).some((r) => r.view === "hub")).toBe(true);
  });
  it("offers the sections themselves, and nothing for an empty or unknown search", () => {
    expect(searchHub("practices", all, label)[0]).toMatchObject({ view: "practices", label: "Practices" });
    expect(searchHub("   ", all, label)).toEqual([]);
    expect(searchHub("zzzz", all, label)).toEqual([]);
  });
  it("leaves out sections this hub does not have", () => {
    expect(searchHub("salesforce", (v) => v !== "connections", label).some((r) => r.view === "connections")).toBe(false);
  });
});

describe("content brought over from the builder", () => {
  it("lists Sections and order, and finds each part by its card's name", async () => {
    const { hubNav, searchHub, HUB_VIEWS } = await import("./room-nav");
    expect(HUB_VIEWS).toContain("sections");
    const label = (v: string) => hubNav().flatMap((g) => g.items).find((i) => i.key === v)?.label ?? v;
    for (const [words, view, card] of [["onboarding", "overview", "Onboarding checklist"], ["programs", "marketing", "Programs"], ["kit items", "kit", "Kit items"], ["meeting notes", "calendar", "Meeting notes"], ["reorder", "sections", "Sections and order"]] as const) {
      const hit = searchHub(words, () => true, label)[0];
      expect([hit.view, hit.label]).toEqual([view, card]);
    }
  });
});
