/**
 * Private pages (migration 0177, lib/pagePrivacy.ts).
 *
 * A private page is seen only by workspace admins. For everyone else in the
 * workspace it must behave as if it did not exist: left out of GET /lp/pages,
 * and 404 on every by-id route (read, save, copy, delete, history), so hiding
 * it in the UI is never the only thing standing in the way.
 *
 * Drives the REAL lp router IN-PROCESS (same approach as
 * pages.listOrder.integration.test.ts), mounted the way routes/lp/index.ts
 * mounts it, with one admin session and one non-admin session in the same
 * workspace. Gated on DB availability so it skips cleanly without a database.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express, { type Express } from "express";
import cookieParser from "cookie-parser";
import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import { SESSION_COOKIE, requireAuth, type AuthUser } from "../../middleware/requireAuth";
import { inject } from "../../test-utils/injectRequest";

const STAMP = Date.now();
const TENANT_SLUG = `it-private-${STAMP}`;
const OTHER_TENANT_SLUG = `it-private-other-${STAMP}`;
const SLUG_PREFIX = `it-private-page-${STAMP}`;
const ADMIN_SID = `it-private-admin-${randomUUID()}`;
const MEMBER_SID = `it-private-member-${randomUUID()}`;

let tenantId: number;
let otherTenantId: number;
let app: Express;
// a + b get marked private; c stays visible; x belongs to another workspace.
let a: number, b: number, c: number, x: number;

async function dbReachable(): Promise<boolean> {
  try { await pool.query("SELECT 1"); return true; } catch { return false; }
}
const hasDb = await dbReachable();

function sess(isAdmin: boolean): string {
  const user: AuthUser = {
    userId: isAdmin ? 999100031 : 999100032,
    email: isAdmin ? "it-private-admin@example.com" : "it-private-member@example.com",
    name: isAdmin ? "Private IT Admin" : "Private IT Member",
    avatarUrl: null,
    tenantId,
    role: isAdmin ? "admin" : "editor",
    // A member with every page permission still must not see private pages.
    permissions: isAdmin ? {} : { pages: true, "pages.publish": true, "pages.review": true },
    isAdmin,
    appUserRole: null,
  };
  return JSON.stringify(user);
}

const as = (sid: string) => ({ cookie: `${SESSION_COOKIE}=${sid}` });
const admin = () => as(ADMIN_SID);
const member = () => as(MEMBER_SID);

async function insertPage(tid: number, key: string): Promise<number> {
  const r = await pool.query<{ id: number }>(
    `INSERT INTO lp_pages (tenant_id, title, slug, status, updated_at)
     VALUES ($1, $2, $3, 'draft', '2026-01-01T00:00:00Z') RETURNING id`,
    [tid, `Private IT ${key}`, `${SLUG_PREFIX}-${key}`],
  );
  return r.rows[0].id;
}

async function cleanup(): Promise<void> {
  for (const tid of [tenantId, otherTenantId]) {
    if (!tid) continue;
    await pool.query(`DELETE FROM lp_page_versions WHERE tenant_id = $1`, [tid]).catch(() => {});
    await pool.query(`DELETE FROM lp_pages WHERE tenant_id = $1`, [tid]).catch(() => {});
  }
  await pool.query(`DELETE FROM app_sessions WHERE sid = ANY($1)`, [[ADMIN_SID, MEMBER_SID]]).catch(() => {});
  for (const tid of [tenantId, otherTenantId]) {
    if (tid) await pool.query(`DELETE FROM tenants WHERE id = $1`, [tid]).catch(() => {});
  }
}

beforeAll(async () => {
  if (!hasDb) return;
  const mkTenant = async (slug: string) =>
    (await pool.query<{ id: number }>(
      `INSERT INTO tenants (name, slug, status, settings)
       VALUES ('IT Private Tenant', $1, 'active', '{"industry":"generic"}'::jsonb) RETURNING id`,
      [slug],
    )).rows[0].id;
  tenantId = await mkTenant(TENANT_SLUG);
  otherTenantId = await mkTenant(OTHER_TENANT_SLUG);
  a = await insertPage(tenantId, "a");
  b = await insertPage(tenantId, "b");
  c = await insertPage(tenantId, "c");
  x = await insertPage(otherTenantId, "x");
  for (const [sid, isAdmin] of [[ADMIN_SID, true], [MEMBER_SID, false]] as const) {
    await pool.query(
      `INSERT INTO app_sessions (sid, sess, expire) VALUES ($1, $2, now() + interval '1 hour')`,
      [sid, sess(isAdmin)],
    );
  }

  const { privatePageGuard } = await import("../../lib/pagePrivacy");
  const { default: pageVersionsRouter } = await import("./page-versions");
  const { default: pagesRouter } = await import("./pages");
  app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.use(requireAuth);
  // Same order as routes/index.ts: auth, the guard, then the routers.
  app.use(privatePageGuard);
  app.use(pageVersionsRouter);
  app.use(pagesRouter);
  // A sample of the other places that list or open pages.
  app.use((await import("./analytics")).default);
  app.use((await import("./conversion-scoring")).default);
  app.use((await import("./programmatic-pages")).default);
  app.use((await import("./tracking")).default);
});

afterAll(async () => { if (hasDb) await cleanup(); });

const listIds = async (headers: Record<string, string>) => {
  const res = await inject(app, { method: "GET", url: "/lp/pages", headers });
  expect(res.status).toBe(200);
  return (res.json as { id: number; isPrivate: boolean }[]);
};

describe.skipIf(!hasDb)("private pages", () => {
  it("only admins can change privacy", async () => {
    const res = await inject(app, { method: "POST", url: "/lp/pages/privacy", headers: member(), body: { pageIds: [a], isPrivate: true } });
    expect(res.status).toBe(403);
    const row = await pool.query(`SELECT is_private FROM lp_pages WHERE id = $1`, [a]);
    expect(row.rows[0].is_private).toBe(false);
  });

  it("rejects a malformed request", async () => {
    for (const body of [{ pageIds: [a] }, { pageIds: [], isPrivate: true }, { pageIds: ["1"], isPrivate: true }, { pageIds: [a], isPrivate: "yes" }]) {
      const res = await inject(app, { method: "POST", url: "/lp/pages/privacy", headers: admin(), body });
      expect(res.status).toBe(400);
    }
  });

  it("marks several pages private in one request, in this workspace only, without touching updated_at", async () => {
    const res = await inject(app, { method: "POST", url: "/lp/pages/privacy", headers: admin(), body: { pageIds: [a, b, x], isPrivate: true } });
    expect(res.status).toBe(200);
    const out = res.json as { updated: number[]; skipped: number[]; isPrivate: boolean };
    expect([...out.updated].sort()).toEqual([a, b].sort());
    expect(out.skipped).toEqual([x]);
    const rows = await pool.query<{ id: number; is_private: boolean; updated_at: Date }>(
      `SELECT id, is_private, updated_at FROM lp_pages WHERE id = ANY($1)`, [[a, b, c, x]],
    );
    const byId = new Map(rows.rows.map((r) => [r.id, r]));
    expect(byId.get(a)!.is_private).toBe(true);
    expect(byId.get(b)!.is_private).toBe(true);
    expect(byId.get(c)!.is_private).toBe(false);
    expect(byId.get(x)!.is_private).toBe(false); // another workspace's page
    expect(new Date(byId.get(a)!.updated_at).toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });

  it("leaves private pages out of the list for a non-admin, and flags them for an admin", async () => {
    const forMember = await listIds(member());
    expect(forMember.map((p) => p.id)).toEqual([c]);
    const forAdmin = await listIds(admin());
    expect(forAdmin.map((p) => p.id).sort()).toEqual([a, b, c].sort());
    expect(forAdmin.find((p) => p.id === a)!.isPrivate).toBe(true);
    expect(forAdmin.find((p) => p.id === c)!.isPrivate).toBe(false);
  });

  it("answers 404 to a non-admin on every by-id route, and changes nothing", async () => {
    const attempts = [
      { method: "GET", url: `/lp/pages/${a}` },
      { method: "PUT", url: `/lp/pages/${a}`, body: { title: "hijacked" } },
      { method: "POST", url: `/lp/pages/${a}/clone`, body: {} },
      { method: "GET", url: `/lp/pages/${a}/versions` },
      { method: "POST", url: `/lp/pages/${a}/checkpoint`, body: {} },
      { method: "PATCH", url: `/lp/pages/${a}/mark-template`, body: { isTemplate: true, templateLabel: "x" } },
      { method: "DELETE", url: `/lp/pages/${a}` },
    ] as const;
    for (const req of attempts) {
      const res = await inject(app, { ...req, headers: member() });
      expect(res.status, `${req.method} ${req.url}`).toBe(404);
    }
    const row = await pool.query(`SELECT title, is_template FROM lp_pages WHERE id = $1`, [a]);
    expect(row.rows).toHaveLength(1);
    expect(row.rows[0].title).toBe("Private IT a");
    expect(row.rows[0].is_template).toBe(false);
    const copies = await pool.query(`SELECT count(*)::int AS n FROM lp_pages WHERE tenant_id = $1`, [tenantId]);
    expect(copies.rows[0].n).toBe(3);
    // A private page can't be used as a starting point for a new page either.
    const made = await inject(app, { method: "POST", url: "/lp/pages", headers: member(), body: { title: "From private", slug: `${SLUG_PREFIX}-from`, blocks: [], fromTemplateId: a } });
    if (made.status === 201 || made.status === 200) {
      const from = await pool.query(`SELECT title, blocks FROM lp_pages WHERE slug = $1`, [`${SLUG_PREFIX}-from`]);
      expect(from.rows[0].blocks).toEqual([]);
      await pool.query(`DELETE FROM lp_pages WHERE slug = $1`, [`${SLUG_PREFIX}-from`]);
    }
  });

  it("still lets a non-admin work on a page that isn't private", async () => {
    const res = await inject(app, { method: "GET", url: `/lp/pages/${c}`, headers: member() });
    expect(res.status).toBe(200);
  });

  it("lets an admin open a private page, and a copy of it stays private", async () => {
    const got = await inject(app, { method: "GET", url: `/lp/pages/${a}`, headers: admin() });
    expect(got.status).toBe(200);
    expect((got.json as { isPrivate: boolean }).isPrivate).toBe(true);
    const cloned = await inject(app, { method: "POST", url: `/lp/pages/${a}/clone`, headers: admin(), body: {} });
    expect(cloned.status).toBe(201);
    const copy = cloned.json as { id: number; isPrivate: boolean };
    expect(copy.isPrivate).toBe(true);
    expect((await listIds(member())).map((p) => p.id)).toEqual([c]);
    await pool.query(`DELETE FROM lp_pages WHERE id = $1`, [copy.id]);
  });

  it("keeps a deleted private page out of a non-admin's recently-deleted list, and private when restored", async () => {
    const del = await inject(app, { method: "DELETE", url: `/lp/pages/${b}`, headers: admin() });
    expect(del.status).toBe(200);
    const deletedFor = async (headers: Record<string, string>) => {
      const res = await inject(app, { method: "GET", url: "/lp/pages/deleted", headers });
      expect(res.status).toBe(200);
      return (res.json as { pages: { pageId: number; versionId: number }[] }).pages;
    };
    expect(await deletedFor(member())).toEqual([]);
    const forAdmin = await deletedFor(admin());
    expect(forAdmin).toHaveLength(1);
    const versionId = forAdmin[0].versionId;
    // By version id, and by the dead page's id: both closed to a non-admin.
    expect((await inject(app, { method: "GET", url: `/lp/page-versions/${versionId}`, headers: member() })).status).toBe(404);
    expect((await inject(app, { method: "POST", url: `/lp/page-versions/${versionId}/restore`, headers: member(), body: {} })).status).toBe(404);
    expect((await inject(app, { method: "GET", url: `/lp/pages/${b}/versions`, headers: member() })).status).toBe(404);
    const restored = await inject(app, { method: "POST", url: `/lp/page-versions/${versionId}/restore`, headers: admin(), body: {} });
    expect(restored.status).toBe(201);
    const newId = (restored.json as { page: { id: number } }).page.id;
    const row = await pool.query(`SELECT is_private FROM lp_pages WHERE id = $1`, [newId]);
    expect(row.rows[0].is_private).toBe(true);
    expect((await listIds(member())).map((p) => p.id)).toEqual([c]);
  });

  it("hides private pages in the other lists and by-id routes too", async () => {
    // At this point `a` is still private (b was deleted and restored under a new id).
    const titles = async (url: string, headers: Record<string, string>) => {
      const res = await inject(app, { method: "GET", url, headers });
      expect(res.status, url).toBe(200);
      return (res.json as { id?: number; pageId?: number }[]).map((p) => p.id ?? p.pageId);
    };
    for (const url of ["/lp/analytics/pages", "/lp/conversion-scoring/pages"]) {
      const forMember = await titles(url, member());
      expect(forMember, url).toContain(c);
      expect(forMember, url).not.toContain(a);
      expect(await titles(url, admin()), url).toContain(a);
    }
    // Page id in a path outside /lp/pages, in the query string, and in a JSON body.
    const byId = [
      { method: "GET", url: `/lp/conversion-scoring/${a}` },
      { method: "GET", url: `/lp/programmatic/dtr-rules/${a}` },
      { method: "GET", url: `/lp/analytics/resources?pageId=${a}` },
      { method: "POST", url: "/lp/programmatic/preview", body: { pageId: a, variables: {} } },
      { method: "POST", url: "/lp/programmatic/publish-pages", body: { pageIds: [c, a] } },
    ] as const;
    for (const req of byId) {
      const res = await inject(app, { ...req, headers: member() });
      expect(res.status, `${req.method} ${req.url}`).toBe(404);
    }
    const status = await pool.query(`SELECT id, status FROM lp_pages WHERE id = ANY($1)`, [[a, c]]);
    expect(status.rows.every((r: { status: string }) => r.status === "draft")).toBe(true);
    // The in-app preview by slug: closed to the member, open to the admin.
    const preview = `/lp/preview/${SLUG_PREFIX}-a`;
    expect((await inject(app, { method: "GET", url: preview, headers: member() })).status).toBe(404);
    expect((await inject(app, { method: "GET", url: preview, headers: admin() })).status).toBe(200);
    expect((await inject(app, { method: "GET", url: `/lp/preview/${SLUG_PREFIX}-c`, headers: member() })).status).toBe(200);
  });

  it("makes pages visible again", async () => {
    const res = await inject(app, { method: "POST", url: "/lp/pages/privacy", headers: admin(), body: { pageIds: [a], isPrivate: false } });
    expect(res.status).toBe(200);
    expect((await listIds(member())).map((p) => p.id).sort()).toEqual([a, c].sort());
    expect((await inject(app, { method: "GET", url: `/lp/pages/${a}`, headers: member() })).status).toBe(200);
  });
});
