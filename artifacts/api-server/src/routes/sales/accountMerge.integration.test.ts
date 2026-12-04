/**
 * Account merge, end to end against a throwaway Postgres.
 *
 * A merge moves rows across nine tables and then deletes accounts, so a wrong
 * statement loses data: contacts cascade away with the account they sit on.
 * This drives the real routes and checks that everything hanging off the
 * merged-away account ends up on the kept one, that a Salesforce id can be
 * taken over (it is unique per workspace, so the order of delete and update
 * matters), and that another workspace's accounts can't be pulled in.
 *
 * Never runs against production: it starts its own cluster and repoints the
 * db env before `@workspace/db` is first imported. Skipped where the local
 * Postgres binaries aren't installed.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import express, { type Express } from "express";
import cookieParser from "cookie-parser";
import { randomUUID } from "node:crypto";
import { inject, type InjectResponse } from "../../test-utils/injectRequest";
import { startEphemeralPg, pgBinariesAvailable, type EphemeralPg } from "../../test-utils/ephemeralPg";

type Pg = typeof import("@workspace/db");
let pgMod: Pg;
let SESSION_COOKIE: string;
let epg: EphemeralPg;
let app: Express;
const SID = `it-acct-merge-${randomUUID()}`;

function resolveLibDbDir(): string {
  let dir = process.cwd();
  for (let i = 0; i < 8; i++) {
    const candidate = path.join(dir, "lib", "db");
    if (existsSync(path.join(candidate, "drizzle.config.ts"))) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error("Could not locate lib/db from " + process.cwd());
}

function call(method: string, url: string, body?: unknown): Promise<InjectResponse> {
  return inject(app, { method, url, headers: { cookie: `${SESSION_COOKIE}=${SID}` }, body });
}

async function seedTenant(label: string): Promise<number> {
  const uniq = `${label}-${randomUUID().slice(0, 8)}`;
  const t = await pgMod.pool.query<{ id: number }>(
    `INSERT INTO tenants (name, slug, status, settings)
     VALUES ($1, $2, 'active', '{"industry":"generic"}'::jsonb) RETURNING id`,
    [`IT Merge ${uniq}`, `it-merge-${uniq}`],
  );
  return t.rows[0].id;
}

async function signInAs(tenantId: number): Promise<void> {
  const sess = JSON.stringify({
    userId: 990000002, email: "it@example.com", name: "IT", avatarUrl: null,
    tenantId, role: "admin", permissions: {}, isAdmin: true, appUserRole: null,
  });
  await pgMod.pool.query(
    `INSERT INTO app_sessions (sid, sess, expire) VALUES ($1, $2, now() + interval '1 hour')
     ON CONFLICT (sid) DO UPDATE SET sess = EXCLUDED.sess, expire = EXCLUDED.expire`,
    [SID, sess],
  );
}

async function account(tenantId: number, fields: Record<string, unknown>): Promise<number> {
  const cols = ["tenant_id", ...Object.keys(fields)];
  const vals = [tenantId, ...Object.values(fields)];
  const r = await pgMod.pool.query<{ id: number }>(
    `INSERT INTO sales_accounts (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
    vals,
  );
  return r.rows[0].id;
}

const one = async <T = Record<string, unknown>>(q: string, p: unknown[]): Promise<T> =>
  (await pgMod.pool.query(q, p)).rows[0] as T;

describe.skipIf(!pgBinariesAvailable())("account merge", () => {
  beforeAll(async () => {
    epg = startEphemeralPg();
    process.env.NEON_DATABASE_URL = epg.connectionString;
    process.env.DATABASE_URL = epg.connectionString;
    const push = spawnSync("npx", ["drizzle-kit", "push", "--force", "--config", "./drizzle.config.ts"],
      { cwd: resolveLibDbDir(), encoding: "utf8", env: process.env });
    if (push.status !== 0) throw new Error(`drizzle-kit push failed:\n${push.stdout}\n${push.stderr}`);

    pgMod = await import("@workspace/db");
    // Created outside the migrations in production; not in the drizzle schema.
    await pgMod.pool.query(
      `CREATE TABLE IF NOT EXISTS sales_audiences (
         id serial PRIMARY KEY, tenant_id integer, name text, description text,
         filters jsonb NOT NULL DEFAULT '{}'::jsonb, contact_count integer)`,
    );
    const requireAuth = await import("../../middleware/requireAuth");
    SESSION_COOKIE = requireAuth.SESSION_COOKIE;
    const accountsRouter = (await import("./accounts")).default;
    app = express();
    app.use(cookieParser());
    app.use(express.json());
    app.use(requireAuth.optionalAuth);
    app.use(accountsRouter);
  }, 120_000);

  afterAll(async () => {
    await pgMod?.pool.end().catch(() => {});
    epg?.stop();
  });

  it("moves everything onto the kept account and deletes the other", async () => {
    const tenantId = await seedTenant("move");
    await signInAs(tenantId);
    const keep = await account(tenantId, { name: "Pure Smiles", owner: "Eric" });
    const gone = await account(tenantId, {
      name: "Pure Smiles LLC", domain: "puresmiles.com", salesforce_id: "001AAAAAAAAAAAA", notes: "Wants a pilot",
    });
    const child = await account(tenantId, { name: "Pure Smiles Austin", parent_account_id: gone });
    const bystander = await account(tenantId, { name: "Someone Else" });
    const p = pgMod.pool;

    const contact = await one<{ id: number }>(
      `INSERT INTO sales_contacts (tenant_id, account_id, first_name, last_name, email, status)
       VALUES ($1, $2, 'Casey', 'Lee', 'casey@puresmiles.com', 'active') RETURNING id`, [tenantId, gone]);
    const page = await one<{ id: number }>(
      `INSERT INTO lp_pages (tenant_id, title, slug, status, account_id)
       VALUES ($1, 'Page', $2, 'draft', $3) RETURNING id`, [tenantId, `p-${randomUUID().slice(0, 8)}`, gone]);
    const signal = await one<{ id: number }>(
      `INSERT INTO sales_signals (tenant_id, account_id, type) VALUES ($1, $2, 'page_view') RETURNING id`, [tenantId, gone]);
    const briefing = await one<{ id: number }>(
      `INSERT INTO sales_briefings (tenant_id, account_id, status) VALUES ($1, $2, 'complete') RETURNING id`, [tenantId, gone]);
    const campaign = await one<{ id: number }>(
      `INSERT INTO sales_email_campaigns (tenant_id, name, account_id, status, metadata)
       VALUES ($1, 'Campaign', $2, 'sent', $3::jsonb) RETURNING id`,
      [tenantId, gone, JSON.stringify({ accountIds: [gone, bystander] })]);
    const audience = await one<{ id: number }>(
      `INSERT INTO sales_audiences (tenant_id, name, filters) VALUES ($1, 'Aud', $2::jsonb) RETURNING id`,
      [tenantId, JSON.stringify({ accountIds: [keep, gone, bystander], tier: "Tier 1" })]);
    const untouched = await one<{ id: number }>(
      `INSERT INTO sales_audiences (tenant_id, name, filters) VALUES ($1, 'Other', $2::jsonb) RETURNING id`,
      [tenantId, JSON.stringify({ accountIds: [bystander] })]);

    const res = await call("POST", "/accounts/merge", { primaryId: keep, mergeIds: [gone] });
    expect(res.status).toBe(200);
    const body = res.json as { account: Record<string, unknown>; moved: { contacts: number; pages: number } };
    expect(body.moved).toEqual({ contacts: 1, pages: 1 });

    // Kept account: its own values win, blanks are filled, the Salesforce id moves over.
    expect(body.account.owner).toBe("Eric");
    expect(body.account.name).toBe("Pure Smiles");
    expect(body.account.domain).toBe("puresmiles.com");
    expect(body.account.salesforceId).toBe("001AAAAAAAAAAAA");
    expect(body.account.notes).toBe("Wants a pilot");

    expect((await p.query(`SELECT 1 FROM sales_accounts WHERE id = $1`, [gone])).rowCount).toBe(0);
    for (const [table, id] of [
      ["sales_contacts", contact.id], ["lp_pages", page.id], ["sales_signals", signal.id],
      ["sales_briefings", briefing.id], ["sales_email_campaigns", campaign.id],
    ] as const) {
      const row = await one<{ account_id: number }>(`SELECT account_id FROM ${table} WHERE id = $1`, [id]);
      expect(row?.account_id, table).toBe(keep);
    }
    expect((await one<{ parent_account_id: number }>(`SELECT parent_account_id FROM sales_accounts WHERE id = $1`, [child])).parent_account_id).toBe(keep);

    const aud = await one<{ filters: { accountIds: number[]; tier: string } }>(`SELECT filters FROM sales_audiences WHERE id = $1`, [audience.id]);
    expect([...aud.filters.accountIds].sort((a, b) => a - b)).toEqual([keep, bystander].sort((a, b) => a - b));
    expect(aud.filters.tier).toBe("Tier 1");
    const other = await one<{ filters: { accountIds: number[] } }>(`SELECT filters FROM sales_audiences WHERE id = $1`, [untouched.id]);
    expect(other.filters.accountIds).toEqual([bystander]);
    const camp = await one<{ metadata: { accountIds: number[] } }>(`SELECT metadata FROM sales_email_campaigns WHERE id = $1`, [campaign.id]);
    expect([...camp.metadata.accountIds].sort((a, b) => a - b)).toEqual([keep, bystander].sort((a, b) => a - b));
  });

  it("refuses accounts from another workspace and changes nothing", async () => {
    const mine = await seedTenant("mine");
    const theirs = await seedTenant("theirs");
    const keep = await account(mine, { name: "Mine" });
    const foreign = await account(theirs, { name: "Theirs" });
    await signInAs(mine);
    const res = await call("POST", "/accounts/merge", { primaryId: keep, mergeIds: [foreign] });
    expect(res.status).toBe(404);
    expect((await pgMod.pool.query(`SELECT 1 FROM sales_accounts WHERE id = $1`, [foreign])).rowCount).toBe(1);
  });

  it("suggests duplicates, and stops once they're dismissed", async () => {
    const tenantId = await seedTenant("dupes");
    await signInAs(tenantId);
    const a = await account(tenantId, { name: "Bright Dental - HQ" });
    const b = await account(tenantId, { name: "Bright Dental, Inc." });
    await account(tenantId, { name: "Unrelated" });

    const first = await call("GET", "/accounts/duplicates");
    const groups = (first.json as { groups: { accountIds: number[] }[] }).groups;
    expect(groups.map((g) => g.accountIds)).toEqual([[a, b]]);

    expect((await call("POST", "/accounts/duplicates/dismiss", { ids: [a, b] })).status).toBe(200);
    const second = await call("GET", "/accounts/duplicates");
    expect((second.json as { groups: unknown[] }).groups).toEqual([]);
  });

  it("edits account details, and names the account already holding a Salesforce id", async () => {
    const tenantId = await seedTenant("edit");
    await signInAs(tenantId);
    const a = await account(tenantId, { name: "A", salesforce_id: "001CCCCCCCCCCCC" });
    const b = await account(tenantId, { name: "B" });

    const ok = await call("PATCH", `/accounts/${b}`, { name: " Bee ", owner: "Eric", numLocations: "12", city: "", status: "active" });
    expect(ok.status).toBe(200);
    expect(ok.json).toMatchObject({ name: "Bee", owner: "Eric", numLocations: 12, city: null, status: "active" });

    expect((await call("PATCH", `/accounts/${b}`, { name: "  " })).status).toBe(400);
    const clash = await call("PATCH", `/accounts/${b}`, { salesforceId: "001CCCCCCCCCCCCAAA" });
    expect(clash.status).toBe(409);
    expect((clash.json as { conflictAccountId: number }).conflictAccountId).toBe(a);
  });
});
