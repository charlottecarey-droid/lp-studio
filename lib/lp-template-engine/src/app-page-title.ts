/**
 * Browser-tab and share-card titles for the authenticated tenant app shell.
 *
 * Format: `{Tenant} - {Page} | LP Studio`, e.g. "Dandy - Sales Console | LP Studio"
 * and "Dandy - Home | LP Studio" for the workspace root.
 *
 * Shared by the SPA (AppLayout sets document.title) and the api-server's
 * host-level share card (/api/lp/og-host-preview), so a link to any page on a
 * tenant's app domain unfurls with the same title the tab shows. Keep the list
 * in sync with the app routes in artifacts/lp-studio/src/App.tsx.
 */

// Ordered most-specific-prefix first so e.g. `/sales/contacts` resolves before
// the `/sales` console fallback.
export const APP_PAGE_NAMES: ReadonlyArray<readonly [string, string]> = [
  // — Sales Console —
  ["/sales/draft-email", "Sales Draft Email"],
  ["/sales/campaigns", "Sales Campaigns"],
  ["/sales/pages", "Sales Pages"],
  ["/sales/accounts", "Sales Accounts"],
  ["/sales/contacts", "Sales Contacts"],
  ["/sales/signals", "Sales Signals"],
  ["/sales/roi-calculator", "Sales ROI Calculator"],
  ["/sales/one-pager-templates", "Sales One-Pager Templates"],
  ["/sales/one-pager", "Sales One-Pager"],
  ["/sales/guide", "Sales Guide"],
  ["/sales/marketplace", "Sales Marketplace"],
  ["/sales/integrations", "Sales Integrations"],
  ["/sales/sfdc", "Salesforce Settings"],
  ["/sales/marketo", "Marketo Settings"],
  ["/sales/hubspot", "HubSpot Settings"],
  ["/sales/slack", "Slack Settings"],
  ["/sales", "Sales Console"],
  // — Settings —
  ["/settings/billing", "Billing"],
  ["/settings/team", "Team"],
  ["/settings/roles", "Roles"],
  ["/settings", "Settings"],
  // — Brand & Content —
  ["/brand", "Brand Settings"],
  ["/library", "Content Library"],
  // — Blocks —
  ["/block-defaults", "Block Defaults"],
  ["/custom-blocks", "Custom Blocks"],
  ["/blocks", "Blocks"],
  // — Platform —
  ["/analytics", "Analytics"],
  ["/forms-and-leads", "Forms & Leads"],
  ["/leads/legacy", "Leads"],
  ["/forms/legacy", "Forms"],
  ["/integrations", "Integrations"],
  ["/live-pages", "Live Pages"],
  ["/templates", "Templates"],
  ["/tests", "Tests"],
  ["/reviews", "Approvals"],
  ["/pages", "Pages"],
  // — Labs —
  ["/conversion-scoring", "Conversion Scoring"],
  ["/page-speed", "Page Speed"],
  ["/ad-map", "AdMap"],
  ["/programmatic", "Programmatic"],
];

/**
 * Map an app route to its human page name, or `null` when the route isn't a
 * known app-shell page (caller then keeps whatever title is already set).
 */
export function resolveAppPageName(rawPath: string): string | null {
  const path = ((rawPath || "/").split(/[?#]/)[0] || "/").replace(/\/+$/, "") || "/";
  if (path === "/") return "Home";
  for (const [prefix, name] of APP_PAGE_NAMES) {
    if (path === prefix || path.startsWith(prefix + "/")) return name;
  }
  return null;
}

/**
 * `{Tenant} - {Page} | LP Studio`. The tenant segment is dropped when the
 * brand has no name, so the title never reads " - Sales Console | LP Studio".
 */
export function buildAppDocumentTitle(brandName: string, pageName: string): string {
  const head = [(brandName ?? "").trim(), (pageName ?? "").trim()].filter(Boolean).join(" - ");
  return head ? `${head} | LP Studio` : "LP Studio";
}
