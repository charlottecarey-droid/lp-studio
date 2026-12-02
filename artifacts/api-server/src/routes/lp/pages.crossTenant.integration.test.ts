/**
 * Cross-workspace isolation on routes that take a page id.
 *
 * A logged-in user of workspace A must not be able to read or write anything
 * tied to workspace B's page by passing its id: page performance, page alert
 * emails, account microsite links, and campaign-page links/stats. Each route
 * answers 404 (or an empty result) for the other workspace's page, and still
 * works for the caller's own.
 *
 * Same in-process approach as pages.private.integration.test.ts. Gated on DB
 * availability so it skips cleanly without a database.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express, { type Express } from "express";
import cookieParser from "cookie-parser";
import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import { SESSION_COOKIE, requireAuth, type AuthUser } from "../../middleware/requireAuth";
import { inject } from "../../test-utils/injectRequest";

const STAMP = Date.now();
const SLUG_PREFIX = `it-xtenant-page-${STAMP}`;
const SID_A = `it-xtenant-a-${randomUUID()}`;
const SID_B = `it-xtenant-b-${randomUUID()}`;

let tenantA: number;
let tenantB: number;
let app: Express;
// own + hidden (private) belong to A; theirs belongs to B.
let own: number, hidden: number, theirs: number;
let accountA: number, contactA: number, contactB: number;
let theirAlertId: number;

async function dbReachable(): Promise<boolean> {
  try { await pool.query("SELECT 1"); return true; } catch { return false; }
}
const hasDb = await dbReachable();

function sess(tenantId: number, n: number): string {
  const user: AuthUser = {
    userId: 999100040 + n,
    email: `it-xtenant-${n}@example.com`,
    name: `Cross Tenant IT ${n}`,
    avatarUrl: null,
    tenantId,
    role: "editor",
    permissions: { pages: true, "pages.publish": true, sales: true },
    isAdmin: false,
    appUserRole: null,
  };
  return JSON.stringify(user);
}

const userA = () => ({ cookie: `${SESSION_COOKIE}=${SID_A}` });
const userB = () => ({ cookie: `${SESSION_COOKIE}=${SID_B}` });

async function insertPage(tid: number, key: string, isPrivate = false): Promise<number> {
  const r = await pool.query<{ id: number }>(
    `INSERT INTO lp_pages (tenant_id, title, slug, status, is_private)
     VALUES ($1, $2, $3, 'draft', $4) RETURNING id`,
    [tid, `Cross Tenant IT ${key}`, `${SLUG_PREFIX}-${key}`, isPrivate],
  );
  return r.rows[0].id;
}

async function insertContact(tid: number, key: string): Promise<{ accountId: number; contactId: number }> {
  const acc = await pool.query<{ id: number }>(
    `INSERT INTO sales_accounts (tenant_id, name, status) VALUES ($1, $2, 'active') RETURNING id`,
    [tid, `Cross Tenant IT Account ${key} ${STAMP}`],
  );
  const con = await pool.query<{ id: number }>(
    `INSERT INTO sales_contacts (tenant_id, account_id, first_name, last_name, email, status)
     VALUES ($1, $2, 'Pat', $3, $4, 'active') RETURNING id`,
    [tid, acc.rows[0].id, `Tester${key}`, `it-xtenant-contact-${key}-${STAMP}@example.com`],
  );
  return { accountId: acc.rows[0].id, contactId: con.rows[0].id };
}

const pageIds = () => [own, hidden, theirs].filter(Boolean);

async function cleanup(): Promise<void> {
  const tenants = [tenantA, tenantB].filter(Boolean);
  await pool.query(`DELETE FROM sales_hotlinks WHERE tenant_id = ANY($1) OR page_id = ANY($2)`, [tenants, pageIds()]).catch(() => {});
  await pool.query(`DELETE FROM sales_contacts WHERE tenant_id = ANY($1)`, [tenants]).catch(() => {});
  await pool.query(`DELETE FROM sales_accounts WHERE tenant_id = ANY($1)`, [tenants]).catch(() => {});
  await pool.query(`DELETE FROM lp_page_alert_emails WHERE page_id = ANY($1)`, [pageIds()]).catch(() => {});
  await pool.query(`DELETE FROM lp_page_visits WHERE page_id = ANY($1)`, [pageIds()]).catch(() => {});
  await pool.query(`DELETE FROM lp_page_versions WHERE tenant_id = ANY($1)`, [tenants]).catch(() => {});
  await pool.query(`DELETE FROM lp_pages WHERE tenant_id = ANY($1)`, [tenants]).catch(() => {});
  await pool.query(`DELETE FROM app_sessions WHERE sid = ANY($1)`, [[SID_A, SID_B]]).catch(() => {});
  await pool.query(`DELETE FROM tenants WHERE id = ANY($1)`, [tenants]).catch(() => {});
}

beforeAll(async () => {
  if (!hasDb) return;
  const mkTenant = async (key: string) =>
    (await pool.query<{ id: number }>(
      `INSERT INTO tenants (name, slug, status, settings)
       VALUES ('IT Cross Tenant', $1, 'active', '{"industry":"generic"}'::jsonb) RETURNING id`,
      [`it-xtenant-${key}-${STAMP}`],
    )).rows[0].id;
  tenantA = await mkTenant("a");
  tenantB = await mkTenant("b");
  own = await insertPage(tenantA, "own");
  hidden = await insertPage(tenantA, "hidden", true);
  theirs = await insertPage(tenantB, "theirs");
  ({ accountId: accountA, contactId: contactA } = await insertContact(tenantA, "a"));
  ({ contactId: contactB } = await insertContact(tenantB, "b"));

  // Workspace B's own data on its page: a visit, an alert email, a hotlink.
  await pool.query(`INSERT INTO lp_page_visits (page_id, session_id) VALUES ($1, $2)`, [theirs, `it-xtenant-${STAMP}`]);
  theirAlertId = (await pool.query<{ id: number }>(
    `INSERT INTO lp_page_alert_emails (page_id, email) VALUES ($1, 'owner-b@example.com') RETURNING id`, [theirs],
  )).rows[0].id;
  await pool.query(
    `INSERT INTO sales_hotlinks (tenant_id, token, contact_id, page_id) VALUES ($1, $2, $3, $4)`,
    [tenantB, `itx${STAMP}`.slice(0, 16), contactB, theirs],
  );

  for (const [sid, tid, n] of [[SID_A, tenantA, 1], [SID_B, tenantB, 2]] as const) {
    await pool.query(
      `INSERT INTO app_sessions (sid, sess, expire) VALUES ($1, $2, now() + interval '1 hour')`,
      [sid, sess(tid, n)],
    );
  }

  const { privatePageGuard } = await import("../../lib/pagePrivacy");
  app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.use(requireAuth);
  app.use(privatePageGuard);
  app.use((await import("./performance")).default);
  app.use((await import("./personalized-links")).default);
  app.use("/sales", (await import("../sales/accounts")).default);
  app.use("/sales", (await import("../sales/campaign-pages")).default);
});

afterAll(async () => { if (hasDb) await cleanup(); });

const alertEmails = async (pageId: number) =>
  (await pool.query<{ email: string }>(`SELECT email FROM lp_page_alert_emails WHERE page_id = $1 ORDER BY email`, [pageId]))
    .rows.map((r) => r.email);

describe.skipIf(!hasDb)("cross-workspace isolation on page-id routes", () => {
  it("batch performance returns only the caller's own, visible pages", async () => {
    const res = await inject(app, { method: "GET", url: `/lp/pages/performance/batch?ids=${own},${theirs},${hidden}`, headers: userA() });
    expect(res.status).toBe(200);
    expect((res.json as { pageId: number }[]).map((r) => r.pageId)).toEqual([own]);

    const onlyTheirs = await inject(app, { method: "GET", url: `/lp/pages/performance/batch?ids=${theirs}`, headers: userA() });
    expect(onlyTheirs.json).toEqual([]);

    // The owner still sees their page's numbers.
    const forB = await inject(app, { method: "GET", url: `/lp/pages/performance/batch?ids=${theirs}`, headers: userB() });
    const rows = forB.json as { pageId: number; metrics: { totalVisits: number } }[];
    expect(rows.map((r) => r.pageId)).toEqual([theirs]);
    expect(rows[0].metrics.totalVisits).toBe(1);
  });

  it("single-page performance is 404 for another workspace's page", async () => {
    expect((await inject(app, { method: "GET", url: `/lp/pages/${theirs}/performance`, headers: userA() })).status).toBe(404);
    expect((await inject(app, { method: "GET", url: `/lp/pages/${own}/performance`, headers: userA() })).status).toBe(200);
    expect((await inject(app, { method: "GET", url: `/lp/pages/${theirs}/performance`, headers: userB() })).status).toBe(200);
  });

  it("alert emails: no reading, adding or removing on another workspace's page", async () => {
    const read = await inject(app, { method: "GET", url: `/lp/page-alert-emails?pageId=${theirs}`, headers: userA() });
    expect(read.status).toBe(404);
    const add = await inject(app, { method: "POST", url: "/lp/page-alert-emails", headers: userA(), body: { pageId: theirs, email: "intruder@example.com" } });
    expect(add.status).toBe(404);
    await inject(app, { method: "DELETE", url: `/lp/page-alert-emails/${theirAlertId}`, headers: userA() });
    expect(await alertEmails(theirs)).toEqual(["owner-b@example.com"]);
  });

  it("alert emails still work on the caller's own page", async () => {
    const add = await inject(app, { method: "POST", url: "/lp/page-alert-emails", headers: userA(), body: { pageId: own, email: "Me@Example.com" } });
    expect(add.status).toBe(201);
    const id = (add.json as { id: number }).id;
    const read = await inject(app, { method: "GET", url: `/lp/page-alert-emails?pageId=${own}`, headers: userA() });
    expect(read.status).toBe(200);
    expect((read.json as { email: string }[]).map((r) => r.email)).toEqual(["me@example.com"]);
    const del = await inject(app, { method: "DELETE", url: `/lp/page-alert-emails/${id}`, headers: userA() });
    expect(del.status).toBe(200);
    expect(await alertEmails(own)).toEqual([]);
    // And the owner of the other page still reads theirs.
    const forB = await inject(app, { method: "GET", url: `/lp/page-alert-emails?pageId=${theirs}`, headers: userB() });
    expect((forB.json as { email: string }[]).map((r) => r.email)).toEqual(["owner-b@example.com"]);
  });

  it("account microsites: no links created for another workspace's page", async () => {
    const res = await inject(app, { method: "POST", url: `/sales/accounts/${accountA}/microsites`, headers: userA(), body: { pageId: theirs } });
    expect(res.status).toBe(404);
    const made = await pool.query(`SELECT 1 FROM sales_hotlinks WHERE contact_id = $1`, [contactA]);
    expect(made.rows).toHaveLength(0);

    // A private page is closed to a non-admin too (the guard answers first).
    const priv = await inject(app, { method: "POST", url: `/sales/accounts/${accountA}/microsites`, headers: userA(), body: { pageId: hidden } });
    expect(priv.status).toBe(404);

    const ok = await inject(app, { method: "POST", url: `/sales/accounts/${accountA}/microsites`, headers: userA(), body: { pageId: own } });
    expect(ok.status).toBe(201);
    expect((ok.json as { createdCount: number }).createdCount).toBe(1);
  });

  it("campaign-page links and stats show nothing of another workspace's page", async () => {
    const links = await inject(app, { method: "GET", url: `/sales/campaign-pages/links/${theirs}`, headers: userA() });
    expect(links.status).toBe(200);
    expect(links.json).toEqual([]);
    const stats = await inject(app, { method: "GET", url: `/sales/campaign-pages/stats/${theirs}`, headers: userA() });
    expect(stats.status).toBe(200);
    expect(stats.json).toMatchObject({ hotlinkCount: 0, accountCount: 0 });

    // Own page (one link, made in the previous test) and the other owner's view.
    const mine = await inject(app, { method: "GET", url: `/sales/campaign-pages/links/${own}`, headers: userA() });
    expect((mine.json as unknown[]).length).toBe(1);
    const mineStats = await inject(app, { method: "GET", url: `/sales/campaign-pages/stats/${own}`, headers: userA() });
    expect(mineStats.json).toMatchObject({ hotlinkCount: 1, accountCount: 1 });
    const forB = await inject(app, { method: "GET", url: `/sales/campaign-pages/links/${theirs}`, headers: userB() });
    expect((forB.json as unknown[]).length).toBe(1);
  });
});
