import { Router, type IRouter } from "express";
import healthRouter from "./health";
import lpRouter from "./lp";
import storageRouter from "./storage";
// dsoRouter intentionally NOT imported/mounted. The /api/dso/* surface is a
// generic CRUD/storage/functions proxy built for the cancelled standalone
// Dandy DSO migration (task #27) and has no per-tenant scoping — the dso_*
// tables don't carry a tenant_id column. The lp-studio frontend has zero
// callers. Leaving it mounted = any authenticated user from any tenant
// could read, write, or delete every other tenant's DSO data, trigger
// outbound email through configured providers, and bounce visitors through
// an open-redirect tracker on the primary domain. The file at
// `routes/dso/index.ts` is kept on disk (unreferenced) so the code can be
// resurrected per-tenant if/when DSO is rebuilt. Do not re-mount without
// adding tenant_id columns + scoped queries first.
import salesRouter from "./sales";
import videoRouter from "./video";
import authRouter from "./auth";
import adminRouter from "./admin";
import supportTicketsRouter from "./supportTickets";
import blockCatalogRouter from "./blockCatalog";
import pageRecipesRouter from "./pageRecipes";
import tenantBlockLibraryRouter from "./tenantBlockLibrary";
import tenantBlockGovernanceRouter from "./tenantBlockGovernance";
import webhooksRouter from "./webhooks";
import embedRouter from "./embed";
import cspReportRouter from "./cspReport";
import billingRouter from "./billing";
import notificationsRouter from "./notifications";
import { requireAuth } from "../middleware/requireAuth";
import { privatePageGuard } from "../lib/pagePrivacy";
import mcpRouter from "./mcp";

const router: IRouter = Router();

// Public LP paths — called from unauthenticated landing pages / review links.
// Each entry is matched against (method, path). Use "*" for any method.
// Exported so the requirePlanFeature integration test can verify that the
// public /sales/* paths (email link tracking, unsubscribe, Resend webhook)
// stay in the allowlist as the surface evolves.
export const LP_PUBLIC: { method: string; pattern: RegExp }[] = [
  { method: "*",    pattern: /^\/lp\/track/ },
  { method: "POST", pattern: /^\/lp\/room\/(state|access|task|upload|request|choice|contact|practices|practice-map|practices-export|practice-ids|practices-wave|welcome-kit|win|win\/like|win\/comment|win-image|asset|view|scorecard-check|plan-edit|plan-delete|request-update|roster-template|invite)$/ }, // POST /lp/room/* — partner-room visitor actions; each proves identity itself (personal link or emailed room token). The tenant-side routes live under /lp/partner-rooms and stay auth-gated
  { method: "GET",  pattern: /^\/lp\/google\/callback$/ }, // GET /lp/google/callback — Google OAuth redirect for "Connect Google"; self-authenticating via HMAC-signed state (10-min TTL, tenant + user embedded). MUST be public: the redirect can land on a host with no session cookie.
  { method: "GET",  pattern: /^\/lp\/room\/calendar\.ics$/ }, // GET /lp/room/calendar.ics?pageId= — the room's calendar feed for calendar apps (events come from the public page)
  { method: "*",    pattern: /^\/lp\/page\// },           // GET /lp/page/:slug (variant config for public viewer)
  { method: "GET",  pattern: /^\/lp\/preview\// },        // GET /lp/preview/:slug — does its own auth-or-token check; must skip blanket auth so unauth requests 404 instead of 401 (no enumeration)
  { method: "GET",  pattern: /^\/lp\/og-card-data\// },   // GET /lp/og-card-data/:slug — data for the designed OG share card (/og-card/:slug); same auth-or-token check as /lp/preview, and the headless capture loads it with only a reviewToken
  { method: "GET",  pattern: /^\/lp\/fonts\/[\w.-]+$/ }, // GET /lp/fonts/:file — stable-URL brand font files (fixed allowlist, CORS open) for custom HTML blocks and exported pages
  { method: "GET",  pattern: /^\/lp\/brand$/ },           // GET /lp/brand — brand for the published page (tenant resolved from host)
  { method: "POST", pattern: /^\/lp\/media\/shared\/upload$/ }, // POST /lp/media/shared/upload — superadmin only (requireSuperadmin)
  { method: "POST", pattern: /^\/lp\/leads$/ },           // POST /lp/leads (form submissions)
  { method: "POST", pattern: /^\/lp\/chat-capture$/ },    // POST /lp/chat-capture — published-page lead-capture bot (fail-closed: page must be published AND contain a chat-capture block; per-IP rate limit + turn caps in the route)
  { method: "POST", pattern: /^\/lp\/heatmap$/ },         // POST /lp/heatmap — anonymous visitor click/scroll ingest from published pages. Aggregate GET /lp/pages/:id/heatmap stays auth-gated.
  { method: "GET",  pattern: /^\/lp\/gifts\/(availability|order-status|fallback)$/ }, // GET /lp/gifts/availability + /order-status + /fallback (gift cards offered when a page's gifts are all gone) — public read-only gift stock / ship status from the vendor order sheet (booleans, gift names and a ship date only; fails open)
  { method: "GET",  pattern: /^\/lp\/forms\/\d+$/ },      // GET /lp/forms/:id — public form config for landing page rendering (writes still require auth)
  { method: "*",    pattern: /^\/lp\/review\// },         // GET/PATCH /lp/review/:token
  { method: "GET",  pattern: /^\/lp\/resolve-token\// },  // GET /lp/resolve-token/:token
  { method: "*",    pattern: /^\/lp\/personalized\// },   // personalized link tracking
  { method: "POST", pattern: /^\/lp\/rss\/parse$/ },      // POST /lp/rss/parse — public RSS proxy/parser for content-series live sync
  { method: "GET",  pattern: /^\/lp\/podcast-availability$/ }, // GET /lp/podcast-availability?sheetId=…&tab=… — public Google Sheets-backed slot picker for content-series guest forms
  { method: "GET",  pattern: /^\/lp\/og-preview\// },     // GET /lp/og-preview/:slug — OG meta HTML for social bots
  { method: "GET",  pattern: /^\/lp\/og-host-preview$/ }, // GET /lp/og-host-preview — host-level OG meta HTML (no slug); tenant brand-settings default share card for bots scraping a tenant/Dandy host root (task #999)
  { method: "GET",  pattern: /^\/lp\/content-series\/unsubscribe$/ }, // GET /lp/content-series/unsubscribe?token=… — one-click lead opt-out from episode emails
  { method: "*",    pattern: /^\/lp\/robots\.txt$/ },     // GET/HEAD /lp/robots.txt — host-scoped robots.txt (crawlers; proxied from /robots.txt by tenant-host-router)
  { method: "*",    pattern: /^\/lp\/sitemap\.xml$/ },    // GET/HEAD /lp/sitemap.xml — host-scoped sitemap of indexable published pages
  { method: "*",    pattern: /^\/lp\/rendered\// },       // GET/HEAD /lp/rendered/:slug — prerendered published HTML (task #364). MUST be `*`, not `"GET"`: bot user-agents (Slackbot health-pings, CDN cache-warmers, link-preview HEAD probes) hit this endpoint with HEAD before GET. A `method: "GET"` allowlist entry rejects HEAD with 401 from requireAuth, which silently turns previewers + bots into 401 responses while real browser GETs work — making the bug invisible in dev.
  { method: "GET",  pattern: /^\/lp\/public-pages$/ },    // GET /lp/public-pages?tag=… — tenant-scoped, published-only page list for the Story Hub block on published landing pages
  { method: "GET",  pattern: /^\/lp\/plan-config$/ },
  { method: "GET",  pattern: /^\/lp\/beta-offer$/ },    // GET /lp/beta-offer — public founding-beta spots remaining (marketing site); reports the same cap signup enforces     // GET /lp/plan-config — public, live (SuperAdmin-editable) plan/pricing config for app billing/upgrade surfaces
  { method: "GET",  pattern: /^\/lp\/featured-templates$/ }, // GET /lp/featured-templates — public, CORS; SuperAdmin-editable list of homepage featured templates (marketing site reads this, falls back to built-in list)
  { method: "GET",  pattern: /^\/lp\/homepage-og$/ },        // GET /lp/homepage-og — public; SuperAdmin-editable marketing homepage share card (OG) config (marketing site reads this, falls back to built-in defaults)
  { method: "GET",  pattern: /^\/lp\/announcement-banner$/ }, // GET /lp/announcement-banner — public; SuperAdmin-editable slim promo bar at the top of the marketing homepage (marketing site reads this, renders only when enabled + filled)
  { method: "*",    pattern: /^\/lp\/blog\/sitemap\.xml$/ },  // GET/HEAD /lp/blog/sitemap.xml — public; apex blog sitemap of published posts (matched before /posts/:slug below)
  { method: "GET",  pattern: /^\/lp\/blog\/posts$/ },         // GET /lp/blog/posts — public; first-party marketing blog index (published only), CORS-read by the apex marketing app
  { method: "GET",  pattern: /^\/lp\/blog\/posts\/[^/]+$/ },  // GET /lp/blog/posts/:slug — public; a single published blog post
  { method: "GET",  pattern: /^\/lp\/blog\/preview\/\d+$/ },  // GET /lp/blog/preview/:id?token= — render-exact preview of ANY post (incl. draft/scheduled) for the superadmin editor; gated by a signed short-lived HMAC token (NOT status), so unpublished content is never exposed without a freshly-minted token
  { method: "GET",  pattern: /^\/lp\/page-og\/[a-z-]+$/ },    // GET /lp/page-og/:key — public; SuperAdmin-editable marketing page share card (OG) config for secondary routes (features/pricing/for-marketing/for-sales/compare); marketing site reads this, falls back to built-in defaults
  { method: "GET",  pattern: /^\/lp\/global-templates\/\d+\/preview$/ }, // GET /lp/global-templates/:id/preview — public blocks for a DB-backed GLOBAL template, so the homepage preview iframe can render featured cards pointing at global templates (global-only; tenant templates never served)
  { method: "GET",  pattern: /^\/sales\/resolve\// },     // GET /sales/resolve/:token — visited by contacts from email (no auth)
  { method: "GET",  pattern: /^\/sales\/track\// },        // GET /sales/track/click-hotlink, /sales/track/open — click/open tracking from emails
  { method: "*",    pattern: /^\/sales\/unsubscribe$/ },  // GET/POST /sales/unsubscribe — one-click unsubscribe links from emails
  { method: "POST", pattern: /^\/sales\/webhooks\// },    // POST /sales/webhooks/resend — Resend delivery/bounce/complaint events (signature verified)
  { method: "GET",  pattern: /^\/sales\/slack\/callback$/ }, // Slack OAuth redirect — self-authenticating via HMAC-signed state (10-min TTL, tenantId embedded). MUST be public: the redirect can land in a browser context without the app session (e.g. Slack's own app/webview finishes the consent), and requireAuth would 401 the round-trip.
  { method: "GET",  pattern: /^\/sales\/sfdc\/callback$/ },  // Salesforce OAuth redirect — same signed-state construction as the Slack callback, same reason to be public.
  { method: "*",    pattern: /^\/webhooks\// },           // POST /webhooks/rb2b, /webhooks/apollo — third-party visitor identification
  { method: "GET",  pattern: /^\/lp\/test-sentry-error$/ }, // dev-only — guarded by NODE_ENV in the route module itself
];

// Auth guard for /lp/* and /sales/* (applied before the routers)
router.use((req, _res, next) => {
  const path = req.path;
  const isProtected =
    path.startsWith("/lp/") || path.startsWith("/sales/");
  const isPublic = LP_PUBLIC.some(
    (e) => (e.method === "*" || e.method === req.method) && e.pattern.test(path),
  );
  if (!isProtected || isPublic) {
    return next();
  }
  return requireAuth(req, _res, next);
});

// Private pages: a logged-in non-admin whose request names a private page by
// id (path, query string or JSON body) gets a 404, on every /lp and /sales
// route below. No-op for anonymous (public) requests. See lib/pagePrivacy.ts.
router.use(privatePageGuard);

router.use(healthRouter);
router.use(cspReportRouter);
// Third-party agenda embeds — public by construction (the /embed/ prefix is
// outside the /lp/ + /sales/ auth guard above); rate-limited in the router.
router.use(embedRouter);
// Note: /api/tenant-by-host was removed when task #364 switched R2 keying
// from `<tenantId>/<slug>` to `<host>/<slug>`. The CF worker no longer
// needs a host→tenant lookup — see cloudflare/og-bot-router/worker.js.
router.use(authRouter);
// Claude connector: MCP endpoint + its OAuth server. Auth is per-route
// (bearer token on /mcp, session on the consent/connections endpoints).
router.use(mcpRouter);
router.use(lpRouter);
router.use(storageRouter);
// Sales Console is a paid tier feature, but a couple of sub-surfaces
// (templates today, possibly more later) are shared with Marketing and
// must stay open on every plan. The plan gate therefore lives INSIDE
// sales/index.ts, mounted after the always-open sub-routers and before
// everything that is genuinely Sales-Console-only. The gate is a no-op
// when req.authUser is unset, so public /sales/* paths exempted from
// requireAuth via LP_PUBLIC above (email link tracking, unsubscribe,
// Resend webhook) keep working for anonymous visitors regardless of
// tenant plan.
router.use("/sales", salesRouter);
router.use(videoRouter);
// blockCatalogRouter must be mounted BEFORE the "/admin" adminRouter mount.
// adminRouter contains a wildcard `router.use(requireAuth)` at admin.ts:707
// that 401s any request hitting the /admin prefix without a logged-in
// session — even if the request was actually destined for a sibling router
// with its own gate (here: blockCatalogRouter, which uses requireSuperadmin
// for the superadmin /admin/block-catalog endpoints). Mounting
// blockCatalogRouter first lets its specific routes match before
// adminRouter gets a chance to swallow the request.
router.use(blockCatalogRouter);
// Same constraint as blockCatalogRouter: its /admin/page-recipes paths
// (requireSuperadmin) MUST match before adminRouter's blanket requireAuth.
router.use(pageRecipesRouter);
router.use(tenantBlockLibraryRouter);
router.use(tenantBlockGovernanceRouter);
// notificationsRouter owns /notifications/* (requireAuth) AND
// /admin/notification-templates (requireSuperadmin). Like blockCatalogRouter it
// MUST mount before adminRouter so its specific /admin paths match before
// adminRouter's blanket requireAuth wildcard swallows them.
router.use(notificationsRouter);
// Superadmin support desk (/admin/support-*): requireSuperadmin per route,
// mounted before adminRouter for the same wildcard-requireAuth reason.
router.use(supportTicketsRouter);
router.use("/admin", adminRouter);
router.use("/webhooks", webhooksRouter);
// Task #425 — self-serve billing. The /billing/* prefix is NOT covered by
// the LP/sales auth guard above; billingRouter applies `requireAuth` to
// its own handlers internally so `req.authUser` is always populated.
// Webhook receiver is NOT here — it's mounted on `app` directly in
// app.ts, before express.json(), so signature verification works.
router.use(billingRouter);

export default router;
