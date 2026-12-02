import { Router } from "express";
import { tenantPagesWhere, visiblePagesSqlFor } from "../../lib/pagePrivacy";
import { db } from "@workspace/db";
import { lpSessionsTable, lpPageVisitsTable, lpPagesTable, lpLeadsTable, lpEventsTable, lpVariantsTable, lpTestsTable, lpFormsTable } from "@workspace/db";
import { sql, eq, and, inArray } from "drizzle-orm";
import { isTestLead } from "@workspace/lead-utils";
import { getTenantId } from "../../middleware/requireAuth";

// Suspected test/junk leads are excluded from lead counts by default so the
// Analytics numbers reconcile with the Submissions tab (which hides them too).
// "?includeTest=1" (or "true") counts them, mirroring the leads list pattern.
function wantsTestLeads(req: { query: Record<string, unknown> }): boolean {
  return req.query.includeTest === "1" || req.query.includeTest === "true";
}

const router = Router();

/* ------------------------------------------------------------------ */
/*  Country normalization helpers                                      */
/* ------------------------------------------------------------------ */

const COUNTRY_CODE_NAMES: Record<string, string> = {
  US: "United States",
  GB: "United Kingdom",
  CA: "Canada",
  AU: "Australia",
  DE: "Germany",
  FR: "France",
  IN: "India",
  BR: "Brazil",
  MX: "Mexico",
  JP: "Japan",
  CN: "China",
  KR: "South Korea",
  IT: "Italy",
  ES: "Spain",
  NL: "Netherlands",
  SE: "Sweden",
  NO: "Norway",
  DK: "Denmark",
  FI: "Finland",
  PL: "Poland",
  RU: "Russia",
  ZA: "South Africa",
  NZ: "New Zealand",
  IE: "Ireland",
  CH: "Switzerland",
  AT: "Austria",
  BE: "Belgium",
  PT: "Portugal",
  IL: "Israel",
  SG: "Singapore",
  AE: "United Arab Emirates",
  LT: "Lithuania",
};

function normalizeCountry(country: string, countryCode: string): string {
  if (countryCode && COUNTRY_CODE_NAMES[countryCode]) {
    return COUNTRY_CODE_NAMES[countryCode];
  }
  return country || "Unknown";
}

/* ------------------------------------------------------------------ */
/*  GET /lp/analytics/locations — city-level geo data                  */
/* ------------------------------------------------------------------ */

router.get("/lp/analytics/locations", async (req, res): Promise<void> => {
  const tenantId = getTenantId(req, res);
  if (tenantId === null) return;
  try {
    const [sessionCities, visitCities] = await Promise.all([
      db
        .select({
          city: lpSessionsTable.city,
          region: lpSessionsTable.region,
          country: lpSessionsTable.country,
          countryCode: lpSessionsTable.countryCode,
          count: sql<number>`count(*)::int`,
        })
        .from(lpSessionsTable)
        .innerJoin(lpTestsTable, eq(lpTestsTable.id, lpSessionsTable.testId))
        .where(and(
          eq(lpTestsTable.tenantId, tenantId),
          sql`${lpSessionsTable.city} is not null`,
        ))
        .groupBy(
          lpSessionsTable.city,
          lpSessionsTable.region,
          lpSessionsTable.country,
          lpSessionsTable.countryCode,
        ),
      db
        .select({
          city: lpPageVisitsTable.city,
          region: lpPageVisitsTable.region,
          country: lpPageVisitsTable.country,
          countryCode: lpPageVisitsTable.countryCode,
          count: sql<number>`count(*)::int`,
        })
        .from(lpPageVisitsTable)
        .innerJoin(lpPagesTable, eq(lpPagesTable.id, lpPageVisitsTable.pageId))
        .where(and(
          tenantPagesWhere(req, tenantId),
          sql`${lpPageVisitsTable.city} is not null`,
        ))
        .groupBy(
          lpPageVisitsTable.city,
          lpPageVisitsTable.region,
          lpPageVisitsTable.country,
          lpPageVisitsTable.countryCode,
        ),
    ]);

    const merged = new Map<string, { city: string; region: string; country: string; countryCode: string; count: number }>();

    for (const row of [...sessionCities, ...visitCities]) {
      const cc = row.countryCode ?? "";
      const normalizedCountry = normalizeCountry(row.country ?? "", cc);
      const key = `${row.city ?? ""}|${row.region ?? ""}|${cc}`;
      const existing = merged.get(key);
      if (existing) {
        existing.count += row.count;
      } else {
        merged.set(key, {
          city: row.city ?? "",
          region: row.region ?? "",
          country: normalizedCountry,
          countryCode: cc,
          count: row.count,
        });
      }
    }

    const results = [...merged.values()].sort((a, b) => b.count - a.count);
    res.json(results);
  } catch (_err) {
    res.json([]);
  }
});

/* ------------------------------------------------------------------ */
/*  GET /lp/analytics/countries — normalized country-level data        */
/* ------------------------------------------------------------------ */

router.get("/lp/analytics/countries", async (req, res): Promise<void> => {
  const tenantId = getTenantId(req, res);
  if (tenantId === null) return;
  try {
    const [sessionRows, visitRows] = await Promise.all([
      db
        .select({
          country: lpSessionsTable.country,
          countryCode: lpSessionsTable.countryCode,
          count: sql<number>`count(*)::int`,
        })
        .from(lpSessionsTable)
        .innerJoin(lpTestsTable, eq(lpTestsTable.id, lpSessionsTable.testId))
        .where(and(
          eq(lpTestsTable.tenantId, tenantId),
          sql`${lpSessionsTable.country} is not null`,
        ))
        .groupBy(lpSessionsTable.country, lpSessionsTable.countryCode),
      db
        .select({
          country: lpPageVisitsTable.country,
          countryCode: lpPageVisitsTable.countryCode,
          count: sql<number>`count(*)::int`,
        })
        .from(lpPageVisitsTable)
        .innerJoin(lpPagesTable, eq(lpPagesTable.id, lpPageVisitsTable.pageId))
        .where(and(
          tenantPagesWhere(req, tenantId),
          sql`${lpPageVisitsTable.country} is not null`,
        ))
        .groupBy(lpPageVisitsTable.country, lpPageVisitsTable.countryCode),
    ]);

    // Merge by countryCode (not country name) to avoid "US" vs "United States" dupes
    const merged = new Map<string, { country: string; countryCode: string; count: number }>();
    for (const row of [...sessionRows, ...visitRows]) {
      const cc = row.countryCode ?? row.country ?? "";
      const normalizedCountry = normalizeCountry(row.country ?? "", cc);
      const existing = merged.get(cc);
      if (existing) {
        existing.count += row.count;
      } else {
        merged.set(cc, { country: normalizedCountry, countryCode: cc, count: row.count });
      }
    }

    const results = [...merged.values()].sort((a, b) => b.count - a.count);
    res.json(results);
  } catch (_err) {
    res.json([]);
  }
});

/* ------------------------------------------------------------------ */
/*  GET /lp/analytics/traffic — daily visit counts over time           */
/*  Query: ?days=30 (default 30)                                       */
/* ------------------------------------------------------------------ */

router.get("/lp/analytics/traffic", async (req, res): Promise<void> => {
  const tenantId = getTenantId(req, res);
  if (tenantId === null) return;
  try {
    const days = Math.max(1, Math.min(365, parseInt((req.query.days as string) || "30", 10) || 30));
    const dateFilter = sql`now() - make_interval(days => ${days})`;

    // Get daily visit counts from page visits — scoped to the caller's tenant
    const visitsByDay = await db
      .select({
        date: sql<string>`to_char(${lpPageVisitsTable.createdAt}::date, 'YYYY-MM-DD')`,
        visits: sql<number>`count(*)::int`,
        uniqueVisitors: sql<number>`count(distinct ${lpPageVisitsTable.sessionId})::int`,
      })
      .from(lpPageVisitsTable)
      .innerJoin(lpPagesTable, eq(lpPagesTable.id, lpPageVisitsTable.pageId))
      .where(and(
        tenantPagesWhere(req, tenantId),
        sql`${lpPageVisitsTable.createdAt} > ${dateFilter}`,
      ))
      .groupBy(sql`${lpPageVisitsTable.createdAt}::date`)
      .orderBy(sql`${lpPageVisitsTable.createdAt}::date`);

    // Get daily lead counts. The test-lead heuristic is a JS rule (not
    // expressible in SQL), so fetch the in-window rows and bucket by UTC day
    // in memory, excluding suspected test/junk leads by default.
    const includeTest = wantsTestLeads(req);
    const leadRows = await db
      .select({
        fields: lpLeadsTable.fields,
        createdAt: lpLeadsTable.createdAt,
      })
      .from(lpLeadsTable)
      .where(and(
        eq(lpLeadsTable.tenantId, tenantId),
        sql`${lpLeadsTable.createdAt} > ${dateFilter}`,
      ));

    // Merge into a single timeline
    const leadsMap = new Map<string, number>();
    for (const r of leadRows) {
      if (!includeTest && isTestLead(r.fields as Record<string, unknown>)) continue;
      const dateStr = r.createdAt.toISOString().split("T")[0];
      leadsMap.set(dateStr, (leadsMap.get(dateStr) ?? 0) + 1);
    }

    // Fill in gaps to create complete timeline
    const result: { date: string; visits: number; uniqueVisitors: number; leads: number }[] = [];
    const now = new Date();
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const dateStr = d.toISOString().split("T")[0];
      const dayData = visitsByDay.find(r => r.date === dateStr);
      result.push({
        date: dateStr,
        visits: dayData?.visits ?? 0,
        uniqueVisitors: dayData?.uniqueVisitors ?? 0,
        leads: leadsMap.get(dateStr) ?? 0,
      });
    }

    res.json(result);
  } catch (err) {
    console.error("Traffic analytics error:", err);
    res.json([]);
  }
});

/* ------------------------------------------------------------------ */
/*  GET /lp/analytics/pages — per-page metrics                         */
/*  Returns top pages by visit count with leads and CVR                */
/* ------------------------------------------------------------------ */

router.get("/lp/analytics/pages", async (req, res): Promise<void> => {
  const tenantId = getTenantId(req, res);
  if (tenantId === null) return;

  try {
    const days = Math.max(1, Math.min(365, parseInt((req.query.days as string) || "30", 10) || 30));
    const dateFilter = sql`now() - make_interval(days => ${days})`;

    // All pages for this tenant
    const pages = await db
      .select({ id: lpPagesTable.id, title: lpPagesTable.title, slug: lpPagesTable.slug, status: lpPagesTable.status })
      .from(lpPagesTable)
      .where(tenantPagesWhere(req, tenantId));

    if (pages.length === 0) {
      res.json([]);
      return;
    }

    const pageIds = pages.map(p => p.id);

    // Visit counts per page
    const visitRows = await db
      .select({
        pageId: lpPageVisitsTable.pageId,
        visits: sql<number>`count(*)::int`,
        uniqueVisitors: sql<number>`count(distinct ${lpPageVisitsTable.sessionId})::int`,
      })
      .from(lpPageVisitsTable)
      .where(and(
        inArray(lpPageVisitsTable.pageId, pageIds),
        sql`${lpPageVisitsTable.createdAt} > ${dateFilter}`,
      ))
      .groupBy(lpPageVisitsTable.pageId);

    const visitsByPage = new Map(visitRows.map(r => [r.pageId, { visits: r.visits, unique: r.uniqueVisitors }]));

    // Leads per page. The test-lead heuristic is a JS rule (not expressible
    // in SQL), so fetch the in-window rows and count per page in memory,
    // excluding suspected test/junk leads by default.
    const includeTest = wantsTestLeads(req);
    const leadFieldRows = await db
      .select({
        pageId: lpLeadsTable.pageId,
        fields: lpLeadsTable.fields,
      })
      .from(lpLeadsTable)
      .where(and(
        eq(lpLeadsTable.tenantId, tenantId),
        inArray(lpLeadsTable.pageId, pageIds),
        sql`${lpLeadsTable.createdAt} > ${dateFilter}`,
      ));

    const leadsByPage = new Map<number, number>();
    for (const r of leadFieldRows) {
      if (!includeTest && isTestLead(r.fields as Record<string, unknown>)) continue;
      leadsByPage.set(r.pageId, (leadsByPage.get(r.pageId) ?? 0) + 1);
    }

    // Impressions + conversions per page (via variants → events)
    const variants = await db
      .select({ id: lpVariantsTable.id, pageId: lpVariantsTable.builderPageId })
      .from(lpVariantsTable)
      .where(inArray(lpVariantsTable.builderPageId, pageIds));

    const cvrByPage: Record<number, { impressions: number; conversions: number }> = {};
    for (const pid of pageIds) cvrByPage[pid] = { impressions: 0, conversions: 0 };

    if (variants.length > 0) {
      const variantToPage = new Map<number, number>();
      for (const v of variants) {
        if (v.pageId != null) variantToPage.set(v.id, v.pageId);
      }

      const eventRows = await db
        .select({
          variantId: lpEventsTable.variantId,
          eventType: lpEventsTable.eventType,
          count: sql<number>`count(*)::int`,
        })
        .from(lpEventsTable)
        .where(and(
          inArray(lpEventsTable.variantId, variants.map(v => v.id)),
          sql`${lpEventsTable.createdAt} > ${dateFilter}`,
        ))
        .groupBy(lpEventsTable.variantId, lpEventsTable.eventType);

      for (const row of eventRows) {
        if (row.variantId == null) continue;
        const pid = variantToPage.get(row.variantId);
        if (pid == null) continue;
        if (row.eventType === "impression") cvrByPage[pid].impressions += row.count;
        if (row.eventType === "conversion") cvrByPage[pid].conversions += row.count;
      }
    }

    const result = pages.map(p => {
      const v = visitsByPage.get(p.id) ?? { visits: 0, unique: 0 };
      const leads = leadsByPage.get(p.id) ?? 0;
      const { impressions, conversions } = cvrByPage[p.id] ?? { impressions: 0, conversions: 0 };
      const totalVisits = v.visits + impressions;
      const cvr = totalVisits > 0 ? (leads / totalVisits) * 100 : 0;

      return {
        pageId: p.id,
        title: p.title,
        slug: p.slug,
        status: p.status,
        visits: totalVisits,
        uniqueVisitors: v.unique,
        leads,
        impressions,
        conversions,
        cvr: Math.round(cvr * 100) / 100,
      };
    });

    // Sort by visits desc
    result.sort((a, b) => b.visits - a.visits);
    res.json(result);
  } catch (err) {
    console.error("Page analytics error:", err);
    res.json([]);
  }
});

/* ------------------------------------------------------------------ */
/*  GET /lp/analytics/overview — summary stats for the dashboard       */
/* ------------------------------------------------------------------ */

// ─────────────────────────────────────────────────────────────────────────────
// GET /lp/analytics/resources?days=30&pageId=123
//
// Content Hub resources, tenant-wide (Analytics → Resources tab). Aggregates
// lp_asset_events across every hub page: totals, the per-resource funnel
// (seen → opened → downloaded), a per-page roll-up, and the people identified
// through a resource gate (lead stamped on the event, or the lead whose form
// submit shares the event's tracking session) with what they opened.
// ─────────────────────────────────────────────────────────────────────────────
router.get("/lp/analytics/resources", async (req, res): Promise<void> => {
  const tenantId = getTenantId(req, res);
  if (tenantId === null) return;
  const days = Math.max(1, Math.min(365, parseInt((req.query.days as string) || "30", 10) || 30));
  const pageIdRaw = parseInt((req.query.pageId as string) || "", 10);
  const pageId = Number.isFinite(pageIdRaw) && pageIdRaw > 0 ? pageIdRaw : null;
  const since = new Date(Date.now() - days * 86_400_000);
  const pageFilter = pageId ? sql`AND e.page_id = ${pageId}` : sql``;
  try {
    const [totals, assets, pages, people, searches, sections, audience, reports, reportPages] = await Promise.all([
      db.execute(sql`
        SELECT
          COUNT(DISTINCT e.session_id) FILTER (WHERE e.action = 'seen')::int AS "seenSessions",
          COUNT(*) FILTER (WHERE e.action = 'view')::int AS "views",
          COUNT(*) FILTER (WHERE e.action = 'open')::int AS "opens",
          COUNT(*) FILTER (WHERE e.action = 'download')::int AS "downloads",
          COUNT(DISTINCT e.session_id) FILTER (WHERE e.action IN ('view','open','download'))::int AS "activeSessions",
          COUNT(DISTINCT e.session_id)::int AS "sessions",
          COUNT(DISTINCT COALESCE(e.lead_id, l.id)) FILTER (WHERE COALESCE(e.lead_id, l.id) IS NOT NULL AND e.action IN ('view','open','download'))::int AS "identified",
          COUNT(DISTINCT e.asset_key) FILTER (WHERE e.asset_kind <> 'hub')::int AS "resources",
          COUNT(*) FILTER (WHERE e.action = 'search')::int AS "searches",
          COUNT(*) FILTER (WHERE e.action = 'search' AND e.value = 0)::int AS "searchMisses",
          COUNT(*) FILTER (WHERE e.action = 'section')::int AS "sectionJumps",
          COUNT(*) FILTER (WHERE e.action = 'audience')::int AS "audienceSwitches",
          ROUND(AVG(e.value) FILTER (WHERE e.action = 'time'))::int AS "avgSecondsOpen"
        FROM lp_asset_events e
        LEFT JOIN lp_leads l ON l.tenant_id = e.tenant_id AND l.session_id = e.session_id AND e.lead_id IS NULL
        WHERE e.tenant_id = ${tenantId} AND e.created_at >= ${since} ${pageFilter}
      `),
      db.execute(sql`
        SELECT
          e.page_id AS "pageId",
          MAX(p.title) AS "pageTitle",
          MAX(p.slug) AS "pageSlug",
          e.asset_key AS "assetKey",
          MAX(e.asset_kind) AS "assetKind",
          (ARRAY_AGG(e.asset_title ORDER BY e.created_at DESC) FILTER (WHERE e.asset_title IS NOT NULL))[1] AS "assetTitle",
          COUNT(DISTINCT e.session_id) FILTER (WHERE e.action = 'seen')::int AS "seen",
          COUNT(*) FILTER (WHERE e.action = 'view')::int AS "views",
          COUNT(*) FILTER (WHERE e.action = 'open')::int AS "opens",
          COUNT(*) FILTER (WHERE e.action = 'download')::int AS "downloads",
          COUNT(DISTINCT e.session_id) FILTER (WHERE e.action IN ('view','open','download'))::int AS "uniqueSessions",
          COUNT(DISTINCT e.lead_id) FILTER (WHERE e.lead_id IS NOT NULL AND e.action IN ('view','open','download'))::int AS "identified",
          ROUND(AVG(e.value) FILTER (WHERE e.action = 'time'))::int AS "avgSecondsOpen",
          ROUND(AVG(m.max_pct))::int AS "avgWatchPct",
          MAX(e.created_at) AS "lastAt"
        FROM lp_asset_events e
        LEFT JOIN lp_pages p ON p.id = e.page_id${sql.raw(visiblePagesSqlFor(req, "p"))}
        LEFT JOIN LATERAL (
          SELECT MAX(pr.value) AS max_pct FROM lp_asset_events pr
          WHERE pr.page_id = e.page_id AND pr.asset_key = e.asset_key AND pr.session_id = e.session_id AND pr.action = 'progress'
        ) m ON e.action = 'view' AND e.asset_kind = 'video'
        WHERE e.tenant_id = ${tenantId} AND e.created_at >= ${since} AND e.asset_kind <> 'hub' ${pageFilter}
        GROUP BY e.page_id, e.asset_key
        ORDER BY (COUNT(*) FILTER (WHERE e.action IN ('view','open'))) DESC, "downloads" DESC, "assetKey" ASC
        LIMIT 500
      `),
      db.execute(sql`
        SELECT
          e.page_id AS "pageId",
          MAX(p.title) AS "pageTitle",
          MAX(p.slug) AS "pageSlug",
          COUNT(DISTINCT e.asset_key) FILTER (WHERE e.asset_kind <> 'hub')::int AS "resources",
          COUNT(DISTINCT e.session_id) FILTER (WHERE e.action = 'seen')::int AS "seenSessions",
          COUNT(*) FILTER (WHERE e.action IN ('view','open'))::int AS "opened",
          COUNT(*) FILTER (WHERE e.action = 'download')::int AS "downloads",
          COUNT(DISTINCT e.session_id) FILTER (WHERE e.action IN ('view','open','download'))::int AS "activeSessions",
          COUNT(DISTINCT e.lead_id) FILTER (WHERE e.lead_id IS NOT NULL AND e.action IN ('view','open','download'))::int AS "identified",
          COUNT(*) FILTER (WHERE e.action = 'search' AND e.value = 0)::int AS "searchMisses",
          MAX(e.created_at) AS "lastAt"
        FROM lp_asset_events e
        LEFT JOIN lp_pages p ON p.id = e.page_id${sql.raw(visiblePagesSqlFor(req, "p"))}
        WHERE e.tenant_id = ${tenantId} AND e.created_at >= ${since} ${pageFilter}
        GROUP BY e.page_id
        ORDER BY "opened" DESC, "downloads" DESC
        LIMIT 100
      `),
      db.execute(sql`
        WITH attributed AS (
          SELECT e.*, COALESCE(e.lead_id, l.id) AS person_id
          FROM lp_asset_events e
          LEFT JOIN lp_leads l ON l.tenant_id = e.tenant_id AND l.session_id = e.session_id AND e.lead_id IS NULL
          WHERE e.tenant_id = ${tenantId} AND e.created_at >= ${since} AND e.action IN ('view','open','download') ${pageFilter}
        )
        SELECT
          a.person_id AS "leadId",
          MAX(l.fields->>'email') AS "email",
          MAX(NULLIF(TRIM(CONCAT_WS(' ', l.fields->>'firstName', l.fields->>'lastName')), '')) AS "name",
          MAX(l.fields->>'company') AS "company",
          COUNT(*) FILTER (WHERE a.action IN ('view','open'))::int AS "opened",
          COUNT(*) FILTER (WHERE a.action = 'download')::int AS "downloads",
          COUNT(DISTINCT a.asset_key)::int AS "resources",
          (ARRAY_AGG(a.asset_title ORDER BY a.created_at DESC) FILTER (WHERE a.asset_title IS NOT NULL))[1] AS "lastAsset",
          MAX(a.created_at) AS "lastAt"
        FROM attributed a
        JOIN lp_leads l ON l.id = a.person_id
        WHERE a.person_id IS NOT NULL
        GROUP BY a.person_id
        ORDER BY "lastAt" DESC
        LIMIT 200
      `),
      // Search terms: what visitors typed, how often, and how many matched —
      // zero-match terms are the content the hub is missing.
      db.execute(sql`
        SELECT
          LOWER(e.detail) AS "term",
          COUNT(*)::int AS "searches",
          COUNT(DISTINCT e.session_id)::int AS "sessions",
          ROUND(AVG(e.value))::int AS "avgMatches",
          COUNT(*) FILTER (WHERE e.value = 0)::int AS "misses",
          MAX(e.created_at) AS "lastAt"
        FROM lp_asset_events e
        WHERE e.tenant_id = ${tenantId} AND e.created_at >= ${since} AND e.action = 'search' AND e.detail IS NOT NULL ${pageFilter}
        GROUP BY LOWER(e.detail)
        ORDER BY "misses" DESC, "searches" DESC
        LIMIT 100
      `),
      db.execute(sql`
        SELECT e.page_id AS "pageId", e.detail AS "section", COUNT(*)::int AS "jumps", COUNT(DISTINCT e.session_id)::int AS "sessions"
        FROM lp_asset_events e
        WHERE e.tenant_id = ${tenantId} AND e.created_at >= ${since} AND e.action = 'section' AND e.detail IS NOT NULL ${pageFilter}
        GROUP BY e.page_id, e.detail
        ORDER BY "jumps" DESC
        LIMIT 100
      `),
      db.execute(sql`
        SELECT e.page_id AS "pageId", e.detail AS "target", COUNT(*)::int AS "clicks", COUNT(DISTINCT e.session_id)::int AS "sessions"
        FROM lp_asset_events e
        WHERE e.tenant_id = ${tenantId} AND e.created_at >= ${since} AND e.action = 'audience' AND e.detail IS NOT NULL ${pageFilter}
        GROUP BY e.page_id, e.detail
        ORDER BY "clicks" DESC
        LIMIT 50
      `),
      // Report reader (asset kind "report"): one row per report with reach,
      // completion (furthest milestone per session), read time and actions.
      db.execute(sql`
        WITH r AS (
          SELECT e.*, COALESCE(e.lead_id, l.id) AS person_id
          FROM lp_asset_events e
          LEFT JOIN lp_leads l ON l.tenant_id = e.tenant_id AND l.session_id = e.session_id AND e.lead_id IS NULL
          WHERE e.tenant_id = ${tenantId} AND e.created_at >= ${since} AND e.asset_kind = 'report' ${pageFilter}
        ),
        s AS (
          SELECT page_id, asset_key, session_id,
            MAX(value) FILTER (WHERE action = 'progress') AS max_pct,
            SUM(value) FILTER (WHERE action = 'page') AS secs
          FROM r
          GROUP BY page_id, asset_key, session_id
        )
        SELECT
          r.page_id AS "pageId",
          MAX(p.title) AS "pageTitle",
          MAX(p.slug) AS "pageSlug",
          r.asset_key AS "assetKey",
          (ARRAY_AGG(r.asset_title ORDER BY r.created_at DESC) FILTER (WHERE r.asset_title IS NOT NULL))[1] AS "assetTitle",
          COUNT(DISTINCT r.session_id) FILTER (WHERE r.action IN ('view', 'page'))::int AS "readers",
          COUNT(DISTINCT r.person_id) FILTER (WHERE r.person_id IS NOT NULL)::int AS "identified",
          COUNT(*) FILTER (WHERE r.action = 'download')::int AS "downloads",
          COUNT(*) FILTER (WHERE r.action = 'share')::int AS "shares",
          COUNT(*) FILTER (WHERE r.action = 'play')::int AS "plays",
          COUNT(*) FILTER (WHERE r.action = 'assessment')::int AS "assessments",
          ROUND(AVG(r.value) FILTER (WHERE r.action = 'assessment'))::int AS "avgScore",
          COUNT(*) FILTER (WHERE r.action = 'cta')::int AS "ctaClicks",
          COUNT(*) FILTER (WHERE r.action = 'fullscreen')::int AS "fullscreens",
          COUNT(DISTINCT r.session_id) FILTER (WHERE r.action = 'gate')::int AS "gateSessions",
          COUNT(DISTINCT r.session_id) FILTER (WHERE r.action = 'unlock')::int AS "unlocks",
          (SELECT ROUND(AVG(COALESCE(s.max_pct, 0)))::int FROM s WHERE s.page_id = r.page_id AND s.asset_key = r.asset_key) AS "avgCompletion",
          (SELECT ROUND(AVG(s.secs))::int FROM s WHERE s.page_id = r.page_id AND s.asset_key = r.asset_key AND s.secs IS NOT NULL) AS "avgReadSeconds",
          MAX(r.created_at) AS "lastAt"
        FROM r
        LEFT JOIN lp_pages p ON p.id = r.page_id${sql.raw(visiblePagesSqlFor(req, "p"))}
        GROUP BY r.page_id, r.asset_key
        ORDER BY "readers" DESC, "lastAt" DESC
        LIMIT 50
      `),
      // Page-level reading: `page` events carry seconds on a page and
      // detail "NN|Page title". Readers, total and average seconds per page.
      db.execute(sql`
        SELECT
          e.page_id AS "pageId",
          e.asset_key AS "assetKey",
          split_part(e.detail, '|', 1)::int AS "pageNo",
          (ARRAY_AGG(NULLIF(split_part(e.detail, '|', 2), '') ORDER BY e.created_at DESC))[1] AS "label",
          COUNT(DISTINCT e.session_id)::int AS "readers",
          SUM(e.value)::int AS "totalSeconds",
          ROUND(SUM(e.value)::numeric / NULLIF(COUNT(DISTINCT e.session_id), 0))::int AS "avgSeconds",
          COUNT(DISTINCT COALESCE(e.lead_id, l.id)) FILTER (WHERE COALESCE(e.lead_id, l.id) IS NOT NULL)::int AS "identified"
        FROM lp_asset_events e
        LEFT JOIN lp_leads l ON l.tenant_id = e.tenant_id AND l.session_id = e.session_id AND e.lead_id IS NULL
        WHERE e.tenant_id = ${tenantId} AND e.created_at >= ${since} AND e.asset_kind = 'report' AND e.action = 'page'
          AND e.detail ~ '^[0-9]{1,4}[|]' ${pageFilter}
        GROUP BY e.page_id, e.asset_key, split_part(e.detail, '|', 1)::int
        ORDER BY e.page_id, e.asset_key, "pageNo"
        LIMIT 3000
      `),
    ]);
    const t = (totals.rows[0] ?? {}) as Record<string, number>;
    res.json({
      days,
      pageId,
      totals: {
        resources: t.resources ?? 0,
        seenSessions: t.seenSessions ?? 0,
        views: t.views ?? 0,
        opens: t.opens ?? 0,
        downloads: t.downloads ?? 0,
        activeSessions: t.activeSessions ?? 0,
        sessions: t.sessions ?? 0,
        identified: t.identified ?? 0,
        searches: t.searches ?? 0,
        searchMisses: t.searchMisses ?? 0,
        sectionJumps: t.sectionJumps ?? 0,
        audienceSwitches: t.audienceSwitches ?? 0,
        avgSecondsOpen: t.avgSecondsOpen ?? null,
      },
      assets: assets.rows,
      pages: pages.rows,
      people: people.rows,
      searches: searches.rows,
      sections: sections.rows,
      audience: audience.rows,
      reports: reports.rows,
      reportPages: reportPages.rows,
    });
  } catch (err) {
    console.error("[analytics] resources error:", err);
    res.status(500).json({ error: "Failed to load resource analytics" });
  }
});

// GET /lp/analytics/resources/people/:leadId?days=
// One identified person's resource timeline: every view / open / download /
// watch milestone attributed to the lead (stamped lead id, or the lead's own
// tracking session), newest first, with the page each happened on.
router.get("/lp/analytics/resources/people/:leadId", async (req, res): Promise<void> => {
  const tenantId = getTenantId(req, res);
  if (tenantId === null) return;
  const leadId = parseInt(req.params.leadId, 10);
  if (!Number.isFinite(leadId) || leadId <= 0) {
    res.status(400).json({ error: "Invalid lead id" });
    return;
  }
  const days = Math.max(1, Math.min(365, parseInt((req.query.days as string) || "90", 10) || 90));
  const since = new Date(Date.now() - days * 86_400_000);
  try {
    const [lead] = (await db.execute(sql`
      SELECT id, fields->>'email' AS email, NULLIF(TRIM(CONCAT_WS(' ', fields->>'firstName', fields->>'lastName')), '') AS name, fields->>'company' AS company, created_at AS "createdAt"
      FROM lp_leads WHERE id = ${leadId} AND tenant_id = ${tenantId}
    `)).rows as Array<{ id: number; email: string | null; name: string | null; company: string | null; createdAt: string }>;
    if (!lead) {
      res.status(404).json({ error: "Lead not found" });
      return;
    }
    const events = await db.execute(sql`
      SELECT e.id, e.page_id AS "pageId", p.title AS "pageTitle", p.slug AS "pageSlug", e.asset_key AS "assetKey", e.asset_title AS "assetTitle", e.asset_kind AS "assetKind", e.action, e.value, e.detail, e.created_at AS "at"
      FROM lp_asset_events e
      LEFT JOIN lp_pages p ON p.id = e.page_id${sql.raw(visiblePagesSqlFor(req, "p"))}
      LEFT JOIN lp_leads l ON l.id = ${leadId} AND l.tenant_id = e.tenant_id
      WHERE e.tenant_id = ${tenantId} AND e.created_at >= ${since} AND e.action <> 'seen'
        AND (e.lead_id = ${leadId} OR (e.lead_id IS NULL AND l.session_id IS NOT NULL AND e.session_id = l.session_id))
      ORDER BY e.created_at DESC
      LIMIT 500
    `);
    res.json({ days, lead, events: events.rows });
  } catch (err) {
    console.error("[analytics] resource person timeline error:", err);
    res.status(500).json({ error: "Failed to load the person's timeline" });
  }
});

router.get("/lp/analytics/overview", async (req, res): Promise<void> => {
  const tenantId = getTenantId(req, res);
  if (tenantId === null) return;

  try {
    const days = Math.max(1, Math.min(365, parseInt((req.query.days as string) || "30", 10) || 30));
    const dateFilter = sql`now() - make_interval(days => ${days})`;
    const prevDateFilter = sql`now() - make_interval(days => ${days * 2})`;

    // Current period visits — scoped to the caller's tenant
    const [currentVisits] = await db
      .select({
        total: sql<number>`count(*)::int`,
        unique: sql<number>`count(distinct ${lpPageVisitsTable.sessionId})::int`,
      })
      .from(lpPageVisitsTable)
      .innerJoin(lpPagesTable, eq(lpPagesTable.id, lpPageVisitsTable.pageId))
      .where(and(
        tenantPagesWhere(req, tenantId),
        sql`${lpPageVisitsTable.createdAt} > ${dateFilter}`,
      ));

    // Previous period visits (for trend) — scoped to the caller's tenant
    const [prevVisits] = await db
      .select({
        total: sql<number>`count(*)::int`,
      })
      .from(lpPageVisitsTable)
      .innerJoin(lpPagesTable, eq(lpPagesTable.id, lpPageVisitsTable.pageId))
      .where(and(
        tenantPagesWhere(req, tenantId),
        sql`${lpPageVisitsTable.createdAt} > ${prevDateFilter}`,
        sql`${lpPageVisitsTable.createdAt} <= ${dateFilter}`,
      ));

    // Leads for both the current AND previous window in one read. The
    // test-lead heuristic is a JS rule (not expressible in SQL), so we fetch
    // the rows spanning both periods (createdAt > prevDateFilter) and bucket
    // them in memory, excluding suspected test/junk leads by default so these
    // totals reconcile with the Submissions tab.
    const includeTest = wantsTestLeads(req);
    const leadWindowRows = await db
      .select({
        fields: lpLeadsTable.fields,
        // Bucket each lead against the SAME DB `now()` boundary used by the
        // visits queries, so the current/previous split can't drift from the
        // SQL window because of app-clock vs DB-clock skew.
        isCurrent: sql<boolean>`(${lpLeadsTable.createdAt} > ${dateFilter})`,
      })
      .from(lpLeadsTable)
      .where(and(
        eq(lpLeadsTable.tenantId, tenantId),
        sql`${lpLeadsTable.createdAt} > ${prevDateFilter}`,
      ));

    let currentLeadCount = 0;
    let prevLeadCount = 0;
    for (const r of leadWindowRows) {
      if (!includeTest && isTestLead(r.fields as Record<string, unknown>)) continue;
      if (r.isCurrent) currentLeadCount++;
      else prevLeadCount++;
    }
    const currentLeads = { total: currentLeadCount };
    const prevLeads = { total: prevLeadCount };

    // Total published pages
    const [pageCount] = await db
      .select({
        total: sql<number>`count(*)::int`,
        published: sql<number>`count(*) filter (where ${lpPagesTable.status} = 'published')::int`,
      })
      .from(lpPagesTable)
      .where(tenantPagesWhere(req, tenantId));

    // Marketo ghost-submit telemetry. Hidden Forms2 submits emit
    // `ghost_submit_attempted` events when fired and `ghost_submit_failed`
    // events when the loader/script errors out. We expose both so the
    // funnel report can surface the failure count over time, and the
    // attempt count gives us a denominator to compute the failure rate
    // without us having to alert on raw counts (which scale with traffic).
    //
    // Tenant scoping: lp_events has no direct tenant column, so we join
    // through the optional `session_id` → lp_sessions → lp_tests scope OR
    // through (test_id → lp_tests). Since these telemetry events come from
    // the standard FormBlock (not necessarily inside an A/B test), they
    // typically have NULL test_id/variant_id. To scope by tenant cheaply
    // we restrict to event rows whose `session_id` ALSO appears in this
    // tenant's lp_page_visits within the same window — every ghost submit
    // is preceded by a page visit on the same session.
    const [ghostAttempts] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(lpEventsTable)
      .where(and(
        eq(lpEventsTable.eventType, "conversion"),
        eq(lpEventsTable.conversionType, "ghost_submit_attempted"),
        sql`${lpEventsTable.createdAt} > ${dateFilter}`,
        sql`${lpEventsTable.sessionId} in (
          select distinct ${lpPageVisitsTable.sessionId}
          from ${lpPageVisitsTable}
          inner join ${lpPagesTable} on ${lpPagesTable.id} = ${lpPageVisitsTable.pageId}
          where ${lpPagesTable.tenantId} = ${tenantId}
            and ${lpPageVisitsTable.createdAt} > ${dateFilter}
        )`,
      ));

    const [ghostFailures] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(lpEventsTable)
      .where(and(
        eq(lpEventsTable.eventType, "conversion"),
        eq(lpEventsTable.conversionType, "ghost_submit_failed"),
        sql`${lpEventsTable.createdAt} > ${dateFilter}`,
        sql`${lpEventsTable.sessionId} in (
          select distinct ${lpPageVisitsTable.sessionId}
          from ${lpPageVisitsTable}
          inner join ${lpPagesTable} on ${lpPagesTable.id} = ${lpPageVisitsTable.pageId}
          where ${lpPagesTable.tenantId} = ${tenantId}
            and ${lpPageVisitsTable.createdAt} > ${dateFilter}
        )`,
      ));

    const totalV = currentVisits?.total ?? 0;
    const prevV = prevVisits?.total ?? 0;
    const totalL = currentLeads?.total ?? 0;
    const prevL = prevLeads?.total ?? 0;
    const cvr = totalV > 0 ? (totalL / totalV) * 100 : 0;
    const prevCvr = prevV > 0 ? (prevL / prevV) * 100 : 0;

    res.json({
      totalVisits: totalV,
      uniqueVisitors: currentVisits?.unique ?? 0,
      visitsTrend: prevV > 0 ? ((totalV - prevV) / prevV) * 100 : 0,
      totalLeads: totalL,
      leadsTrend: prevL > 0 ? ((totalL - prevL) / prevL) * 100 : 0,
      cvr: Math.round(cvr * 100) / 100,
      cvrTrend: Math.round((cvr - prevCvr) * 100) / 100,
      totalPages: pageCount?.total ?? 0,
      publishedPages: pageCount?.published ?? 0,
      // Marketo ghost-submit health. `ghostSubmitAttempts` is the number
      // of hidden Forms2 submits we *fired*; `ghostSubmitFailures` is the
      // number that never got off the ground (loader/script error, CSP
      // block, network failure). A non-zero failure count means leads are
      // being silently dropped from Marketo — this is the signal task #279
      // wants surfaced before marketing notices missing leads.
      ghostSubmitAttempts: ghostAttempts?.total ?? 0,
      ghostSubmitFailures: ghostFailures?.total ?? 0,
      period: `${days}d`,
    });
  } catch (err) {
    console.error("Overview analytics error:", err);
    res.json({
      totalVisits: 0,
      uniqueVisitors: 0,
      visitsTrend: 0,
      totalLeads: 0,
      leadsTrend: 0,
      cvr: 0,
      cvrTrend: 0,
      totalPages: 0,
      publishedPages: 0,
      ghostSubmitAttempts: 0,
      ghostSubmitFailures: 0,
      period: "30d",
    });
  }
});

/* ------------------------------------------------------------------ */
/*  GET /lp/analytics/ghost-submits — drill-down for the ghost panel   */
/*                                                                     */
/*  Returns the top failing (page, form) pairs over the active period  */
/*  so admins can pinpoint which page or form is silently dropping     */
/*  Marketo leads — without this, a CSP / Marketo config regression    */
/*  could only be caught by manually bisecting across published pages. */
/* ------------------------------------------------------------------ */

router.get("/lp/analytics/ghost-submits", async (req, res): Promise<void> => {
  const tenantId = getTenantId(req, res);
  if (tenantId === null) return;

  try {
    const days = Math.max(1, Math.min(365, parseInt((req.query.days as string) || "30", 10) || 30));
    const dateFilter = sql`now() - make_interval(days => ${days})`;

    // Tenant scope: lp_events has no direct tenant column. Page-attributed
    // ghost rows can be filtered to this tenant's lp_pages cheaply via the
    // new page_id column. Rows without a page_id (legacy pre-migration
    // events) are intentionally excluded — they can't be attributed to a
    // specific page anyway, so they belong only in the tenant-wide totals
    // already returned by /lp/analytics/overview.
    const tenantPages = await db
      .select({ id: lpPagesTable.id, title: lpPagesTable.title, slug: lpPagesTable.slug })
      .from(lpPagesTable)
      .where(tenantPagesWhere(req, tenantId));

    if (tenantPages.length === 0) {
      res.json([]);
      return;
    }

    const pageIds = tenantPages.map(p => p.id);
    const pageById = new Map(tenantPages.map(p => [p.id, p]));

    const rows = await db
      .select({
        pageId: lpEventsTable.pageId,
        formId: lpEventsTable.formId,
        conversionType: lpEventsTable.conversionType,
        count: sql<number>`count(*)::int`,
      })
      .from(lpEventsTable)
      .where(and(
        eq(lpEventsTable.eventType, "conversion"),
        inArray(lpEventsTable.conversionType, ["ghost_submit_attempted", "ghost_submit_failed"]),
        sql`${lpEventsTable.createdAt} > ${dateFilter}`,
        inArray(lpEventsTable.pageId, pageIds),
      ))
      .groupBy(lpEventsTable.pageId, lpEventsTable.formId, lpEventsTable.conversionType);

    // Resolve form names. Restrict the lookup to forms owned by this
    // tenant so a ghost-submit row carrying a stale formId from another
    // tenant (shouldn't happen, but defence-in-depth) never leaks a name.
    const formIds = Array.from(new Set(rows.map(r => r.formId).filter((id): id is number => id != null)));
    const formNameById = new Map<number, string>();
    if (formIds.length > 0) {
      const forms = await db
        .select({ id: lpFormsTable.id, name: lpFormsTable.name })
        .from(lpFormsTable)
        .where(and(eq(lpFormsTable.tenantId, tenantId), inArray(lpFormsTable.id, formIds)));
      for (const f of forms) formNameById.set(f.id, f.name);
    }

    type Bucket = {
      pageId: number;
      pageTitle: string;
      pageSlug: string;
      formId: number | null;
      formName: string | null;
      attempts: number;
      failures: number;
    };
    const merged = new Map<string, Bucket>();
    for (const row of rows) {
      if (row.pageId == null) continue;
      const page = pageById.get(row.pageId);
      if (!page) continue;
      const key = `${row.pageId}|${row.formId ?? ""}`;
      let bucket = merged.get(key);
      if (!bucket) {
        bucket = {
          pageId: row.pageId,
          pageTitle: page.title,
          pageSlug: page.slug,
          formId: row.formId,
          formName: row.formId != null ? formNameById.get(row.formId) ?? null : null,
          attempts: 0,
          failures: 0,
        };
        merged.set(key, bucket);
      }
      if (row.conversionType === "ghost_submit_attempted") bucket.attempts += row.count;
      if (row.conversionType === "ghost_submit_failed") bucket.failures += row.count;
    }

    // Surface the worst offenders first: rows with ANY failure ranked by
    // raw failure count (not rate — a 100% failure rate on a single
    // attempt is less urgent than 50% of a high-traffic form).
    const result = [...merged.values()]
      .filter(b => b.attempts > 0 || b.failures > 0)
      .sort((a, b) => {
        if (b.failures !== a.failures) return b.failures - a.failures;
        return b.attempts - a.attempts;
      });

    res.json(result);
  } catch (err) {
    console.error("Ghost-submit drill-down error:", err);
    res.json([]);
  }
});

/* ------------------------------------------------------------------ */
/*  GET /lp/analytics/bookings — meetings booked via scheduler embeds  */
/* ------------------------------------------------------------------ */

/**
 * Meetings booked through the Chili Piper / Calendly hand-off (forms, CTA
 * buttons, email-capture modal, page chat). The booking record is the
 * best-effort LEAD the scheduler embed writes on booking-confirmed — it
 * carries "Booking Source" (Chili Piper | Calendly), the page id, and (since
 * July 2026) a hidden `_bookingOrigin` field naming the flow. The
 * `chilipiper_booking` lp_events rows are NOT used here: they historically
 * carry no page_id, so they can't be page-attributed.
 *
 * No test-lead filtering: direct-scheduler bookings frequently arrive with
 * no PII at all, which the isTestLead heuristic would misclassify — and a
 * confirmed booking is a strong enough signal to always count.
 */
router.get("/lp/analytics/bookings", async (req, res): Promise<void> => {
  const tenantId = getTenantId(req, res);
  if (tenantId === null) return;

  try {
    const days = Math.max(1, Math.min(365, parseInt((req.query.days as string) || "30", 10) || 30));
    const dateFilter = sql`now() - make_interval(days => ${days})`;
    const prevDateFilter = sql`now() - make_interval(days => ${days * 2})`;

    // Both windows in one read, bucketed against the same DB `now()` boundary
    // (mirrors the overview endpoint's leads query).
    const rows = await db
      .select({
        pageId: lpLeadsTable.pageId,
        fields: lpLeadsTable.fields,
        createdAt: lpLeadsTable.createdAt,
        isCurrent: sql<boolean>`(${lpLeadsTable.createdAt} > ${dateFilter})`,
      })
      .from(lpLeadsTable)
      .where(and(
        eq(lpLeadsTable.tenantId, tenantId),
        sql`${lpLeadsTable.fields} ->> 'Booking Source' is not null`,
        sql`${lpLeadsTable.createdAt} > ${prevDateFilter}`,
      ));

    let total = 0;
    let prevTotal = 0;
    const bySource = new Map<string, number>();
    const byOrigin = new Map<string, number>();
    const byPageCount = new Map<number, number>();
    const byDay = new Map<string, number>();

    for (const r of rows) {
      if (!r.isCurrent) { prevTotal++; continue; }
      total++;
      const f = (r.fields ?? {}) as Record<string, unknown>;
      const source = typeof f["Booking Source"] === "string" && f["Booking Source"] ? (f["Booking Source"] as string) : "Unknown";
      // `_bookingOrigin` only exists on bookings recorded after the origin
      // stamp shipped — older rows land in "unknown" rather than being guessed.
      const origin = typeof f["_bookingOrigin"] === "string" && f["_bookingOrigin"] ? (f["_bookingOrigin"] as string) : "unknown";
      bySource.set(source, (bySource.get(source) ?? 0) + 1);
      byOrigin.set(origin, (byOrigin.get(origin) ?? 0) + 1);
      byPageCount.set(r.pageId, (byPageCount.get(r.pageId) ?? 0) + 1);
      if (r.createdAt) {
        const day = new Date(r.createdAt).toISOString().slice(0, 10);
        byDay.set(day, (byDay.get(day) ?? 0) + 1);
      }
    }

    // Continuous daily series (zero-filled) so the sparkline reads correctly
    // even when bookings are sparse.
    const series: { date: string; count: number }[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const day = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
      series.push({ date: day, count: byDay.get(day) ?? 0 });
    }

    // Resolve page titles for the attribution list (tenant-scoped).
    const pageIds = [...byPageCount.keys()];
    const pageRows = pageIds.length > 0
      ? await db
          .select({ id: lpPagesTable.id, title: lpPagesTable.title, slug: lpPagesTable.slug })
          .from(lpPagesTable)
          .where(and(tenantPagesWhere(req, tenantId), inArray(lpPagesTable.id, pageIds)))
      : [];
    const byPage = pageRows
      .map(p => ({ pageId: p.id, title: p.title, slug: p.slug, count: byPageCount.get(p.id) ?? 0 }))
      .sort((a, b) => b.count - a.count);

    const bookingsTrend = prevTotal > 0
      ? ((total - prevTotal) / prevTotal) * 100
      : (total > 0 ? 100 : 0);

    res.json({
      totalBookings: total,
      bookingsTrend,
      bySource: [...bySource.entries()].map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count),
      byOrigin: [...byOrigin.entries()].map(([origin, count]) => ({ origin, count })).sort((a, b) => b.count - a.count),
      byPage,
      series,
      period: `${days}d`,
    });
  } catch (err) {
    console.error("Booking analytics error:", err);
    res.status(500).json({ error: "Failed to load booking analytics" });
  }
});

export default router;
