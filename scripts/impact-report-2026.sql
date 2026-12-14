-- LP Studio 2026 impact report — metrics export, Dandy workspaces only
-- (tenant slugs dandy / dandy-smb, the same rule as isDandyTenant()).
--
-- Read-only. Returns ONE row with ONE JSON column holding every number the
-- report needs (aggregates only: no lead names, emails or IPs).
--
-- Run against production, e.g. from the Replit shell:
--   psql "$NEON_DATABASE_URL" -At -f scripts/impact-report-2026.sql > impact-report-2026.json
--
-- "Real" leads approximate the app's isTestLead() rule (lib/lead-utils) in
-- SQL: test/disposable email domains, test/qa/demo local parts and filler
-- names are excluded. The gibberish-name check is not reproduced.

WITH y AS (
  SELECT timestamptz '2026-01-01 00:00:00+00' AS s,
         timestamptz '2027-01-01 00:00:00+00' AS e
),
dt AS (SELECT id FROM tenants WHERE lower(slug) IN ('dandy', 'dandy-smb')),
du AS (
  SELECT u.* FROM app_users u
  WHERE u.tenant_id IN (SELECT id FROM dt)
     OR u.id IN (SELECT user_id FROM tenant_members WHERE tenant_id IN (SELECT id FROM dt) AND accepted_at IS NOT NULL)
),
pages AS (
  SELECT p.* FROM lp_pages p, y
  WHERE p.tenant_id IN (SELECT id FROM dt) AND p.created_at >= y.s AND p.created_at < y.e
    AND NOT p.is_template AND NOT p.is_global
),
leads AS (
  SELECT l.id, l.tenant_id, l.page_id, l.utm_source, l.utm_medium, l.utm_campaign, l.created_at,
    (
      lower(coalesce(l.fields->>'email', l.fields->>'workEmail', l.fields->>'work_email', l.fields->>'emailAddress', ''))
        ~ '(@(example\.(com|org|net)|test\.com|mailinator\.com|tempmail\.[a-z]+|10minutemail\.[a-z]+|yopmail\.com)$|^test[0-9]*@|\+test|^qa([._+-]|[0-9]|@)|^demo@)'
      OR lower(trim(coalesce(
           nullif(coalesce(l.fields->>'name', l.fields->>'fullName', l.fields->>'full_name'), ''),
           concat_ws(' ', coalesce(l.fields->>'firstName', l.fields->>'first_name'), coalesce(l.fields->>'lastName', l.fields->>'last_name')),
           '')))
        ~ '^(test( user)?|testing|john doe|jane doe|asdf+|qwerty|foo( bar)?)$'
    ) AS is_test
  FROM lp_leads l, y
  WHERE l.tenant_id IN (SELECT id FROM dt) AND l.created_at >= y.s AND l.created_at < y.e
),
real_leads AS (SELECT * FROM leads WHERE NOT is_test),
visits AS (
  SELECT v.*, p.tenant_id, p.mode
  FROM lp_page_visits v JOIN lp_pages p ON p.id = v.page_id, y
  WHERE p.tenant_id IN (SELECT id FROM dt) AND v.created_at >= y.s AND v.created_at < y.e
),
gens AS (
  SELECT g.* FROM ai_generation_log g, y
  WHERE g.tenant_id IN (SELECT id FROM dt) AND g.created_at >= y.s AND g.created_at < y.e
),
sends AS (
  SELECT s.* FROM sales_email_sends s JOIN sales_contacts c ON c.id = s.contact_id, y
  WHERE c.tenant_id IN (SELECT id FROM dt) AND s.created_at >= y.s AND s.created_at < y.e
),
signals AS (
  SELECT s.* FROM sales_signals s, y
  WHERE s.tenant_id IN (SELECT id FROM dt) AND s.created_at >= y.s AND s.created_at < y.e
)
SELECT jsonb_pretty(jsonb_build_object(
  'generated_at', now(),
  'period', (SELECT jsonb_build_object('start', s, 'end', e) FROM y),

  'tenants', (
    SELECT coalesce(jsonb_agg(t ORDER BY t.pages_2026 DESC), '[]') FROM (
      SELECT t.id, t.name, t.slug, t.plan, t.status, t.created_at,
        (SELECT count(*) FROM pages p WHERE p.tenant_id = t.id) AS pages_2026,
        (SELECT count(*) FROM pages p WHERE p.tenant_id = t.id AND p.status = 'published') AS published_2026,
        (SELECT count(*) FROM real_leads l WHERE l.tenant_id = t.id) AS real_leads_2026,
        (SELECT count(*) FROM visits v WHERE v.tenant_id = t.id) AS visits_2026,
        (SELECT count(*) FROM gens g WHERE g.tenant_id = t.id) AS ai_generations_2026,
        (SELECT count(*) FROM tenant_members m WHERE m.tenant_id = t.id AND m.accepted_at IS NOT NULL) AS members
      FROM tenants t WHERE t.id IN (SELECT id FROM dt)
    ) t
  ),

  'pages', jsonb_build_object(
    'created', (SELECT count(*) FROM pages),
    'published_now', (SELECT count(*) FROM pages WHERE status = 'published'),
    'all_time_total', (SELECT count(*) FROM lp_pages WHERE tenant_id IN (SELECT id FROM dt) AND NOT is_template AND NOT is_global),
    'templates_total', (SELECT count(*) FROM lp_pages WHERE tenant_id IN (SELECT id FROM dt) AND (is_template OR is_global)),
    'account_microsites', (SELECT count(*) FROM pages WHERE account_id IS NOT NULL OR sfdc_account_id IS NOT NULL),
    'accounts_with_a_page', (SELECT count(DISTINCT coalesce(sfdc_account_id, account_id::text)) FROM pages WHERE account_id IS NOT NULL OR sfdc_account_id IS NOT NULL),
    'distinct_creators', (SELECT count(DISTINCT created_by) FROM pages WHERE created_by IS NOT NULL),
    'with_a_visit', (SELECT count(DISTINCT page_id) FROM visits WHERE page_id IN (SELECT id FROM pages)),
    'with_a_lead', (SELECT count(DISTINCT page_id) FROM real_leads WHERE page_id IN (SELECT id FROM pages)),
    'by_month', (SELECT coalesce(jsonb_object_agg(m, n), '{}') FROM (SELECT to_char(created_at, 'YYYY-MM') m, count(*) n FROM pages GROUP BY 1) q),
    'published_by_month', (SELECT coalesce(jsonb_object_agg(m, n), '{}') FROM (SELECT to_char(created_at, 'YYYY-MM') m, count(*) n FROM pages WHERE status = 'published' GROUP BY 1) q),
    'by_mode', (SELECT coalesce(jsonb_object_agg(k, n), '{}') FROM (SELECT mode k, count(*) n FROM pages GROUP BY 1) q),
    'by_mode_month', (SELECT coalesce(jsonb_agg(q), '[]') FROM (SELECT to_char(created_at, 'YYYY-MM') AS month, mode, count(*) AS n FROM pages GROUP BY 1, 2 ORDER BY 1, 2) q),
    'by_status', (SELECT coalesce(jsonb_object_agg(k, n), '{}') FROM (SELECT status k, count(*) n FROM pages GROUP BY 1) q),
    'by_audience', (SELECT coalesce(jsonb_object_agg(k, n), '{}') FROM (SELECT coalesce(audience_type, 'unset') k, count(*) n FROM pages GROUP BY 1) q),
    'top_creators', (SELECT coalesce(jsonb_agg(q), '[]') FROM (SELECT created_by, count(*) AS pages FROM pages WHERE created_by IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 15) q)
  ),

  'ai', jsonb_build_object(
    'generations', (SELECT count(*) FROM gens),
    'failed', (SELECT count(*) FROM gens WHERE error_message IS NOT NULL),
    'published_after', (SELECT count(*) FROM gens WHERE was_published_after),
    'pages_touched', (SELECT count(DISTINCT page_id) FROM gens WHERE page_id IS NOT NULL),
    'median_composer_ms', (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY composer_duration_ms) FROM gens WHERE composer_duration_ms IS NOT NULL),
    'first_logged_at', (SELECT min(created_at) FROM gens),
    'by_month', (SELECT coalesce(jsonb_object_agg(m, n), '{}') FROM (SELECT to_char(created_at, 'YYYY-MM') m, count(*) n FROM gens GROUP BY 1) q),
    'by_endpoint', (SELECT coalesce(jsonb_object_agg(k, n), '{}') FROM (SELECT endpoint k, count(*) n FROM gens GROUP BY 1) q),
    'by_prompt_path', (SELECT coalesce(jsonb_object_agg(k, n), '{}') FROM (SELECT coalesce(prompt_path, 'unset') k, count(*) n FROM gens GROUP BY 1) q),
    'jobs_by_kind_status', (SELECT coalesce(jsonb_agg(q), '[]') FROM (SELECT j.kind, j.status, count(*) AS n FROM lp_generation_jobs j, y WHERE j.tenant_id IN (SELECT id FROM dt) AND j.created_at >= y.s AND j.created_at < y.e GROUP BY 1, 2 ORDER BY 1, 2) q),
    'briefings', (SELECT count(*) FROM sales_briefings b, y WHERE b.tenant_id IN (SELECT id FROM dt) AND b.created_at >= y.s AND b.created_at < y.e)
  ),

  'leads', jsonb_build_object(
    'total', (SELECT count(*) FROM leads),
    'real', (SELECT count(*) FROM real_leads),
    'test', (SELECT count(*) FROM leads WHERE is_test),
    'all_time_total', (SELECT count(*) FROM lp_leads WHERE tenant_id IN (SELECT id FROM dt)),
    'pages_with_a_lead', (SELECT count(DISTINCT page_id) FROM real_leads),
    'by_month', (SELECT coalesce(jsonb_object_agg(m, n), '{}') FROM (SELECT to_char(created_at, 'YYYY-MM') m, count(*) n FROM real_leads GROUP BY 1) q),
    'by_page_mode', (SELECT coalesce(jsonb_object_agg(k, n), '{}') FROM (SELECT p.mode k, count(*) n FROM real_leads l JOIN lp_pages p ON p.id = l.page_id GROUP BY 1) q),
    'by_utm_source', (SELECT coalesce(jsonb_agg(q), '[]') FROM (SELECT coalesce(nullif(utm_source, ''), '(none)') AS source, count(*) AS n FROM real_leads GROUP BY 1 ORDER BY 2 DESC LIMIT 12) q),
    'by_utm_medium', (SELECT coalesce(jsonb_agg(q), '[]') FROM (SELECT coalesce(nullif(utm_medium, ''), '(none)') AS medium, count(*) AS n FROM real_leads GROUP BY 1 ORDER BY 2 DESC LIMIT 12) q),
    'by_utm_campaign', (SELECT coalesce(jsonb_agg(q), '[]') FROM (SELECT coalesce(nullif(utm_campaign, ''), '(none)') AS campaign, count(*) AS n FROM real_leads GROUP BY 1 ORDER BY 2 DESC LIMIT 15) q),
    'top_pages', (
      SELECT coalesce(jsonb_agg(q), '[]') FROM (
        SELECT p.id, p.title, p.slug, p.mode, t.slug AS tenant, count(*) AS leads,
          (SELECT count(*) FROM visits v WHERE v.page_id = p.id) AS visits
        FROM real_leads l JOIN lp_pages p ON p.id = l.page_id JOIN tenants t ON t.id = p.tenant_id
        GROUP BY p.id, p.title, p.slug, p.mode, t.slug ORDER BY count(*) DESC LIMIT 20
      ) q
    )
  ),

  'traffic', jsonb_build_object(
    'visits', (SELECT count(*) FROM visits),
    'unique_sessions', (SELECT count(DISTINCT session_id) FROM visits),
    'pages_visited', (SELECT count(DISTINCT page_id) FROM visits),
    'countries', (SELECT count(DISTINCT country_code) FROM visits WHERE country_code IS NOT NULL),
    'median_dwell_seconds', (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY dwell_seconds) FROM visits WHERE dwell_seconds IS NOT NULL),
    'total_dwell_hours', (SELECT round(coalesce(sum(dwell_seconds), 0) / 3600.0, 1) FROM visits),
    'personalized_link_visits', (SELECT count(*) FROM visits WHERE hotlink_id IS NOT NULL),
    'first_logged_at', (SELECT min(created_at) FROM visits),
    'by_month', (SELECT coalesce(jsonb_object_agg(m, n), '{}') FROM (SELECT to_char(created_at, 'YYYY-MM') m, count(*) n FROM visits GROUP BY 1) q),
    'by_mode', (SELECT coalesce(jsonb_object_agg(k, n), '{}') FROM (SELECT mode k, count(*) n FROM visits GROUP BY 1) q),
    'by_utm_source', (SELECT coalesce(jsonb_agg(q), '[]') FROM (SELECT coalesce(nullif(utm_source, ''), '(none)') AS source, count(*) AS n FROM visits GROUP BY 1 ORDER BY 2 DESC LIMIT 12) q),
    'top_pages', (
      SELECT coalesce(jsonb_agg(q), '[]') FROM (
        SELECT p.id, p.title, p.slug, p.mode, t.slug AS tenant, count(*) AS visits, count(DISTINCT v.session_id) AS sessions
        FROM visits v JOIN lp_pages p ON p.id = v.page_id JOIN tenants t ON t.id = p.tenant_id
        GROUP BY p.id, p.title, p.slug, p.mode, t.slug ORDER BY count(*) DESC LIMIT 20
      ) q
    )
  ),

  'testing', jsonb_build_object(
    'tests_created', (SELECT count(*) FROM lp_tests t, y WHERE t.tenant_id IN (SELECT id FROM dt) AND t.created_at >= y.s AND t.created_at < y.e),
    'tests_by_status', (SELECT coalesce(jsonb_object_agg(k, n), '{}') FROM (SELECT t.status k, count(*) n FROM lp_tests t, y WHERE t.tenant_id IN (SELECT id FROM dt) AND t.created_at >= y.s AND t.created_at < y.e GROUP BY 1) q),
    'test_sessions', (SELECT count(*) FROM lp_sessions s JOIN lp_tests t ON t.id = s.test_id, y WHERE t.tenant_id IN (SELECT id FROM dt) AND s.created_at >= y.s AND s.created_at < y.e),
    'events_by_type', (SELECT coalesce(jsonb_object_agg(k, n), '{}') FROM (SELECT ev.event_type k, count(*) n FROM lp_events ev LEFT JOIN lp_tests t ON t.id = ev.test_id LEFT JOIN lp_pages p ON p.id = ev.page_id, y WHERE coalesce(t.tenant_id, p.tenant_id) IN (SELECT id FROM dt) AND ev.created_at >= y.s AND ev.created_at < y.e GROUP BY 1) q)
  ),

  'sales', jsonb_build_object(
    'accounts_total', (SELECT count(*) FROM sales_accounts WHERE tenant_id IN (SELECT id FROM dt)),
    'contacts_total', (SELECT count(*) FROM sales_contacts WHERE tenant_id IN (SELECT id FROM dt)),
    'personalized_links_created', (SELECT count(*) FROM sales_hotlinks h, y WHERE h.tenant_id IN (SELECT id FROM dt) AND h.created_at >= y.s AND h.created_at < y.e),
    'emails_sent', (SELECT count(*) FROM sends WHERE sent_at IS NOT NULL),
    'emails_opened', (SELECT count(*) FROM sends WHERE opened_at IS NOT NULL),
    'emails_clicked', (SELECT count(*) FROM sends WHERE clicked_at IS NOT NULL),
    'emails_bounced', (SELECT count(*) FROM sends WHERE bounced_at IS NOT NULL),
    'emails_by_month', (SELECT coalesce(jsonb_object_agg(m, n), '{}') FROM (SELECT to_char(sent_at, 'YYYY-MM') m, count(*) n FROM sends WHERE sent_at IS NOT NULL GROUP BY 1) q),
    'campaigns', (SELECT count(*) FROM sales_email_campaigns c, y WHERE c.tenant_id IN (SELECT id FROM dt) AND c.created_at >= y.s AND c.created_at < y.e),
    'signals', (SELECT count(*) FROM signals),
    'signals_by_type', (SELECT coalesce(jsonb_object_agg(k, n), '{}') FROM (SELECT type k, count(*) n FROM signals GROUP BY 1) q),
    'accounts_with_a_signal', (SELECT count(DISTINCT account_id) FROM signals WHERE account_id IS NOT NULL),
    'partner_rooms', (SELECT count(*) FROM lp_room_settings r, y WHERE r.tenant_id IN (SELECT id FROM dt) AND r.created_at >= y.s AND r.created_at < y.e),
    'partner_room_members', (SELECT count(*) FROM lp_room_members r, y WHERE r.tenant_id IN (SELECT id FROM dt) AND r.created_at >= y.s AND r.created_at < y.e)
  ),

  'people', jsonb_build_object(
    'users_total', (SELECT count(*) FROM du),
    'users_added', (SELECT count(*) FROM du u, y WHERE u.created_at >= y.s AND u.created_at < y.e),
    'users_added_by_month', (SELECT coalesce(jsonb_object_agg(m, n), '{}') FROM (SELECT to_char(u.created_at, 'YYYY-MM') m, count(*) n FROM du u, y WHERE u.created_at >= y.s AND u.created_at < y.e GROUP BY 1) q),
    'logged_in_this_year', (SELECT count(*) FROM du u, y WHERE u.last_login_at >= y.s),
    'logged_in_last_30d', (SELECT count(*) FROM du WHERE last_login_at >= now() - interval '30 days'),
    'logged_in_last_90d', (SELECT count(*) FROM du WHERE last_login_at >= now() - interval '90 days'),
    'by_role', (SELECT coalesce(jsonb_object_agg(k, n), '{}') FROM (SELECT role k, count(*) n FROM du GROUP BY 1) q)
  ),

  'library', jsonb_build_object(
    'forms', (SELECT count(*) FROM lp_forms WHERE tenant_id IN (SELECT id FROM dt)),
    'media_assets', (SELECT count(*) FROM lp_media WHERE tenant_id IN (SELECT id FROM dt)),
    'media_added', (SELECT count(*) FROM lp_media m, y WHERE m.tenant_id IN (SELECT id FROM dt) AND m.created_at >= y.s AND m.created_at < y.e)
  )
));
