-- Partner Workspace, weekly digest: an optional Slack channel shared with the
-- customer. It gets the customer's version of the digest (what the email says);
-- the team's version keeps going to the workspace's own channel.
ALTER TABLE "lp_room_settings" ADD COLUMN IF NOT EXISTS "digest_slack_channel_id" text;
