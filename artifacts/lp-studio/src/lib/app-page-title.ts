/**
 * Browser-tab / share-card titles for the authenticated tenant app shell:
 * `{Tenant} - {Page} | LP Studio` (e.g. "Dandy - Sales Console | LP Studio").
 *
 * The route map and formatter live in @workspace/lp-template-engine so the
 * api-server's host share card (/api/lp/og-host-preview) uses the exact same
 * titles. Add new app routes there.
 */
export { APP_PAGE_NAMES, resolveAppPageName, buildAppDocumentTitle } from "@workspace/lp-template-engine";
