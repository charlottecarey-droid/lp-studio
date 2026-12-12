import { describe, expect, it, vi } from "vitest";

vi.mock("@workspace/db", () => ({ db: {}, salesResearchCacheTable: {} }));

import { formatQualifiedFacts, latestPossible, parseDigest, qualifyFacts, type ResearchFact } from "./draftResearch";

const NOW = new Date("2026-12-12T12:00:00Z"); // 6-month cutoff = 2026-06-12
const f = (over: Partial<ResearchFact>): ResearchFact => ({ fact: "x", date: null, about: "person", kind: "event", source: null, relevance: 3, ...over });

describe("research digest", () => {
  it("parses the model's JSON and drops malformed pieces", () => {
    const d = parseDigest('```json\n{"currentTitle":"VP Strategy","facts":[{"fact":"Spoke at DSO Summit","date":"2026-10-03","about":"person","kind":"event","source":"https://x.com/a","relevance":3},{"fact":"","date":"2026"},{"fact":"Has 400 clinics","date":"sometime","about":"company","kind":"context","source":"not a url","relevance":9}]}\n```');
    expect(d?.currentTitle).toBe("VP Strategy");
    expect(d?.facts).toHaveLength(2);
    expect(d?.facts[1]).toMatchObject({ date: null, source: null, relevance: 1, kind: "context", about: "company" });
    expect(parseDigest("not json")).toBeNull();
    expect(parseDigest('{"nope":1}')).toBeNull();
  });

  it("reads a partial date as the latest moment it could mean", () => {
    expect(latestPossible("2026-06")?.toISOString().slice(0, 10)).toBe("2026-06-30");
    expect(latestPossible("2026")?.toISOString().slice(0, 10)).toBe("2026-12-31");
    expect(latestPossible(null)).toBeNull();
  });

  it("lets only dated, in-window events through as news", () => {
    const q = qualifyFacts([
      f({ fact: "recent", date: "2026-10-03" }),
      f({ fact: "same month as cutoff", date: "2026-06" }),
      f({ fact: "too old", date: "2026-05-30" }),
      f({ fact: "undated", date: null }),
      f({ fact: "year only", date: "2026" }),
      f({ fact: "future", date: "2027-03-01" }),
    ], NOW);
    expect(q.news.map((x) => x.fact)).toEqual(["recent", "same month as cutoff"]);
    expect(q.dropped).toBe(4);
  });

  it("keeps durable context at any age but drops trivia", () => {
    const q = qualifyFacts([
      f({ fact: "400 clinics in 3 provinces", kind: "context", about: "company", relevance: 2 }),
      f({ fact: "started role", kind: "context", date: "2026-06", relevance: 3 }),
      f({ fact: "likes hockey", kind: "context", relevance: 1 }),
    ], NOW);
    expect(q.context.map((x) => x.fact)).toEqual(["started role", "400 clinics in 3 provinces"]);
    expect(q.dropped).toBe(1);
  });

  it("tells the writer plainly when there is nothing usable", () => {
    expect(formatQualifiedFacts({ news: [], context: [], dropped: 3 })).toContain("No usable research");
    const txt = formatQualifiedFacts(qualifyFacts([f({ fact: "Spoke at DSO Summit", date: "2026-10-03", source: "https://x.com/a" })], NOW));
    expect(txt).toContain("[2026-10-03] (person, directly relevant to their role) Spoke at DSO Summit — source: https://x.com/a");
    expect(txt).toContain("USE YOUR JUDGMENT");
  });
});
