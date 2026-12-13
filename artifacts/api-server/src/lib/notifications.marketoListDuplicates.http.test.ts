/**
 * syncLinksToMarketoStaticList when Marketo holds a person more than once:
 * createOrUpdate by email is refused for them ("Multiple lead match lookup
 * criteria"), so the push looks the records up, picks one, writes the link to
 * it by id and adds that one record to the list. global.fetch is intercepted;
 * no network. DB-gated like its siblings (the module imports the db pool).
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { dbAvailable } from "../test-utils/dbAvailable";

const { syncLinksToMarketoStaticList } = await import("./notifications");
type MarketoConfig = Parameters<typeof syncLinksToMarketoStaticList>[0];

const realFetch = global.fetch;
let calls: Array<{ url: string; method: string; body: any }> = [];
let lookup: unknown[] = [];
let updateResult: unknown[] | null = null;
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

beforeEach(() => {
  calls = []; updateResult = null;
  lookup = [
    { id: 11, email: "Dup@acme.com", updatedAt: "2026-12-01T00:00:00Z" },
    { id: 12, email: "dup@acme.com", sfdcContactId: "003A", updatedAt: "2026-01-01T00:00:00Z" },
  ];
  global.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    calls.push({ url, method, body });
    if (url.includes("/oauth/token")) return json({ access_token: "tok", expires_in: 3600 });
    if (url.includes("/leads/describe.json")) return json({ result: ["email", "giftLink", "sfdcContactId", "sfdcLeadId"].map((name) => ({ rest: { name } })) });
    if (url.includes("/v1/lists/")) {
      const ids = [...new URL(url).searchParams.getAll("id")].map(Number);
      return json({ success: true, result: ids.map((id) => ({ id, status: "added" })) });
    }
    if (url.includes("/v1/leads.json") && method === "GET") return json({ success: true, result: lookup });
    if (body?.action === "updateOnly") return json({ success: true, result: updateResult ?? body.input.map((x: { id: number }) => ({ id: x.id, status: "updated" })) });
    if (body?.action === "createOrUpdate") {
      return json({ success: true, result: body.input.map((x: { email: string }, i: number) => x.email.startsWith("dup")
        ? { status: "skipped", reasons: [{ code: "1005", message: "Multiple lead match lookup criteria" }] }
        : x.email.startsWith("bad") ? { status: "skipped", reasons: [{ code: "1003", message: "Invalid email" }] } : { id: 100 + i, status: "updated" }) });
    }
    return json({ success: true });
  }) as typeof fetch;
});
afterAll(() => { global.fetch = realFetch; });

let n = 0;
const config = (): MarketoConfig => ({
  munchkinId: "000-TST-000", clientId: `dup-${Date.now()}-${++n}`, clientSecret: "s",
  restEndpoint: "https://fake.mktorest.example/rest", identityEndpoint: "https://fake.mktorest.example/identity", fieldMappings: {},
} as MarketoConfig);
const row = (email: string) => ({ email, firstName: "A", lastName: "B", company: "Acme", link: `https://x.test/p/${email}` });

describe.skipIf(!dbAvailable)("Marketo list push: people Marketo holds more than once", () => {
  it("puts the Salesforce contact record on the list and writes the link to it only", async () => {
    const out = await syncLinksToMarketoStaticList(config(), { rows: [row("one@acme.com"), row("dup@acme.com")], listId: "77", linkFieldName: "giftLink" });
    expect(out).toMatchObject({ created: 2, failed: 0, addedToList: 2, rejected: {} });
    expect(out.listed.sort()).toEqual(["dup@acme.com", "one@acme.com"]);
    const get = calls.find((c) => c.method === "GET" && c.url.includes("/v1/leads.json"))!;
    expect(new URL(get.url).searchParams.get("filterValues")).toBe("dup@acme.com");
    expect(new URL(get.url).searchParams.get("fields")).toBe("id,email,updatedAt,sfdcContactId,sfdcLeadId");
    const update = calls.find((c) => c.body?.action === "updateOnly")!;
    expect(update.body).toEqual({ action: "updateOnly", lookupField: "id", input: [{ id: 12, giftLink: "https://x.test/p/dup@acme.com" }] });
    const added = calls.filter((c) => c.url.includes("/v1/lists/77/")).flatMap((c) => new URL(c.url).searchParams.getAll("id"));
    expect(added.sort()).toEqual(["100", "12"]);
  });
  it("a tracking list with no link field adds the record without an update call", async () => {
    const out = await syncLinksToMarketoStaticList(config(), { rows: [row("dup@acme.com")], listId: "77", linkFieldName: "", allowNoLink: true });
    expect(out).toMatchObject({ created: 1, failed: 0, listed: ["dup@acme.com"] });
    expect(calls.some((c) => c.body?.action === "updateOnly")).toBe(false);
  });
  it("still reports other refusals, and a duplicate whose records can't be read", async () => {
    lookup = [];
    const out = await syncLinksToMarketoStaticList(config(), { rows: [row("bad@acme.com"), row("dup@acme.com")], listId: "77", linkFieldName: "giftLink" });
    expect(out.failed).toBe(2);
    expect(out.rejected["bad@acme.com"]).toBe("Invalid email");
    expect(out.rejected["dup@acme.com"]).toMatch(/more than once/);
    expect(out.listed).toEqual([]);
  });
  it("a record Marketo won't update stays off the list", async () => {
    updateResult = [{ status: "skipped", reasons: [{ code: "1004", message: "Lead not found" }] }];
    const out = await syncLinksToMarketoStaticList(config(), { rows: [row("dup@acme.com")], listId: "77", linkFieldName: "giftLink" });
    expect(out).toMatchObject({ created: 0, failed: 1, listed: [], rejected: { "dup@acme.com": "Lead not found" } });
  });
});
