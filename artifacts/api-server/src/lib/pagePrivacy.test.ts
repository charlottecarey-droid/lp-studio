/**
 * Private pages: who is exempt, and which page ids a request "names".
 * The guard refuses a non-admin request naming a private page, so what counts
 * as naming one is the contract worth pinning. DB-free.
 */
import { describe, it, expect } from "vitest";
import { canSeePrivatePages, pageIdsNamedBy, visiblePagesSql, visiblePagesSqlFor } from "./pagePrivacy";
import type { AuthUser } from "../middleware/requireAuth";

const user = (over: Partial<AuthUser> = {}): AuthUser => ({
  userId: 1, email: "u@example.com", name: "U", tenantId: 1, role: "editor",
  permissions: {}, isAdmin: false, appUserRole: null, ...over,
});
const named = (path: string, query: unknown = {}, body: unknown = undefined) =>
  pageIdsNamedBy({ path, query, body } as never).sort((x, y) => x - y);

describe("canSeePrivatePages", () => {
  it("is admins and platform superadmins only", () => {
    expect(canSeePrivatePages(user({ isAdmin: true }))).toBe(true);
    expect(canSeePrivatePages(user({ appUserRole: "superadmin" }))).toBe(true);
    expect(canSeePrivatePages(user())).toBe(false);
    // Every page permission short of admin still isn't enough.
    expect(canSeePrivatePages(user({ permissions: { pages: true, "pages.publish": true, "pages.review": true, settings: true } }))).toBe(false);
    expect(canSeePrivatePages(undefined)).toBe(false);
  });
});

describe("visiblePagesSql", () => {
  it("adds the filter for non-admins only, with the alias given", () => {
    expect(visiblePagesSql(user(), "p")).toBe(" AND p.is_private = false");
    expect(visiblePagesSql(user())).toBe(" AND is_private = false");
    expect(visiblePagesSql(user({ isAdmin: true }), "p")).toBe("");
    expect(() => visiblePagesSql(user(), "p; drop")).toThrow();
  });
  it("never filters an anonymous (public) request", () => {
    expect(visiblePagesSqlFor({ authUser: undefined }, "p")).toBe("");
    expect(visiblePagesSqlFor({ authUser: user() }, "p")).toBe(" AND p.is_private = false");
  });
});

describe("pageIdsNamedBy", () => {
  it("reads the id from every route family that carries one in its path", () => {
    for (const path of [
      "/lp/pages/42", "/lp/pages/42/versions", "/lp/templates/42/preview", "/lp/analytics/pages/42/summary",
      "/lp/page-speed/42", "/lp/conversion-scoring/42", "/lp/programmatic/dtr-rules/42",
      "/lp/partner-rooms/42/settings", "/sales/pages/42/engagement", "/sales/hotlinks/page/42",
      "/sales/campaign-pages/links/42", "/sales/campaign-pages/stats/42", "/sales/web-one-pager/views/42",
    ]) expect(named(path), path).toEqual([42]);
  });

  it("ignores paths that only look similar", () => {
    for (const path of ["/lp/pages", "/lp/pages/deleted", "/lp/pages/privacy", "/lp/pages/performance/batch", "/lp/page-versions/42", "/sales/accounts/42/microsites"]) {
      expect(named(path), path).toEqual([]);
    }
  });

  it("reads ids from the query string and the JSON body, numbers or numeric strings", () => {
    expect(named("/lp/leads", { pageId: "7" })).toEqual([7]);
    expect(named("/sales/hotlinks", {}, { pageId: 7 })).toEqual([7]);
    expect(named("/lp/programmatic/publish-pages", {}, { pageIds: [1, "2", "x", -3, 4.5] })).toEqual([1, 2]);
    expect(named("/lp/pages", {}, { fromTemplateId: 9 })).toEqual([9]);
    expect(named("/lp/tests/3/variants", {}, { builderPageId: 5 })).toEqual([5]);
  });

  it("looks one level down for generation jobs and campaign metadata", () => {
    expect(named("/lp/generation-jobs", {}, { kind: "page", request: { prompt: "x", sourcePageId: 11, templateId: 12 } })).toEqual([11, 12]);
    expect(named("/sales/campaigns", {}, { name: "x", metadata: { pageId: 13 } })).toEqual([13]);
  });

  it("treats templateId as a page only on the page-building routes", () => {
    expect(named("/lp/generate-page", {}, { templateId: 5 })).toEqual([5]);
    expect(named("/sales/accounts/3/generate-microsite/jobs", {}, { templateId: 5 })).toEqual([5]);
    // On sales campaigns templateId is an email template, a different table.
    expect(named("/sales/campaigns", {}, { templateId: 5 })).toEqual([]);
  });

  it("copes with junk", () => {
    expect(named("/lp/leads", { pageId: ["1", "2"] }, "not an object")).toEqual([1, 2]);
    expect(named("/lp/leads", undefined, null)).toEqual([]);
  });
});
