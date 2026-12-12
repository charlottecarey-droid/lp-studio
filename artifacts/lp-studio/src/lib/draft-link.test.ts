import { describe, expect, it } from "vitest";
import { removeLink, setLink } from "./draft-link";

const A = "https://x.com/p/aaa";
const B = "https://x.com/p/bbb";
const body = `Hi Ada,\n\nProblem.\n\nProof.\n\nI put together a quick look for Acme:\n\n${A}\n\nWorth a quick call?\n\nBest,\nSam`;
const bare = "Hi Ada,\n\nProblem.\n\nProof.\n\nWorth a quick call?\n\nBest,\nSam";

describe("draft email page link", () => {
  it("removes the link together with its lead-in", () => {
    expect(removeLink(body, A)).toBe(bare);
  });
  it("removes an inline link without touching the sentence around it", () => {
    expect(removeLink(`See ${A} for more.\n\nBest,`, A)).toBe("See  for more.\n\nBest,");
  });
  it("switches one page link for another in place", () => {
    expect(setLink(body, A, B, "x")).toBe(body.replace(A, B));
  });
  it("adds a link back ahead of the closing question", () => {
    expect(setLink(bare, null, A, "I put together a quick look for Acme:")).toBe(body);
  });
  it("adds a link above the sign-off when there is no closing question", () => {
    expect(setLink("Hi,\n\nProof.\n\nBest,\nSam", null, A, "Here:")).toBe(`Hi,\n\nProof.\n\nHere:\n\n${A}\n\nBest,\nSam`);
  });
});
