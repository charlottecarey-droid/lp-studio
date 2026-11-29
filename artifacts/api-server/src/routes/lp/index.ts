import { Router } from "express";
import testsRouter from "./tests";
import variantsRouter from "./variants";
import trackingRouter from "./tracking";
import reportNotesRouter from "./report-notes";
import resultsRouter from "./results";
import brandRouter from "./brand";
import pagesRouter from "./pages";
import pageVersionsRouter from "./page-versions";
import fontsRouter from "./fonts";
import collaborationRouter from "./collaboration";
import analyticsRouter from "./analytics";
import chatAnalyticsRouter from "./chat-analytics";
import libraryRouter from "./library";
import proofPointsRouter from "./proof-points";
import proofPointsImportRouter from "./proof-points-import";
import logoLibraryRouter from "./logo-library";
import betaOfferRouter from "./beta-offer";
import blockDefaultsRouter from "./block-defaults";
import customBlocksRouter from "./custom-blocks";
import customBlocksGenerateRouter from "./custom-blocks-generate";
import imageGenerateRouter from "./image-generate";
import brandPresetsRouter from "./brand-presets";
import brandImportRouter from "./brand-import";
import brandImportFromUrlRouter from "./brand-import-from-url";
import brandImportFromUrlStreamRouter from "./brand-import-from-url-stream";
import brandImportImagesRouter from "./brand-import-images";
import copyGenerateRouter from "./copy-generate";
import adCopyRouter from "./ad-copy";
import leadsRouter from "./leads";
import formNotificationsRouter from "./form-notifications";
import formsRouter from "./forms";
import generatePageRouter from "./generate-page";
import generationJobsRouter from "./generation-jobs";
import pageStyleFromUrlRouter from "./page-style-from-url";
import seoAnalyzeRouter from "./seo-analyze";
import seoMetaGenerateRouter from "./seo-meta-generate";
import ogDefaultsGenerateRouter from "./og-defaults-generate";
import integrationsRouter from "./integrations";
import smartTrafficRouter from "./smart-traffic";
import heatmapRouter from "./heatmap";
import performanceRouter from "./performance";
import personalizedLinksRouter from "./personalized-links";
import tokenResolveRouter from "./token-resolve";
import contentBriefRouter from "./content-brief";
import inUseImagesRouter from "./in-use-images";
import templatesRouter from "./templates";
import testSentryErrorRouter from "./test-sentry-error";
import adminTemplatesRouter from "./adminTemplates";
import conversionScoringRouter from "./conversion-scoring";
import pageSpeedRouter from "./page-speed";
import programmaticPagesRouter from "./programmatic-pages";
import giftStatusRouter from "./gift-status";
import giftExchangeRouter from "./gift-exchange";
import adMapRouter from "./ad-map";
import pageDetailRouter from "./page-detail";
import rssSyncRouter from "./rss-sync";
import extractGuestsRouter from "./extract-guests";
import podcastAvailabilityRouter from "./podcast-availability";
import contentSeriesRouter from "./content-series";
import renderedRouter from "./rendered";
import exportHtmlRouter from "./export-html";
import seoFilesRouter from "./seo-files";
import planConfigRouter from "./plan-config";
import featuredTemplatesRouter from "./featured-templates";
import homepageOgRouter from "./homepage-og";
import announcementBannerRouter from "./announcement-banner";
import outreachDefaultsRouter from "./outreach-defaults";
import marketingPageOgRouter from "./marketing-page-og";
import emailDomainRouter from "./email-domain";
import brandedEmailSubdomainRouter from "./branded-email-subdomain";
import factFlagsRouter from "./fact-flags";
import copilotChatRouter from "./copilot-chat";
import supportChatRouter from "./support-chat";
import chatCaptureRouter from "./chat-capture";
import chatTranscriptsRouter from "./chat-transcripts";
import blogRouter from "./blog";
import blogAiRouter from "./blog-ai";
import blogProgramRouter from "./blog-program";
import generatorPresetsRouter from "./generator-presets";
import roomsRouter from "./rooms";
import partnerHubsRouter from "./partnerHubs";
import roomNotesRouter from "./roomNotes";
import googleConnectRouter from "./googleConnect";

const router = Router();

router.use(testsRouter);
router.use(variantsRouter);
router.use(trackingRouter);
router.use(reportNotesRouter);
// Partner rooms: public visitor actions (/lp/room/*, in LP_PUBLIC) + the
// tenant-side routes (/lp/partner-rooms/*, auth-gated like everything else).
router.use(roomsRouter);
// The Sales Console's side of the same hubs: the list, create-from-account, performance.
router.use(partnerHubsRouter);
router.use(roomNotesRouter);
router.use(googleConnectRouter);
// Task #364: serves prerendered published landing-page HTML keyed by
// (tenant_id, slug). Public — tenant resolved from request host. Falls
// through to 404 for drafts/preview/unrendered pages so the SPA edge
// can take over.
router.use(renderedRouter);
// Host-scoped robots.txt + sitemap.xml for published tenant pages. Public —
// tenant resolved from request host; proxied to /robots.txt + /sitemap.xml
// at the edge by cloudflare/tenant-host-router.
router.use(seoFilesRouter);
router.use(planConfigRouter);
router.use(featuredTemplatesRouter);
router.use(homepageOgRouter);
router.use(announcementBannerRouter);
router.use(outreachDefaultsRouter);
router.use(marketingPageOgRouter);
// First-party marketing blog: public GET /lp/blog/* (allowlisted in LP_PUBLIC)
// + superadmin /admin/blog/* CRUD (requireSuperadmin per-route). NOT
// tenant-scoped — this is LP Studio's own blog for the marketing apex.
router.use(blogRouter);
// Phase 3: AI-assisted publishing — superadmin /admin/blog/ai/* (metadata,
// outline, draft). requireSuperadmin + shared rateLimit per-route; reuses the
// app's OpenAI client + LP Studio brand-voice/strict-facts grounding.
router.use(blogAiRouter);
// Phase 4: content program — superadmin /admin/blog/program/* (themes, settings,
// topic pipeline, recommend, generate, schedule, calendar). Superadmin-gated +
// rate-limited per-route; powers the autonomous-publishing backlog. Nothing
// here auto-publishes (review mode + autopublish off by default).
router.use(blogProgramRouter);
// Admin-configurable generator presets: tenant-auth read (GET
// /lp/generator-presets, through the blanket /lp/* guard) + tenant override
// mgmt (settings permission) + superadmin global CRUD (/admin/generator-presets).
router.use(generatorPresetsRouter);
router.use(emailDomainRouter);
router.use(brandedEmailSubdomainRouter);
router.use(resultsRouter);
router.use(brandRouter);
router.use(performanceRouter); // Must come before pagesRouter to avoid /lp/pages/:pageId catching /lp/pages/performance/batch
router.use(exportHtmlRouter); // static HTML export of a published page (Task: Export HTML)
router.use(fontsRouter);
router.use(pageVersionsRouter); // before pagesRouter: /lp/pages/deleted must not hit /lp/pages/:pageId
router.use(pagesRouter);
router.use(collaborationRouter);
router.use(analyticsRouter);
router.use(chatAnalyticsRouter);
router.use(libraryRouter);
router.use(proofPointsRouter);
router.use(proofPointsImportRouter);
router.use(logoLibraryRouter);
router.use(betaOfferRouter);
router.use(blockDefaultsRouter);
router.use(customBlocksRouter);
router.use(customBlocksGenerateRouter);
router.use(imageGenerateRouter);
router.use(brandPresetsRouter);
router.use(brandImportRouter);
router.use(brandImportFromUrlRouter);
router.use(brandImportFromUrlStreamRouter);
router.use(brandImportImagesRouter);
router.use(copyGenerateRouter);
router.use(adCopyRouter);
router.use(leadsRouter);
router.use(formNotificationsRouter);
router.use(formsRouter);
router.use(generatePageRouter);
router.use(generationJobsRouter);
router.use(pageStyleFromUrlRouter);
router.use(seoAnalyzeRouter);
router.use(seoMetaGenerateRouter);
router.use(ogDefaultsGenerateRouter);
router.use(integrationsRouter);
router.use(smartTrafficRouter);
router.use(heatmapRouter);
router.use(pageSpeedRouter); // Page Speed Engine routes
router.use(personalizedLinksRouter);
router.use(tokenResolveRouter);
router.use(contentBriefRouter);
router.use(inUseImagesRouter);
router.use(templatesRouter);
router.use(adminTemplatesRouter);
router.use(conversionScoringRouter);
router.use(programmaticPagesRouter);
router.use(giftStatusRouter);
router.use(giftExchangeRouter);
router.use(pageDetailRouter); // per-page analytics detail (static /lp/analytics/pages/:pageId/* — before any :pageId catch-alls)
router.use(adMapRouter);
router.use(rssSyncRouter);
router.use(extractGuestsRouter);
router.use(podcastAvailabilityRouter);
router.use(contentSeriesRouter);
router.use(factFlagsRouter);
router.use(copilotChatRouter);
router.use(supportChatRouter);
router.use(chatCaptureRouter);
router.use(chatTranscriptsRouter);
router.use(testSentryErrorRouter);

export default router;
