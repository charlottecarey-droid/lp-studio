-- Draft Email: cache of the web research behind an AI-drafted email, so
-- "Regenerate" and a second draft for the same person don't redo the same
-- searches. One row per (tenant, scope, ref): scope 'contact' holds the
-- person/company research and its dated-fact digest (kept about a week);
-- scope 'account' holds the company website read (kept about a month).
-- Freshness is decided in code from fetched_at; rows are simply overwritten.
CREATE TABLE IF NOT EXISTS sales_research_cache (
  id          serial PRIMARY KEY,
  tenant_id   integer NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  scope       text NOT NULL,
  ref_id      integer NOT NULL,
  payload     jsonb NOT NULL DEFAULT '{}'::jsonb,
  fetched_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_research_cache_ref ON sales_research_cache (tenant_id, scope, ref_id);
