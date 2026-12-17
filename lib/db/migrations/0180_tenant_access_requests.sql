-- Access requests: a sign-in on a workspace's own host by someone who is not a
-- member of that workspace. Admins review these under Settings > Team and
-- approve (adds the person as a member) or decline.
CREATE TABLE IF NOT EXISTS "tenant_access_requests" (
  "id" serial PRIMARY KEY NOT NULL,
  "tenant_id" integer NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
  "user_id" integer NOT NULL REFERENCES "app_users"("id") ON DELETE CASCADE,
  "email" text NOT NULL,
  "name" text DEFAULT '' NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "attempt_count" integer DEFAULT 1 NOT NULL,
  "first_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
  "reviewed_by_user_id" integer,
  "reviewed_by_email" text,
  "reviewed_at" timestamp with time zone,
  CONSTRAINT "tenant_access_requests_tenant_user_unique" UNIQUE ("tenant_id", "user_id")
);
CREATE INDEX IF NOT EXISTS "tenant_access_requests_tenant_status_idx"
  ON "tenant_access_requests" ("tenant_id", "status");
