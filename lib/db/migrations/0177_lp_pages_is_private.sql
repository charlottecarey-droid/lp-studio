-- Private pages: an admin-only flag on a landing page. true = only workspace
-- admins see the page inside the app (lists, pickers, builder, API by id).
-- It does not change the public URL, which follows `status`.
ALTER TABLE "lp_pages" ADD COLUMN IF NOT EXISTS "is_private" boolean NOT NULL DEFAULT false;
