import { describe, expect, it } from "vitest";
import { hubNextStep, filterHubs, hubFlags, hubLandingTab, needsLine, sortHubRows, sortHubs, type HubRow } from "./sales-partner-hubs-shared";

const hub = (o: Partial<HubRow>): HubRow => ({ pageId: 1, title: "A Partner Workspace", name: "A", slug: "a-hub", status: "draft", url: "", account: null, day: null, waitingOnCustomer: 0, waitingOnUs: 0, views30: 0, people30: 0, lastVisitAt: null, mine: false, test: false, updatedAt: "2026-11-01T00:00:00.000Z", ...o });

describe("partner workspaces table", () => {
  const hubs = [
    hub({ pageId: 1, name: "Old other", updatedAt: "2026-11-01T00:00:00.000Z" }),
    hub({ pageId: 2, name: "New other", updatedAt: "2026-11-10T00:00:00.000Z" }),
    hub({ pageId: 3, name: "Mine", mine: true, updatedAt: "2026-10-01T00:00:00.000Z", account: { id: 9, name: "MB2 Dental", owner: "Sam Lee" } }),
    hub({ pageId: 4, name: "Ladd", mine: true, test: true, updatedAt: "2026-11-16T00:00:00.000Z" }),
  ];
  it("puts the rep's own hubs first, newest next, test hubs last", () => {
    expect(sortHubs(hubs).map((h) => h.pageId)).toEqual([3, 2, 1, 4]);
  });
  it("filters to mine and by a search over hub, account and owner", () => {
    expect(filterHubs(hubs, { scope: "mine", q: "" }).map((h) => h.pageId)).toEqual([3, 4]);
    expect(filterHubs(hubs, { scope: "all", q: "mb2" }).map((h) => h.pageId)).toEqual([3]);
    expect(filterHubs(hubs, { scope: "all", q: " SAM " }).map((h) => h.pageId)).toEqual([3]);
    expect(filterHubs(hubs, { scope: "all", q: "nothing" })).toEqual([]);
  });
});

describe("what a hub needs, and when it is going quiet", () => {
  const NOW = new Date("2026-11-21T12:00:00Z");
  it("opens on what needs the rep", () => {
    expect(hubLandingTab({ needs: { access: 0, marketing: 2, requests: 0, minutes: 1 } })).toBe("activity");
    expect(hubLandingTab({ needs: { access: 0, marketing: 0, requests: 0, minutes: 1 } })).toBe("calendar");
    expect(hubLandingTab({ needs: { access: 0, marketing: 0, requests: 0, minutes: 0 } })).toBe("performance");
    expect(hubLandingTab({})).toBe("performance");
  });
  it("says what is waiting in words", () => {
    expect(needsLine({ access: 1, marketing: 3, requests: 0, minutes: 0 })).toBe("1 person asking for access · 3 programs to send to marketing");
    expect(needsLine(undefined)).toBe("");
  });
  it("flags a live hub nobody visits or with no practices, never a draft or a test hub", () => {
    const live = { status: "live" as const, test: false, practices: { total: 40, live: 3 } };
    expect(hubFlags({ ...live, lastVisitAt: "2026-11-20T12:00:00Z" }, NOW)).toEqual([]);
    expect(hubFlags({ ...live, lastVisitAt: "2026-11-01T12:00:00Z" }, NOW)).toEqual(["No visit in 20 days"]);
    expect(hubFlags({ ...live, lastVisitAt: null, practices: null }, NOW)).toEqual(["Never visited", "No practices loaded"]);
    expect(hubFlags({ ...live, status: "draft", lastVisitAt: null }, NOW)).toEqual([]);
    expect(hubFlags({ ...live, test: true, lastVisitAt: null }, NOW)).toEqual([]);
    expect(hubFlags({ ...live, archived: true, lastVisitAt: null }, NOW)).toEqual([]);
  });
});

describe("sorting the hubs list", () => {
  const h = (over: Partial<HubRow>) => ({ name: "A", status: "live", stage: "rollout", day: 10, waitingOnCustomer: 0, waitingOnUs: 0, views30: 0, lastVisitAt: null, ...over }) as HubRow;
  const rows = [h({ name: "Birch", waitingOnUs: 1, day: 64, lastVisitAt: "2026-11-01T00:00:00Z" }), h({ name: "Acme", waitingOnUs: 5, day: 21, lastVisitAt: "2026-11-20T00:00:00Z" }), h({ name: "Cedar", status: "draft", day: null, waitingOnCustomer: 19 })];
  it("leaves the list as it came when no column is picked", () => {
    expect(sortHubRows(rows, null)).toBe(rows);
  });
  it("sorts by a column, either way", () => {
    expect(sortHubRows(rows, { key: "name", desc: false }).map((r) => r.name)).toEqual(["Acme", "Birch", "Cedar"]);
    expect(sortHubRows(rows, { key: "waitingOnUs", desc: true }).map((r) => r.name)).toEqual(["Acme", "Birch", "Cedar"]);
    expect(sortHubRows(rows, { key: "lastVisitAt", desc: true }).map((r) => r.name)).toEqual(["Acme", "Birch", "Cedar"]);
    expect(sortHubRows(rows, { key: "stage", desc: false }).map((r) => r.name)).toEqual(["Cedar", "Acme", "Birch"]);
  });
  it("does not count what is waiting on a customer who cannot open the hub yet", () => {
    expect(sortHubRows(rows, { key: "waitingOnCustomer", desc: true }).at(-1)?.name).toBe("Cedar");
  });
});

describe("hubNextStep", () => {
  const base = { status: "live" as const, setup: { state: "shared" as const, left: 0, total: 8 }, stagePrompt: false, waitingOnUs: 0, needs: { access: 0, marketing: 0, requests: 0, minutes: 0 }, lastVisitAt: new Date().toISOString(), practices: { total: 10, live: 2 }, test: false, archived: false };

  it("puts what is waiting on the team first", () => {
    expect(hubNextStep({ ...base, waitingOnUs: 4, needs: { access: 0, marketing: 4, requests: 0, minutes: 0 }, stagePrompt: true })).toEqual({ text: "4 programs to send to marketing", tone: "act" });
  });

  it("then the stage, setup, and signs it is going quiet", () => {
    expect(hubNextStep({ ...base, stagePrompt: true, setup: { state: "setup", left: 3, total: 8 } })?.text).toBe("Ready to move to expansion");
    expect(hubNextStep({ ...base, setup: { state: "setup", left: 1, total: 8 } })).toEqual({ text: "1 setup step left", tone: "note" });
    expect(hubNextStep({ ...base, lastVisitAt: null, practices: null })?.text).toBe("Never visited · No practices loaded");
    expect(hubNextStep({ ...base, status: "draft", setup: { state: "ready", left: 0, total: 8 } })?.text).toBe("Ready to publish");
  });

  it("says nothing when the hub is fine", () => {
    expect(hubNextStep(base)).toBeNull();
    expect(hubNextStep({ ...base, archived: true, waitingOnUs: 2 })).toBeNull();
  });
});
