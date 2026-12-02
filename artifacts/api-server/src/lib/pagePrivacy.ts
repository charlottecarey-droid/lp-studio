/**
 * Private pages (migration 0177).
 *
 * `lp_pages.is_private = true` means only workspace admins (and platform
 * superadmins) see the page inside the app. Everyone else in the workspace
 * gets the same answers they would get if the page did not exist: it is left
 * out of lists and pickers, and reading or changing it by id answers 404.
 *
 * It does NOT change the public URL of a published page; that follows
 * `status` alone. Public, visitor-facing routes never consult this module.
 *
 * Three pieces, used together:
 *   - `canSeePrivatePages(user)`      who is exempt;
 *   - `visiblePagesWhere(user)` /
 *     `visiblePagesSql(user, alias)`  the filter for queries that list pages;
 *   - `privatePageGuard`              one middleware in front of every /lp
 *     and /sales route: refuses any request that names a private page by id
 *     (path, query string or JSON body). Routes that reach a page some other
 *     way (by slug, through another record) call `isPageHiddenFrom`.
 */
import type { NextFunction, Request, Response } from "express";
import { and, eq, type SQL } from "drizzle-orm";
import { lpPagesTable, pool } from "@workspace/db";
import type { AuthUser } from "../middleware/requireAuth";

/** Workspace admins and platform superadmins see private pages; nobody else does. */
export function canSeePrivatePages(user: AuthUser | undefined | null): boolean {
  if (!user) return false;
  return user.isAdmin === true || user.appUserRole === "superadmin";
}

/** Drizzle condition to AND into a query that lists pages. `undefined` for admins (no filter). */
export function visiblePagesWhere(user: AuthUser | undefined | null): SQL | undefined {
  return canSeePrivatePages(user) ? undefined : eq(lpPagesTable.isPrivate, false);
}

/**
 * "This workspace's pages, as this caller may see them": the tenant condition
 * plus the private filter, for route handlers. Use it in place of a bare
 * `eq(lpPagesTable.tenantId, tenantId)`.
 *
 * Anonymous requests (no `req.authUser`) get the tenant condition alone. The
 * only requests without a user are the public, visitor-facing routes, and
 * privacy never governs those: a published private page still serves.
 */
export function tenantPagesWhere(req: Pick<Request, "authUser">, tenantId: number): SQL {
  const mine = eq(lpPagesTable.tenantId, tenantId);
  if (!req.authUser || canSeePrivatePages(req.authUser)) return mine;
  return and(mine, eq(lpPagesTable.isPrivate, false)) as SQL;
}

/** Raw-SQL twin of `tenantPagesWhere`'s private part: "" for anonymous requests and admins. */
export function visiblePagesSqlFor(req: Pick<Request, "authUser">, alias = ""): string {
  return req.authUser ? visiblePagesSql(req.authUser, alias) : "";
}

/**
 * The same filter for hand-written SQL: `" AND p.is_private = false"` (or ""
 * for admins). `alias` is the lp_pages table alias used in the query, or ""
 * when the table has none. A constant fragment, never user input.
 */
export function visiblePagesSql(user: AuthUser | undefined | null, alias = ""): string {
  if (canSeePrivatePages(user)) return "";
  if (alias && !/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error("visiblePagesSql: bad alias");
  return ` AND ${alias ? `${alias}.` : ""}is_private = false`;
}

/** True when `pageId` is a private page this user may not see. Missing pages are not "hidden". */
export async function isPageHiddenFrom(user: AuthUser | undefined | null, pageId: number | null | undefined): Promise<boolean> {
  if (canSeePrivatePages(user)) return false;
  if (pageId == null || !Number.isInteger(pageId) || pageId <= 0) return false;
  const r = await pool.query(`SELECT is_private FROM lp_pages WHERE id = $1`, [pageId]);
  return r.rows[0]?.is_private === true;
}

/** Of `pageIds`, the ones this user may not see. Empty for admins. */
export async function hiddenPageIds(user: AuthUser | undefined | null, pageIds: readonly number[]): Promise<Set<number>> {
  const ids = [...new Set(pageIds.filter((n) => Number.isInteger(n) && n > 0))];
  if (canSeePrivatePages(user) || ids.length === 0) return new Set();
  const r = await pool.query(`SELECT id FROM lp_pages WHERE id = ANY($1::int[]) AND is_private = true`, [ids]);
  return new Set(r.rows.map((row: { id: number }) => row.id));
}

/**
 * Every way a request can name a page by id, read in one place so by-id
 * routes don't each need their own check.
 *
 * Paths: the page routes themselves plus the other route families whose path
 * carries a page id (a template id is a page id too).
 */
const PAGE_ID_PATHS: readonly RegExp[] = [
  /^\/lp\/pages\/(\d+)(?:\/|$)/,
  /^\/lp\/templates\/(\d+)(?:\/|$)/,
  /^\/lp\/analytics\/pages\/(\d+)(?:\/|$)/,
  /^\/lp\/page-speed\/(\d+)(?:\/|$)/,
  /^\/lp\/conversion-scoring\/(\d+)(?:\/|$)/,
  /^\/lp\/programmatic\/dtr-rules\/(\d+)(?:\/|$)/,
  /^\/lp\/partner-rooms\/(\d+)(?:\/|$)/,
  /^\/sales\/pages\/(\d+)(?:\/|$)/,
  /^\/sales\/hotlinks\/page\/(\d+)(?:\/|$)/,
  /^\/sales\/campaign-pages\/(?:links|stats)\/(\d+)(?:\/|$)/,
  /^\/sales\/web-one-pager\/views\/(\d+)(?:\/|$)/,
];
/** Query-string and JSON-body fields that hold a page id (or a list of them). */
const PAGE_ID_FIELDS = [
  "pageId", "pageIds", "sourcePageId", "fromTemplateId", "builderPageId", "styleTemplatePageId",
] as const;
/**
 * `templateId` / `includeId` mean a page only on the page-building routes;
 * elsewhere (sales campaigns) `templateId` is an email template, a different
 * table whose ids must not be mistaken for page ids.
 */
const TEMPLATE_ID_FIELDS = ["templateId", "includeId"] as const;
const TEMPLATE_IS_PAGE = /^\/(?:lp\/|sales\/accounts\/|sales\/microsite\/)/;

function collectIds(from: unknown, into: number[], withTemplateIds: boolean): void {
  if (!from || typeof from !== "object" || Array.isArray(from)) return;
  const o = from as Record<string, unknown>;
  for (const key of withTemplateIds ? [...PAGE_ID_FIELDS, ...TEMPLATE_ID_FIELDS] : PAGE_ID_FIELDS) {
    const v = o[key];
    for (const one of Array.isArray(v) ? v.slice(0, 1000) : [v]) {
      const n = typeof one === "number" ? one : typeof one === "string" && /^\d{1,15}$/.test(one.trim()) ? Number(one.trim()) : NaN;
      if (Number.isInteger(n) && n > 0) into.push(n);
    }
  }
}

/** The page ids a request names: in its path, its query string, or its JSON body. */
export function pageIdsNamedBy(req: Pick<Request, "path" | "query" | "body">): number[] {
  const ids: number[] = [];
  for (const re of PAGE_ID_PATHS) {
    const m = re.exec(req.path);
    if (m) ids.push(Number.parseInt(m[1], 10));
  }
  const t = TEMPLATE_IS_PAGE.test(req.path);
  collectIds(req.query, ids, t);
  const body = req.body as Record<string, unknown> | undefined;
  collectIds(body, ids, t);
  // One level down: generation jobs wrap the request, campaigns keep the page in metadata.
  collectIds(body?.request, ids, t);
  collectIds(body?.metadata, ids, t);
  return ids;
}

/**
 * Mounted once, right after the auth gate in routes/index.ts, ahead of every
 * /lp and /sales router. A logged-in non-admin whose request names a private
 * page (see `pageIdsNamedBy`) gets the same 404 a missing page gives, whatever
 * the route: builder load, save, copy, history, comments, share links,
 * exports, analytics, hotlinks, "use this page as the source"...
 *
 * Anonymous requests pass through untouched: the only ones that reach here
 * are public routes, which privacy doesn't govern. Fails closed: if the
 * lookup errors, the request is refused.
 */
export async function privatePageGuard(req: Request, res: Response, next: NextFunction): Promise<void> {
  const user = req.authUser;
  if (!user || canSeePrivatePages(user)) { next(); return; }
  const ids = pageIdsNamedBy(req);
  if (ids.length === 0) { next(); return; }
  try {
    if ((await hiddenPageIds(user, ids)).size > 0) {
      res.status(404).json({ error: "Page not found" });
      return;
    }
  } catch (err) {
    console.error("[privatePageGuard] lookup failed:", String(err));
    res.status(503).json({ error: "Couldn't check access to this page. Try again." });
    return;
  }
  next();
}
