import { describe, expect, it } from "vitest";
import { alignLeadRow } from "./sheet-rows";

const fixed: [string, string, string, string] = ["t", "Page", "slug", ""];
describe("alignLeadRow", () => {
  it("writes a header for an empty tab", () => {
    const r = alignLeadRow(null, fixed, { Gift: "A", "First name": "Bo", _hidden: "x" });
    expect(r.header).toEqual(["Timestamp", "Page", "Slug", "Variant", "Gift", "First name"]);
    expect(r.row).toEqual(["t", "Page", "slug", "", "A", "Bo"]);
    expect(r.headerChanged).toBe(true);
  });
  it("keeps values under their own columns when a form adds Size", () => {
    const header = ["Timestamp", "Page", "Slug", "Variant", "Gift", "First name", "Email"];
    const r = alignLeadRow(header, fixed, { Gift: "Jacket", Size: "L", "First name": "Bo", Email: "b@x.com" });
    expect(r.header).toEqual([...header, "Size"]);
    expect(r.row).toEqual(["t", "Page", "slug", "", "Jacket", "Bo", "b@x.com", "L"]);
    expect(r.headerChanged).toBe(true);
  });
  it("leaves blank cells for columns a form doesn't have and doesn't touch the header", () => {
    const header = ["Timestamp", "Page", "Slug", "Variant", "Gift", "Size", "Email"];
    const r = alignLeadRow(header, fixed, { Gift: "Mug", Email: "b@x.com" });
    expect(r.row).toEqual(["t", "Page", "slug", "", "Mug", "", "b@x.com"]);
    expect(r.headerChanged).toBe(false);
  });
});

import { looksLikeHeaderRow, parseRememberedHeader, planLeadRow } from "./sheet-rows";

describe("header row repair", () => {
  const fixed: [string, string, string, string] = ["2026-12-12T00:00:00.000Z", "Page", "gift-x", ""];
  const header = ["Timestamp", "Page", "Slug", "Variant", "Gift", "Rep email"];

  it("tells a header from a misplaced claim", () => {
    expect(looksLikeHeaderRow(header)).toBe(true);
    expect(looksLikeHeaderRow(["", "", "Yeti Mug", "Renee", "renee@cook.com"])).toBe(false);
    expect(looksLikeHeaderRow(["2026-12-01T20:35:42.503Z", "Holiday Gift"])).toBe(false);
    expect(looksLikeHeaderRow(["", " "])).toBe(false);
    expect(looksLikeHeaderRow(null)).toBe(false);
  });

  it("keeps a good header and files the row under it", () => {
    const p = planLeadRow(header, null, fixed, { Gift: "Hoodie", "Rep email": "r@x.com" });
    expect(p.action).toBe("keep");
    expect(p.row).toEqual(["2026-12-12T00:00:00.000Z", "Page", "gift-x", "", "Hoodie", "r@x.com"]);
  });

  it("inserts the remembered header back when row 1 holds a claim", () => {
    const p = planLeadRow(["", "", "Yeti", "renee@cook.com"], header, fixed, { Gift: "Hoodie", "Rep email": "r@x.com", Size: "M" });
    expect(p.action).toBe("insert");
    expect(p.header).toEqual([...header, "Size"]);
    expect(p.row).toEqual(["2026-12-12T00:00:00.000Z", "Page", "gift-x", "", "Hoodie", "r@x.com", "M"]);
  });

  it("writes the header into a blank row 1, rebuilt from this lead when nothing is remembered", () => {
    const p = planLeadRow([], null, fixed, { Gift: "Hoodie" });
    expect(p.action).toBe("write");
    expect(p.header).toEqual(["Timestamp", "Page", "Slug", "Variant", "Gift"]);
  });

  it("reads the remembered header safely", () => {
    expect(parseRememberedHeader(JSON.stringify(header))).toEqual(header);
    expect(parseRememberedHeader("nope")).toBeNull();
    expect(parseRememberedHeader("[1,2]")).toBeNull();
    expect(parseRememberedHeader(undefined)).toBeNull();
  });
});

describe("alignLeadRow: the sheet's own header", () => {
  it("matches columns by name whatever their case, spacing or order, and adds no duplicates", () => {
    const header = ["Timestamp", "Page", "Slug", "Notes (ours)", "GIFT", "first name", "Email", "Variant"];
    const r = alignLeadRow(header, fixed, { Gift: "Mug", "First name": "Bo", Email: "b@x.com" });
    expect(r.headerChanged).toBe(false);
    expect(r.header).toEqual(header);
    expect(r.row).toEqual(["t", "Page", "slug", "", "Mug", "Bo", "b@x.com", ""]);
  });
});

describe("rows above or instead of the header", () => {
  const fixed: [string, string, string, string] = ["2026-12-12T00:00:00.000Z", "Page", "gift-x", ""];
  const header = ["Timestamp", "Page", "Slug", "Variant", "Gift", "Rep email"];

  it("doesn't take a title row for the header: the remembered header goes in above it", () => {
    const p = planLeadRow(["Holiday gift claims - vendor copy"], header, fixed, { Gift: "Hoodie", "Rep email": "r@x.com" });
    expect(p.action).toBe("insert");
    expect(p.header).toEqual(header);
    expect(p.row).toEqual(["2026-12-12T00:00:00.000Z", "Page", "gift-x", "", "Hoodie", "r@x.com"]);
  });

  it("adds a fixed column back on the right when it was renamed, instead of dropping its value", () => {
    const p = planLeadRow(["Claimed at", "Page", "Slug", "Variant", "Gift"], null, fixed, { Gift: "Hoodie" });
    expect(p.action).toBe("write");
    expect(p.header).toEqual(["Claimed at", "Page", "Slug", "Variant", "Gift", "Timestamp"]);
    expect(p.row).toEqual(["", "Page", "gift-x", "", "Hoodie", "2026-12-12T00:00:00.000Z"]);
  });

  it("doesn't force back an empty Variant column someone removed", () => {
    const p = planLeadRow(["Timestamp", "Page", "Slug", "Gift"], null, fixed, { Gift: "Hoodie" });
    expect(p.action).toBe("keep");
  });
});
