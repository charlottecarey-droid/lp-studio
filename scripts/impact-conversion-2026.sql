-- LP Studio 2026 — landing page conversion rate, Dandy workspaces, test data removed.
--
-- Read-only. Returns ONE row with ONE compact JSON value (totals only; no
-- lead names, emails or IPs).
--
--   psql "$NEON_DATABASE_URL" -At -f scripts/impact-conversion-2026.sql > impact-conversion-2026.json
--
-- Conversion rate = real leads / unique visitor sessions on the same page.
--
-- Removed as test data:
--   * leads matching the app's test rule (test/disposable emails, filler names)
--   * leads from internal addresses (@meetdandy.com)
--   * leads or visits whose UTM tags look like a test (test, debug, check, verify)
--   * every visit from a session that submitted a removed lead
--   * pages whose title or slug marks them as a test, and templates

WITH y AS (
  SELECT timestamptz '2026-01-01 00:00:00+00' AS s,
         timestamptz '2027-01-01 00:00:00+00' AS e
),
dt AS (SELECT id FROM tenants WHERE lower(slug) IN ('dandy', 'dandy-smb')),
raw_leads AS (
  SELECT l.id, l.page_id, l.session_id, l.created_at,
    lower(coalesce(l.fields->>'email', l.fields->>'workEmail', l.fields->>'work_email', l.fields->>'emailAddress', '')) AS email,
    lower(trim(coalesce(
      nullif(coalesce(l.fields->>'name', l.fields->>'fullName', l.fields->>'full_name'), ''),
      concat_ws(' ', coalesce(l.fields->>'firstName', l.fields->>'first_name'), coalesce(l.fields->>'lastName', l.fields->>'last_name')),
      ''))) AS name,
    lower(concat_ws(' ', l.utm_source, l.utm_medium, l.utm_campaign, l.utm_content, l.utm_term)) AS utm
  FROM lp_leads l, y
  WHERE l.tenant_id IN (SELECT id FROM dt) AND l.created_at >= y.s AND l.created_at < y.e
),
leads AS (
  SELECT r.*,
    CASE
      WHEN r.email ~ '(@(example\.(com|org|net)|test\.com|mailinator\.com|tempmail\.[a-z]+|10minutemail\.[a-z]+|yopmail\.com)$|^test[0-9]*@|\+test|^qa([._+-]|[0-9]|@)|^demo@)'
        OR r.name ~ '^(test( user)?|testing|john doe|jane doe|asdf+|qwerty|foo( bar)?)$'
        OR (r.name ~ '\mtest\M' AND length(r.name) < 20) THEN 'test_name_or_email'
      WHEN r.email ~ '@meetdandy\.com$' THEN 'internal_email'
      WHEN r.utm ~ '(test|debug|check|verify)' THEN 'test_utm'
    END AS removed_as
  FROM raw_leads r
),
pg AS (
  SELECT p.id, p.title, p.slug, p.mode, p.status, t.slug AS tenant,
    (p.is_template OR p.is_global
      OR p.title ~* '\mtest\M' OR p.slug ~* '(^|-)test(-|$)'
      OR p.title ~* '(sample data|do not use)') AS is_test_page
  FROM lp_pages p JOIN tenants t ON t.id = p.tenant_id
  WHERE p.tenant_id IN (SELECT id FROM dt) OR p.id IN (SELECT page_id FROM leads)
),
bad_sessions AS (
  SELECT DISTINCT session_id FROM leads WHERE removed_as IS NOT NULL AND session_id IS NOT NULL
),
visits AS (
  SELECT v.page_id, v.session_id, v.created_at,
    (v.session_id IN (SELECT session_id FROM bad_sessions)
      OR lower(concat_ws(' ', v.utm_source, v.utm_medium, v.utm_campaign, v.utm_content, v.utm_term)) ~ '(test|debug|check|verify)') AS is_test
  FROM lp_page_visits v, y
  WHERE v.page_id IN (SELECT id FROM pg) AND v.created_at >= y.s AND v.created_at < y.e
),
per_page AS (
  SELECT pg.id, pg.title, pg.slug, pg.mode, pg.tenant,
    (SELECT count(*) FROM leads l WHERE l.page_id = pg.id AND l.removed_as IS NULL) AS leads,
    (SELECT count(DISTINCT l.session_id) FROM leads l WHERE l.page_id = pg.id AND l.removed_as IS NULL) AS lead_sessions,
    (SELECT count(DISTINCT v.session_id) FROM visits v WHERE v.page_id = pg.id AND NOT v.is_test) AS sessions,
    (SELECT count(*) FROM visits v WHERE v.page_id = pg.id AND NOT v.is_test) AS visits
  FROM pg WHERE NOT pg.is_test_page
),
conv AS (SELECT * FROM per_page WHERE leads > 0)
SELECT jsonb_build_object(
  'generated_at', now(),
  'removed', jsonb_build_object(
    'leads_by_reason', (SELECT coalesce(jsonb_object_agg(k, n), '{}') FROM (SELECT removed_as k, count(*) n FROM leads WHERE removed_as IS NOT NULL GROUP BY 1) q),
    'leads_on_test_pages', (SELECT count(*) FROM leads l JOIN pg ON pg.id = l.page_id WHERE l.removed_as IS NULL AND pg.is_test_page),
    'test_pages', (SELECT count(*) FROM pg WHERE is_test_page),
    'test_visits', (SELECT count(*) FROM visits WHERE is_test),
    'visits_on_test_pages', (SELECT count(*) FROM visits v JOIN pg ON pg.id = v.page_id WHERE NOT v.is_test AND pg.is_test_page)
  ),
  'all_pages', (SELECT jsonb_build_object(
      'pages', count(*) FILTER (WHERE sessions > 0), 'sessions', sum(sessions), 'visits', sum(visits), 'leads', sum(leads),
      'conversion_pct', round(100.0 * sum(leads) / nullif(sum(sessions), 0), 2)) FROM per_page),
  'lead_capture_pages', (SELECT jsonb_build_object(
      'pages', count(*), 'sessions', sum(sessions), 'leads', sum(leads),
      'conversion_pct', round(100.0 * sum(leads) / nullif(sum(sessions), 0), 2),
      'median_page_conversion_pct', (SELECT round((percentile_cont(0.5) WITHIN GROUP (ORDER BY 100.0 * leads / sessions))::numeric, 2) FROM conv WHERE sessions >= 20)
    ) FROM conv),
  'lead_capture_pages_by_workspace', (SELECT coalesce(jsonb_agg(q), '[]') FROM (
      SELECT tenant, count(*) AS pages, sum(sessions) AS sessions, sum(leads) AS leads,
        round(100.0 * sum(leads) / nullif(sum(sessions), 0), 2) AS conversion_pct
      FROM conv GROUP BY 1 ORDER BY 1) q),
  'lead_capture_pages_by_month', (SELECT coalesce(jsonb_agg(q ORDER BY q.month), '[]') FROM (
      SELECT m.month,
        (SELECT count(DISTINCT (v.page_id, v.session_id)) FROM visits v WHERE NOT v.is_test AND v.page_id IN (SELECT id FROM conv) AND to_char(v.created_at, 'YYYY-MM') = m.month) AS sessions,
        (SELECT count(*) FROM leads l WHERE l.removed_as IS NULL AND l.page_id IN (SELECT id FROM conv) AND to_char(l.created_at, 'YYYY-MM') = m.month) AS leads
      FROM (SELECT DISTINCT to_char(created_at, 'YYYY-MM') AS month FROM visits) m) q),
  'pages', (SELECT coalesce(jsonb_agg(q), '[]') FROM (
      SELECT title, slug, tenant, mode, sessions, visits, leads,
        round(100.0 * leads / nullif(sessions, 0), 2) AS conversion_pct
      FROM conv ORDER BY leads DESC) q)
);
