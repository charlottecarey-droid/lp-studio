-- Report reader highlights and notes, one row per reader (email) per report.
-- The reader's browser sends its email plus the lead id it got when it passed
-- the email gate; the API only reads or writes a row when that lead exists in
-- the page's tenant with the same email. `notes` is the reader's whole list
-- (highlights, notes, tombstones for deletes), capped by the API.
CREATE TABLE IF NOT EXISTS "lp_report_notes" (
  "id" serial PRIMARY KEY,
  "tenant_id" integer NOT NULL,
  "report_key" text NOT NULL,
  "email" text NOT NULL,
  "page_id" integer,
  "notes" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "lp_report_notes_reader_idx" ON "lp_report_notes" ("tenant_id", "report_key", "email");
