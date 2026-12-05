-- Partner Hub, Engagement: steps the team has closed out of "Steps they have
-- completed". Only the team's own list changes; the customer's hub is untouched.
ALTER TABLE "lp_room_settings" ADD COLUMN IF NOT EXISTS "hidden_task_keys" jsonb NOT NULL DEFAULT '[]'::jsonb;
