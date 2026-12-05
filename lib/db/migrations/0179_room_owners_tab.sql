-- Partner Hubs: the tab of the signed-accounts workbook that lists every target
-- account with its Salesforce owner. Each hourly read copies those owners onto
-- the workspace's Accounts, matched by Salesforce account id. Null = off.
ALTER TABLE "lp_room_autocreate" ADD COLUMN IF NOT EXISTS "owners_tab" text;
