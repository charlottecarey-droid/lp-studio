import { pgTable, text, serial, timestamp, jsonb, boolean, integer, index, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { sql } from "drizzle-orm";
import { z } from "zod/v4";

export const lpPagesTable = pgTable("lp_pages", {
  id: serial("id").primaryKey(),
  tenantId: integer("tenant_id").notNull(),
  title: text("title").notNull(),
  // Slug is unique *per tenant*, not globally — see uniqueIndex below.
  // Two tenants can each have a page named "pricing" or "envisage-dandy-partnership".
  slug: text("slug").notNull(),
  blocks: jsonb("blocks").notNull().default([]),
  status: text("status").notNull().default("draft"),
  customCss: text("custom_css").notNull().default(""),
  metaTitle: text("meta_title").notNull().default(""),
  metaDescription: text("meta_description").notNull().default(""),
  ogImage: text("og_image").notNull().default(""),
  // Auto-generated designed share card (Aug 2026, replaces raw page
  // screenshots as the OG fallback). NULLABLE + separate from `ogImage` on
  // purpose: `ogImage` stays the user's explicit choice (SEO panel upload or
  // builder auto-fill), `ogCardImage` is system-owned so a design change can
  // regenerate every card without clobbering anything a human picked.
  // `ogCardVersion` records which card design captured it; when it's behind
  // the api-server's CURRENT_OG_CARD_VERSION the next email-preview copy
  // lazily re-captures instead of serving the stale design.
  ogCardImage: text("og_card_image"),
  ogCardVersion: integer("og_card_version"),
  // Per-page card copy overrides (Aug 2026). NULL = derive from the page's
  // lead block / meta cascade; set when the derived hero copy reads wrong on
  // the card. Any content-affecting PUT clears og_card_image so the next
  // email-preview copy re-captures with the current copy.
  ogCardHeadline: text("og_card_headline"),
  ogCardSubheadline: text("og_card_subheadline"),
  ogCardBackground: text("og_card_background"),
  /** '' / NULL = auto-detect from page content, 'none' = never show a partner
   *  mark, anything else = an explicit image URL. */
  ogCardPartnerLogo: text("og_card_partner_logo"),
  /** Caption on the link under the pasted card. NULL = built-in default. */
  ogCardLinkLabel: text("og_card_link_label"),
  // What the "Copy email preview" embed links its image to: the designed
  // card ('card', default) or the page's explicit og_image ('og').
  emailEmbedSource: text("email_embed_source").notNull().default("card"),
  // Per-page robots overrides (task #494). TRI-STATE — intentionally NULLABLE
  // with no DB default: NULL = inherit the tenant default
  // (tenants.settings.seo.*), true = force allow, false = force deny. The
  // resolved <meta name="robots"> is computed in application code
  // (resolveRobotsMeta in @workspace/lp-template-engine), never at the DB
  // layer, so the "inherit" state is preserved.
  allowIndexing: boolean("allow_indexing"),
  allowFollowing: boolean("allow_following"),
  animationsEnabled: boolean("animations_enabled").notNull().default(true),
  smoothScroll: boolean("smooth_scroll").notNull().default(true),
  // Page-level opt-in for the cookie-consent banner (Aug 2026). The index.html
  // consent bootstrap no longer auto-shows its banner; the published-page
  // viewer calls window.__lpConsent.showBanner() only when this is true.
  // Default false = no banner (the GTM stack on lp.meetdandy.com already
  // ships OneTrust, so the built-in banner was double-bannering).
  showCookieBanner: boolean("show_cookie_banner").notNull().default(false),
  pageVariables: jsonb("page_variables").default({}),
  // Page-level default CTA (unified CTA architecture, Phase 1). ADDITIVE +
  // NULLABLE: NULL = no page-level CTA (every block falls straight through to
  // its own CTA or the tenant default). When set, holds a normalized `CtaConfig`
  // (src/lib/cta/ctaConfig.ts) that sits BETWEEN the tenant default and each
  // block override in the resolver hierarchy. Existing pages are unaffected
  // (they stay NULL) and the renderer only consults it when a block has no
  // CTA of its own, so published pages keep rendering exactly as today.
  ctaDefault: jsonb("cta_default"),
  // NULLABLE: NULL = the page renders with the tenant's BrandConfig untouched.
  // When set, holds a whitelisted Partial<BrandConfig> of VISUAL tokens
  // ("Match style from URL", brand-fidelity July 2026) that the viewer/builder
  // merge over the brand at render time — colors, fonts, button styling, card
  // radius/shadow, layout density. Written only by the page-style-from-url
  // route (which extracts them via the brand-import orchestrator) and cleared
  // by its DELETE; sanitized again at render by
  // artifacts/lp-studio/src/lib/page-style-overrides.ts, so a stale or
  // hand-edited value can restyle a page but never change content or CTAs.
  styleOverrides: jsonb("style_overrides"),
  accountId: integer("account_id"),           // internal FK (may be null after re-sync)
  sfdcAccountId: text("sfdc_account_id"),     // stable SFDC Account ID (e.g. 001xxx)
  mode: text("mode").notNull().default("marketing"),  // "marketing" | "sales"
  createdBy: text("created_by"),
  updatedBy: text("updated_by"),
  // Private pages (Dec 2026). true = only workspace admins (and platform
  // superadmins) see this page inside the app: lists, pickers, the builder,
  // the API by id. It does NOT affect the public URL, which follows `status`.
  // Enforced by artifacts/api-server/src/lib/pagePrivacy.ts.
  isPrivate: boolean("is_private").notNull().default(false),
  isTemplate: boolean("is_template").notNull().default(false),
  templateLabel: text("template_label"),
  templateDescription: text("template_description"),
  // Create-microsite dropdown gating (task #1219). Tri-state:
  //   NULL  = auto — fall back to the computed compatibility default
  //           (getMicrositeTemplateCompatibility(blocks).compatible).
  //   true  = admin force-enabled in the create-microsite dropdown.
  //   false = admin force-disabled.
  // Effective visibility = micrositeEnabled ?? computed compatibility.
  micrositeEnabled: boolean("microsite_enabled"),
  // Template-gallery preview thumbnail (task #736). A thum.io screenshot URL
  // captured from this page's /preview/:slug render, distinct from `ogImage`
  // (which is the social/share card). NULL = never captured → the gallery
  // falls back to ogImage, then to a gradient placeholder. `thumbnailCapturedAt`
  // drives both cache-busting (the captured thum.io target carries ?v=<ts>) and
  // the "Capturing preview…" shimmer for freshly-created templates.
  thumbnailUrl: text("thumbnail_url"),
  thumbnailCapturedAt: timestamp("thumbnail_captured_at", { withTimezone: true }),
  // Cross-tenant template visibility. When isGlobal=true, this template is
  // visible to every tenant whose settings.industry matches `industry` (or any
  // tenant if `industry` is null). Tenant-owned templates (isGlobal=false) are
  // visible only to their owning tenant. See routes/lp/templates.ts.
  isGlobal: boolean("is_global").notNull().default(false),
  industry: text("industry"),
  // All-in-one template intent selection (June 2026). Meaningful only on
  // template rows (isTemplate=true); regular pages keep the defaults.
  //   category      — coarse intent bucket ("storefront", "content-series",
  //                   "blog", "business-case", "event", "restaurant",
  //                   "portfolio", "services", "saas-launch", "generic").
  //                   NULL = untagged.
  //   keywords      — jsonb string[] of intent phrases matched against the
  //                   user's generation prompt (lib/ai-prompts/template-intent.ts).
  //                   NULL = never intent-matched.
  //   isAllInOne    — monolithic single-block templates and curated
  //                   multi-block recipes whose structure must not gain extra
  //                   blocks. Only these rows enter the intent selector's
  //                   candidate set in generate-page.ts.
  category: text("category"),
  keywords: jsonb("keywords"),
  isAllInOne: boolean("is_all_in_one").notNull().default(false),
  audienceType: text("audience_type"),  // "dso-corporate" | "dso-practice" | "independent"
  segmentId: text("segment_id"),        // brand segment ID applied to this page
  // Template eligibility (June 2026). Meaningful only on template rows
  // (isTemplate=true); regular pages keep the defaults. All three are ADDITIVE,
  // NULLABLE, and FAIL-OPEN — an empty/null constraint means "ANY" (no
  // restriction), so existing templates with these unset remain usable
  // everywhere. They DECLARE where a template is allowed to be auto-recommended;
  // the eligibility engine (lib/ai-prompts/template-eligibility.ts) gates
  // AUTO-recommendation against them. Manual template selection is unaffected.
  //   eligibleSegments      — jsonb string[] of segment names/ids the template
  //                           may be used for. NULL/empty = ANY segment.
  //   eligiblePersonas      — jsonb string[] of personas it's appropriate for.
  //                           NULL/empty = ANY persona.
  //   eligibleFunnelStages  — jsonb string[] of funnel stages/motions it fits.
  //                           NULL/empty = ANY. The ALLOWED set (vs. funnelStage,
  //                           the PRIMARY stage). Defaults to [funnelStage] when
  //                           only the singular primary is known.
  //   funnelStage           — the template's PRIMARY funnel stage (singular).
  //                           Previously derived client-side from the seed; now
  //                           persisted so tenant templates participate too.
  eligibleSegments: jsonb("eligible_segments"),
  eligiblePersonas: jsonb("eligible_personas"),
  eligibleFunnelStages: jsonb("eligible_funnel_stages"),
  funnelStage: text("funnel_stage"),
  // Page-review workflow (task #108). status may be "draft" | "pending_review" | "published".
  // The review-related columns are nullable and only populated while a review is in flight
  // or after a decision has been made. asanaTaskId stores the GID of the open Asana review
  // task so approve/reject can comment+complete it; nulled out after the task closes.
  submittedForReviewAt: timestamp("submitted_for_review_at", { withTimezone: true }),
  submittedByUserId: integer("submitted_by_user_id"),
  // Stored as the reviewer's email (text) so it can be displayed without an extra
  // join. Matches the convention already used by `createdBy` / `updatedBy` above.
  lastReviewDecisionBy: text("last_review_decision_by"),
  lastReviewDecisionAt: timestamp("last_review_decision_at", { withTimezone: true }),
  lastReviewNote: text("last_review_note"),
  asanaTaskId: text("asana_task_id"),
  // Task #379 — per-page asset-health record written by the scheduled
  // canary in `assetHealthCheck.ts`. NULL = never checked. Shape:
  //   { checked: number, brokenAssets: string[], host: string, hadHtml: boolean }
  // "healthy" is derived (hadHtml && checked > 0 && brokenAssets.length === 0).
  assetHealthCheckedAt: timestamp("asset_health_checked_at", { withTimezone: true }),
  assetHealthResult: jsonb("asset_health_result"),
  // Strict Facts — persistent per-page list of normalized quote fact-forms that
  // are TRUSTED (never flagged) because they came from the per-request
  // generation reference URL (urlSourcedFacts). Detection at generation time has
  // the URL context; the later /fact-flags/sync re-detect does NOT, so the trust
  // signal is persisted here and re-applied on every sync. Array of
  // `normalizedFormFor("quote", …)` strings. Empty for pages with no url-sourced
  // facts.
  trustedFactForms: jsonb("trusted_fact_forms").notNull().default([]),
  // Generation annotations stash (builder UX #6, July 2026). ADDITIVE +
  // NULLABLE: NULL = not AI-generated (or predates the column). Written once
  // by POST /lp/pages from the generation result; read by the builder so the
  // pre-publish check can surface the advisory notes that were previously
  // shown only in the Watch-It-Build receipt and then dropped. Shape:
  //   { imageFitFlags: ImageFitFlag[], critiqueAnnotations: CritiqueAnnotation[] }
  generationAnnotations: jsonb("generation_annotations"),
  /** Opaque key that lets a personalized LINK select this page inside a
   *  website embed (migration 0138) — the same contract as
   *  `sales_event_agendas.embed_token` (0135), generalized from agendas to
   *  any page so one snippet on a customer's site can render a different
   *  page per visitor.
   *
   *  A token rather than the slug because these appear in URLs handed to
   *  named accounts, and slugs read like `acme-corp-welcome`: the slug
   *  would publish the account list to anyone who collects the links.
   *
   *  Minted on demand (nobody needs one until a link is copied) and never
   *  rotated, because links live in emails we can't edit after sending. */
  embedToken: text("embed_token"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (table) => [
  // Per-tenant uniqueness: each tenant can have its own page named "pricing".
  uniqueIndex("lp_pages_tenant_slug_unique").on(table.tenantId, table.slug),
  // Globally unique BY DESIGN: the embed redirect resolves a token with no
  // tenant in hand, then verifies the request host's tenant against the
  // page's. Same rationale as 0135.
  uniqueIndex("lp_pages_embed_token_key")
    .on(table.embedToken)
    .where(sql`${table.embedToken} IS NOT NULL`),
]);

export const insertLpPageSchema = createInsertSchema(lpPagesTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertLpPage = z.infer<typeof insertLpPageSchema>;
export type LpPage = typeof lpPagesTable.$inferSelect;
