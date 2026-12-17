/**
 * syncToMarketo adds the lead to the form's Marketo static list
 * (marketoConfig.listId, set by Claude-built forms via lib/formDraft.ts):
 *   • a list id → POST /v1/lists/{id}/leads.json?id={leadId} after the upsert;
 *   • no list id, or one that isn't digits → no list call;
 *   • a list failure never fails the sync (the associate call still runs).
 * global.fetch is intercepted; no network. DB-gated like its siblings only
 * because the module imports the db pool.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { dbAvailable } from "../test-utils/dbAvailable";

const { syncToMarketo } = await import("./notifications");
type MarketoConfig = Parameters<typeof syncToMarketo>[0];
type LeadPayload = Parameters<typeof syncToMarketo>[1];

const realFetch = global.fetch;
let calls: string[] = [];
let listFails = false;

beforeEach(() => {
  calls = [];
  listFails = false;
  global.fetch = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.includes("/oauth/token")) return json({ access_token: "tok", expires_in: 3600 });
    if (url.includes("/v1/leads.json")) return json({ success: true, result: [{ id: 777, status: "updated" }] });
    if (url.includes("/v1/lists/")) return listFails ? json({ success: false, errors: [{ code: "1013", message: "Static list not found" }] }) : json({ success: true, result: [{ id: 777, status: "added" }] });
    return json({ success: true, result: [] });
  }) as typeof fetch;
});
afterAll(() => { global.fetch = realFetch; });

let n = 0;
const config = (): MarketoConfig => ({
  munchkinId: "000-TST-000",
  clientId: `list-client-${Date.now()}-${++n}`,
  clientSecret: "s",
  restEndpoint: "https://fake.mktorest.example/rest",
  identityEndpoint: "https://fake.mktorest.example/identity",
  fieldMappings: { "Email Address": "email" },
}) as MarketoConfig;
const lead: LeadPayload = { leadId: 1, pageId: 2, pageSlug: "t", pageTitle: "T", fields: { "Email Address": "jane@acme.com" }, submittedAt: new Date().toISOString() };
const COOKIE = "id:000-TST-000&token:_mch-meetdandy.com-1756800000000-12345";

describe.skipIf(!dbAvailable)("syncToMarketo form list", () => {
  it("adds the synced lead to the form's list", async () => {
    await syncToMarketo(config(), lead, { listId: "1234" });
    expect(calls.filter((u) => u.includes("/v1/lists/"))).toEqual(["https://fake.mktorest.example/rest/v1/lists/1234/leads.json?id=777"]);
  });

  it("makes no list call without a list id, or with one that isn't digits", async () => {
    await syncToMarketo(config(), lead, {});
    await syncToMarketo(config(), lead, { listId: "12/../x" });
    expect(calls.some((u) => u.includes("/v1/lists/"))).toBe(false);
  });

  it("a list failure doesn't stop the rest of the sync", async () => {
    listFails = true;
    await expect(syncToMarketo(config(), lead, { listId: "99", mktoTrk: COOKIE })).resolves.toBeUndefined();
    expect(calls.some((u) => u.includes("/associate.json"))).toBe(true);
  });
});
