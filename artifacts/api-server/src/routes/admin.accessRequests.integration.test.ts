/**
 * Integration test for workspace access requests.
 *
 * A sign-in on a workspace's own host by someone who is not a member is
 * recorded as an access request; the workspace's admins list those under
 * Settings > Team and approve (adds the person as a member) or decline.
 *
 * Runs the REAL auth + admin routers against the REAL Postgres pool,
 * in-process via inject(). The invite email is stubbed so nothing is sent.
 * Every seeded row is removed afterwards.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { dbAvailable } from "../test-utils/dbAvailable";
import express, { type Express } from "express";
import cookieParser from "cookie-parser";
import { randomBytes } from "node:crypto";

vi.mock("../lib/notifications", async (importActual) => {
  const actual = await importActual<typeof import("../lib/notifications")>();
  return { ...actual, sendInviteEmail: vi.fn(async () => {}) };
});

const { pool } = await import("@workspace/db");
const { inject } = await import("../test-utils/injectRequest");
const { SESSION_COOKIE } = await import("../middleware/requireAuth");
const { hashPassword } = await import("../lib/password");
const { sendInviteEmail } = await import("../lib/notifications");
const sentInvite = vi.mocked(sendInviteEmail);

const RUN = randomBytes(4).toString("hex");
const HOST = `it-access-${RUN}.example.test`;
const OTHER_HOST = `it-access-other-${RUN}.example.test`;
const ADMIN_EMAIL = `it-access-admin-${RUN}@example.test`;
const VIEWER_EMAIL = `it-access-viewer-${RUN}@example.test`;
const OTHER_ADMIN_EMAIL = `it-access-otheradmin-${RUN}@example.test`;
const ASKER_EMAIL = `it-access-asker-${RUN}@example.test`;
const DECLINED_EMAIL = `it-access-declined-${RUN}@example.test`;
const PASSWORD = "Sup3rSecret!";
const ADMIN_SID = `it-access-admin-${RUN}`;
const VIEWER_SID = `it-access-viewer-${RUN}`;
const OTHER_ADMIN_SID = `it-access-otheradmin-${RUN}`;

let app: Express;
let tenantId = 0;
let otherTenantId = 0;
let adminRoleId = 0;
let viewerRoleId = 0;
let askerId = 0;
let declinedId = 0;

async function insertUser(email: string, passwordHash: string | null): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO app_users (email, name, role, status, tenant_id, password_hash, email_verified)
     VALUES ($1, 'IT Person', 'rep', 'active', NULL, $2, true) RETURNING id`,
    [email, passwordHash],
  );
  return rows[0].id;
}

async function insertTenant(slug: string, domain: string): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    // Enterprise: no seat cap, so approvals aren't blocked by the plan limit.
    `INSERT INTO tenants (name, slug, domain, plan, onboarding_completed_at)
     VALUES ($1, $2, $3, 'enterprise', now()) RETURNING id`,
    [`IT Access ${slug}`, slug, domain],
  );
  return rows[0].id;
}

async function insertRole(tid: number, name: string, isAdmin: boolean): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO tenant_roles (tenant_id, name, permissions, is_admin, is_system)
     VALUES ($1, $2, '{"pages": true}'::jsonb, $3, false) RETURNING id`,
    [tid, name, isAdmin],
  );
  return rows[0].id;
}

async function seedMemberSession(
  sid: string, tid: number, roleId: number, email: string, isAdmin: boolean,
): Promise<void> {
  const userId = await insertUser(email, null);
  await pool.query(
    `INSERT INTO tenant_members (tenant_id, user_id, role_id, email, accepted_at) VALUES ($1, $2, $3, $4, now())`,
    [tid, userId, roleId, email],
  );
  await pool.query(
    `INSERT INTO app_sessions (sid, sess, expire) VALUES ($1, $2, now() + interval '1 hour')`,
    [sid, JSON.stringify({
      userId, email, name: "IT Person", avatarUrl: null, tenantId: tid,
      role: isAdmin ? "Admin" : "Viewer", permissions: {}, isAdmin, appUserRole: "rep",
    })],
  );
}

/** Sign in with a password on `host`; returns the session cookie value. */
async function signIn(email: string, host: string, ip: string): Promise<string> {
  const res = await inject(app, {
    method: "POST",
    url: "/api/auth/email/login",
    headers: { "x-forwarded-host": host, "x-forwarded-for": ip },
    body: { email, password: PASSWORD },
  });
  expect(res.status).toBe(200);
  const setCookie = ([] as string[]).concat((res.headers["set-cookie"] as string | string[]) ?? []);
  const match = setCookie.map((c) => new RegExp(`${SESSION_COOKIE}=([^;]+)`).exec(c)).find(Boolean);
  expect(match).toBeTruthy();
  return match![1];
}

function me(sid: string, host: string) {
  return inject(app, {
    method: "GET",
    url: "/api/auth/me",
    headers: { cookie: `${SESSION_COOKIE}=${sid}`, "x-forwarded-host": host },
  });
}

function as(sid: string, method: string, url: string, body?: unknown) {
  return inject(app, { method, url, headers: { cookie: `${SESSION_COOKIE}=${sid}` }, body });
}

type Row = { id: number; email: string; status: string; attempt_count: number };

async function cleanup(): Promise<void> {
  const emails = [ADMIN_EMAIL, VIEWER_EMAIL, OTHER_ADMIN_EMAIL, ASKER_EMAIL, DECLINED_EMAIL];
  await pool.query(
    `DELETE FROM app_sessions WHERE (sess::jsonb->>'email') = ANY($1)`, [emails],
  ).catch(() => {});
  await pool.query(`DELETE FROM audit_log WHERE actor_email = ANY($1)`, [emails]).catch(() => {});
  await pool.query(`DELETE FROM tenants WHERE domain = ANY($1)`, [[HOST, OTHER_HOST]]).catch(() => {});
  await pool.query(`DELETE FROM app_users WHERE email = ANY($1)`, [emails]).catch(() => {});
}

beforeAll(async () => {
  if (!dbAvailable) return;
  await cleanup();
  tenantId = await insertTenant(`it-access-${RUN}`, HOST);
  otherTenantId = await insertTenant(`it-access-other-${RUN}`, OTHER_HOST);
  adminRoleId = await insertRole(tenantId, "Admin", true);
  viewerRoleId = await insertRole(tenantId, "Viewer", false);
  const otherAdminRoleId = await insertRole(otherTenantId, "Admin", true);
  await seedMemberSession(ADMIN_SID, tenantId, adminRoleId, ADMIN_EMAIL, true);
  await seedMemberSession(VIEWER_SID, tenantId, viewerRoleId, VIEWER_EMAIL, false);
  await seedMemberSession(OTHER_ADMIN_SID, otherTenantId, otherAdminRoleId, OTHER_ADMIN_EMAIL, true);
  const hash = await hashPassword(PASSWORD);
  askerId = await insertUser(ASKER_EMAIL, hash);
  declinedId = await insertUser(DECLINED_EMAIL, hash);

  const authRouter = (await import("./auth")).default;
  const adminRouter = (await import("./admin")).default;
  app = express();
  app.set("trust proxy", 1);
  app.use(cookieParser());
  app.use(express.json());
  app.use("/api", authRouter);
  app.use("/api/admin", adminRouter);
});

afterAll(async () => {
  if (!dbAvailable) return;
  await cleanup();
});

// Hits the real Postgres pool — skipped when unreachable (see test-utils/dbAvailable.ts).
describe.skipIf(!dbAvailable)("workspace access requests", () => {
  let askerSid = "";
  let requestId = 0;

  it("records a non-member's sign-in on the workspace host as a pending request", async () => {
    askerSid = await signIn(ASKER_EMAIL, HOST, "10.9.0.1");
    const meRes = await me(askerSid, HOST);
    expect(meRes.status).toBe(200);
    expect((meRes.json as { tenantId: number | null }).tenantId).toBeNull();
    expect((meRes.json as { accessRequestStatus: string | null }).accessRequestStatus).toBe("pending");

    const list = await as(ADMIN_SID, "GET", "/api/admin/access-requests");
    expect(list.status).toBe(200);
    const row = (list.json as Row[]).find((r) => r.email === ASKER_EMAIL);
    expect(row?.status).toBe("pending");
    expect(row?.attempt_count).toBe(1);
    requestId = row!.id;
  });

  it("counts a repeat sign-in on the same request instead of adding a second one", async () => {
    // A new sign-in replaces the earlier workspace-less session.
    askerSid = await signIn(ASKER_EMAIL, HOST, "10.9.0.2");
    const list = await as(ADMIN_SID, "GET", "/api/admin/access-requests");
    const rows = (list.json as Row[]).filter((r) => r.email === ASKER_EMAIL);
    expect(rows).toHaveLength(1);
    expect(rows[0].attempt_count).toBe(2);
  });

  it("hides requests from non-admins and from other workspaces' admins", async () => {
    expect((await as(VIEWER_SID, "GET", "/api/admin/access-requests")).status).toBe(403);
    expect((await as(VIEWER_SID, "POST", `/api/admin/access-requests/${requestId}/approve`, { roleId: adminRoleId })).status).toBe(403);
    expect((await as(VIEWER_SID, "POST", `/api/admin/access-requests/${requestId}/deny`)).status).toBe(403);

    const otherList = await as(OTHER_ADMIN_SID, "GET", "/api/admin/access-requests");
    expect((otherList.json as Row[]).some((r) => r.email === ASKER_EMAIL)).toBe(false);
    expect((await as(OTHER_ADMIN_SID, "POST", `/api/admin/access-requests/${requestId}/approve`, { roleId: adminRoleId })).status).toBe(404);
    expect((await as(OTHER_ADMIN_SID, "POST", `/api/admin/access-requests/${requestId}/deny`)).status).toBe(404);
    const members = await pool.query(`SELECT 1 FROM tenant_members WHERE user_id = $1`, [askerId]);
    expect(members.rows).toHaveLength(0);
  });

  it("refuses to approve with a role from another workspace", async () => {
    const foreign = await pool.query<{ id: number }>(
      `SELECT id FROM tenant_roles WHERE tenant_id = $1 LIMIT 1`, [otherTenantId],
    );
    const res = await as(ADMIN_SID, "POST", `/api/admin/access-requests/${requestId}/approve`, { roleId: foreign.rows[0].id });
    expect(res.status).toBe(400);
  });

  it("approving adds the person as a member and lets their open session in", async () => {
    sentInvite.mockClear();
    const res = await as(ADMIN_SID, "POST", `/api/admin/access-requests/${requestId}/approve`, { roleId: viewerRoleId });
    expect(res.status).toBe(200);

    const members = await pool.query<{ role_id: number; accepted_at: Date | null }>(
      `SELECT role_id, accepted_at FROM tenant_members WHERE tenant_id = $1 AND user_id = $2`,
      [tenantId, askerId],
    );
    expect(members.rows).toHaveLength(1);
    expect(members.rows[0].role_id).toBe(viewerRoleId);
    expect(members.rows[0].accepted_at).not.toBeNull();
    expect(sentInvite).toHaveBeenCalledTimes(1);
    expect(sentInvite.mock.calls[0][0].inviteeEmail).toBe(ASKER_EMAIL);

    // No longer listed for review.
    const list = await as(ADMIN_SID, "GET", "/api/admin/access-requests");
    expect((list.json as Row[]).some((r) => r.email === ASKER_EMAIL)).toBe(false);

    // The session that was stuck on Access Pending is now in the workspace,
    // with the approved role — no sign-out needed.
    const meRes = await me(askerSid, HOST);
    const body = meRes.json as { tenantId: number | null; role: string; isAdmin: boolean; permissions: Record<string, boolean> };
    expect(body.tenantId).toBe(tenantId);
    expect(body.role).toBe("Viewer");
    expect(body.isAdmin).toBe(false);
    expect(body.permissions.pages).toBe(true);
  });

  it("does not let a pending session into a workspace it was not approved for", async () => {
    const sid = await signIn(DECLINED_EMAIL, HOST, "10.9.0.3");
    const meRes = await me(sid, OTHER_HOST);
    expect((meRes.json as { tenantId: number | null }).tenantId).toBeNull();
  });

  it("a declined request stays declined on later sign-ins and can still be approved", async () => {
    const list = await as(ADMIN_SID, "GET", "/api/admin/access-requests");
    const row = (list.json as Row[]).find((r) => r.email === DECLINED_EMAIL)!;
    expect(row.status).toBe("pending");

    expect((await as(ADMIN_SID, "POST", `/api/admin/access-requests/${row.id}/deny`)).status).toBe(200);
    const sid = await signIn(DECLINED_EMAIL, HOST, "10.9.0.4");
    const meRes = await me(sid, HOST);
    expect((meRes.json as { accessRequestStatus: string | null }).accessRequestStatus).toBe("denied");
    expect((meRes.json as { tenantId: number | null }).tenantId).toBeNull();
    expect((await pool.query(`SELECT 1 FROM tenant_members WHERE user_id = $1`, [declinedId])).rows).toHaveLength(0);

    expect((await as(ADMIN_SID, "POST", `/api/admin/access-requests/${row.id}/approve`, { roleId: viewerRoleId })).status).toBe(200);
    expect((await me(sid, HOST)).json).toMatchObject({ tenantId });
  });
});
