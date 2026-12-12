import { describe, expect, it } from "vitest";
import { availableToOffer, balancesWithTransfers, claimCountLeaderboard, claimLeaderboard, leaderNames, dropAllPlan, parsePostInput, planPileFill, parseSendInput, parseThanks, transferForAction } from "./gift-exchange";

const summary = {
  tiers: [
    { tier: "premium" as const, allocated: 10, redeemed: 2, remaining: 8 },
    { tier: "mid" as const, allocated: 6, redeemed: 0, remaining: 6 },
    { tier: "swag" as const, allocated: 0, redeemed: 0, remaining: 0 },
  ],
};
const transfers = [
  { fromEmail: "a@x.com", toEmail: "b@x.com", tier: "premium", qty: 1 },
  { fromEmail: "B@x.com", toEmail: "A@x.com", tier: "swag", qty: 1 },
  { fromEmail: "c@x.com", toEmail: "a@x.com", tier: "premium", qty: 1 },
  { fromEmail: "c@x.com", toEmail: "d@x.com", tier: "mid", qty: 1 },
];

describe("gift exchange", () => {
  it("adds transfers to the sheet balance", () => {
    expect(balancesWithTransfers(summary, transfers, "A@x.com")).toEqual([
      { tier: "premium", allocated: 10, redeemed: 2, received: 1, given: 1, left: 8 },
      { tier: "mid", allocated: 6, redeemed: 0, received: 0, given: 0, left: 6 },
      { tier: "swag", allocated: 0, redeemed: 0, received: 1, given: 0, left: 1 },
    ]);
  });
  it("holds back gifts already promised in open offers", () => {
    const b = balancesWithTransfers(summary, [], "a@x.com");
    const offers = [{ repEmail: "a@x.com", tier: "premium", remaining: 5 }, { repEmail: "z@x.com", tier: "premium", remaining: 9 }];
    expect(availableToOffer(b, offers, "a@x.com", "premium")).toBe(3);
    expect(availableToOffer(b, offers, "a@x.com", "swag")).toBe(0);
  });
  it("validates new posts", () => {
    expect(parsePostInput({ kind: "offer", tier: "mid", qty: 3, note: "  spare  " })).toEqual({ kind: "offer", tier: "mid", qty: 3, note: "spare" });
    expect(parsePostInput({ kind: "gift", tier: "mid", qty: 3 })).toHaveProperty("error");
    expect(parsePostInput({ kind: "offer", tier: "gold", qty: 3 })).toHaveProperty("error");
    expect(parsePostInput({ kind: "request", tier: "swag", qty: 0 })).toHaveProperty("error");
    expect(parsePostInput({ kind: "request", tier: "swag", qty: 1.5 })).toHaveProperty("error");
  });
  it("works out who gives and who gets", () => {
    expect(transferForAction({ kind: "offer", repEmail: "A@x.com" }, "b@x.com")).toEqual({ from: "a@x.com", to: "b@x.com" });
    expect(transferForAction({ kind: "request", repEmail: "a@x.com" }, "B@x.com")).toEqual({ from: "b@x.com", to: "a@x.com" });
    expect(transferForAction({ kind: "offer", repEmail: "a@x.com" }, "A@x.com")).toHaveProperty("error");
  });
  it("validates a direct give", () => {
    expect(parseSendInput({ toEmail: " B@x.com ", tier: "premium", qty: 2, note: "Heartland" }, "a@x.com")).toEqual({ toEmail: "b@x.com", tier: "premium", qty: 2, note: "Heartland" });
    expect(parseSendInput({ toEmail: "A@x.com", tier: "premium", qty: 1 }, "a@x.com")).toHaveProperty("error");
    expect(parseSendInput({ toEmail: "nobody", tier: "premium", qty: 1 }, "a@x.com")).toHaveProperty("error");
    expect(parseSendInput({ toEmail: "b@x.com", tier: "premium", qty: 51 }, "a@x.com")).toHaveProperty("error");
  });
  it("validates thank-you notes", () => {
    expect(parseThanks({ giverEmail: " Nick@x.com ", message: "  Thank you!  " })).toEqual({ giverEmail: "nick@x.com", message: "Thank you!" });
    expect(parseThanks({ giverEmail: "nick@x.com", message: "   " })).toHaveProperty("error");
    expect(parseThanks({ message: "hi" })).toHaveProperty("error");
  });
  it("ranks reps by claim rate with a minimum number of pages", () => {
    const pages = new Map([["a@x.com", 10], ["b@x.com", 5], ["c@x.com", 2], ["d@x.com", 8]]);
    const orders = [..."aaaa"].map(() => ({ repEmail: "a@x.com" })).concat([..."bbb"].map(() => ({ repEmail: "b@x.com" })), [{ repEmail: "c@x.com" }, { repEmail: "c@x.com" }]);
    const alloc = new Map([["a@x.com", { email: "a@x.com", name: "Ann", allocated: { premium: 0, mid: 0, swag: 0 } }]]);
    const rows = claimLeaderboard(pages, orders, alloc, 5);
    expect(rows.map((r) => [r.name, r.claimed, r.rate])).toEqual([["b@x.com", 3, 0.6], ["Ann", 4, 0.4], ["d@x.com", 0, 0]]);
  });
  it("ranks reps by number of claims, with no page minimum", () => {
    const pages = new Map([["a@x.com", 10], ["b@x.com", 2], ["d@x.com", 8]]);
    const orders = [{ repEmail: "a@x.com" }, { repEmail: "a@x.com" }, { repEmail: "b@x.com" }, { repEmail: "b@x.com" }, { repEmail: "c@x.com" }, { repEmail: "" }];
    const rows = claimCountLeaderboard(pages, orders, undefined);
    expect(rows.map((r) => [r.email, r.claimed, r.pagesSent])).toEqual([["b@x.com", 2, 2], ["a@x.com", 2, 10], ["c@x.com", 1, 1]]);
  });
  it("fills a request from the pile, oldest first, within each giver's balance", () => {
    const offers = [
      { id: 1, repEmail: "me@x.com", remaining: 5 },
      { id: 2, repEmail: "nick@x.com", remaining: 2 },
      { id: 3, repEmail: "gone@x.com", remaining: 3 },
      { id: 4, repEmail: "nick@x.com", remaining: 4 },
      { id: 5, repEmail: "molly@x.com", remaining: 4 },
    ];
    const left = new Map([["nick@x.com", 3], ["gone@x.com", 0], ["molly@x.com", 9]]);
    expect(planPileFill(offers, "ME@x.com", 6, left)).toEqual({
      takes: [{ postId: 2, from: "nick@x.com", take: 2 }, { postId: 4, from: "nick@x.com", take: 1 }, { postId: 5, from: "molly@x.com", take: 3 }],
      exhausted: [3],
      stillNeeded: 0,
    });
    expect(planPileFill([], "me@x.com", 2, new Map())).toEqual({ takes: [], exhausted: [], stillNeeded: 2 });
  });
  it("plans dropping everything free", () => {
    const b = balancesWithTransfers(summary, [], "a@x.com");
    expect(dropAllPlan(b, [{ repEmail: "a@x.com", tier: "premium", remaining: 3 }], "a@x.com")).toEqual([{ tier: "premium", qty: 5 }, { tier: "mid", qty: 6 }]);
  });
});

describe("leaderNames", () => {
  it("prefers the Allocations tab, then the pages' rep name", () => {
    const names = leaderNames(new Map([["a@x.com", "Ann P"], ["b@x.com", "Bo"], ["c@x.com", " "]]), new Map([["a@x.com", { name: "Ann Sheet" }]]));
    expect(names.get("a@x.com")?.name).toBe("Ann Sheet");
    expect(names.get("b@x.com")?.name).toBe("Bo");
    expect(names.has("c@x.com")).toBe(false);
  });
  it("works with no sheet", () => {
    expect(leaderNames(new Map([["b@x.com", "Bo"]]), undefined).get("b@x.com")?.name).toBe("Bo");
  });
  it("feeds the boards from LP Studio claims", () => {
    const pages = new Map([["a@x.com", 5], ["b@x.com", 2]]);
    const claims = [{ repEmail: "a@x.com" }, { repEmail: "a@x.com" }, { repEmail: "b@x.com" }];
    const names = leaderNames(new Map([["a@x.com", "Ann"]]), undefined);
    expect(claimCountLeaderboard(pages, claims, names).map((r) => [r.name, r.claimed])).toEqual([["Ann", 2], ["b@x.com", 1]]);
    expect(claimLeaderboard(pages, claims, names).map((r) => [r.name, r.rate])).toEqual([["Ann", 0.4]]);
  });
});
