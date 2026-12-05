import { describe, expect, it } from "vitest";
import { parseRoomContent, roomContentInfo, setRoomProps } from "./partnerRoom";

const blocks = [
  { id: "a", type: "hero", props: {} },
  { id: "b", type: "room-workspace", props: { partnerName: "Acme", phases: [{ title: "One" }], team: [{ title: "Us", members: [] }] } },
];

describe("hub content saved from the hub page", () => {
  it("keeps only the parts it may change, and only the ones sent", () => {
    const r = parseRoomContent({ phases: [{ title: "Start", endDay: 30 }], partnerName: "Other", team: [] });
    expect(r).toEqual({ ok: true, value: { phases: [{ title: "Start", endDay: 30 }] } });
  });

  it("refuses the wrong shape, and an empty save", () => {
    expect(parseRoomContent({ phases: "x" }).ok).toBe(false);
    expect(parseRoomContent({ onboarding: [] }).ok).toBe(false);
    expect(parseRoomContent({ partnerName: "Other" }).ok).toBe(false);
    expect(parseRoomContent(null).ok).toBe(false);
  });

  it("keeps known sections once, and never hides them all", () => {
    const r = parseRoomContent({ hiddenModules: ["goals", "nope", "goals", 4], moduleOrder: ["team", "overview", "x"] });
    expect(r).toEqual({ ok: true, value: { hiddenModules: ["goals"], moduleOrder: ["team", "overview"] } });
    const all = ["overview", "practices", "goals", "plan", "marketing", "kit", "calendar", "meetings", "requests", "team", "wins"];
    expect(parseRoomContent({ hiddenModules: all }).ok).toBe(false);
  });

  it("blanks script links and drops what is not plain data", () => {
    const r = parseRoomContent({ assets: [{ title: "A", externalUrl: "javascript:alert(1)", fileUrl: "https://x.example/a.pdf", n: Number.NaN, __proto__: { bad: true } }] });
    expect(r.ok && r.value.assets).toEqual([{ title: "A", externalUrl: "", fileUrl: "https://x.example/a.pdf" }]);
  });

  it("refuses a save that is far too large", () => {
    const big = Array.from({ length: 300 }, () => ({ body: "x".repeat(19_000) }));
    expect(parseRoomContent({ assets: big }).ok).toBe(false);
  });

  it("changes only those parts on the hub block", () => {
    const r = parseRoomContent({ phases: [{ title: "Two" }] });
    const next = setRoomProps(blocks, r.ok ? r.value : {}) as typeof blocks;
    expect(next[0]).toBe(blocks[0]);
    expect(roomContentInfo(next)).toEqual({ partnerName: "Acme", phases: [{ title: "Two" }], team: [{ title: "Us", members: [] }] });
    expect(roomContentInfo([{ id: "a", type: "hero", props: {} }])).toBeNull();
  });
});
