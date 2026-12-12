/**
 * Weekday holiday-gifting summary to Slack (Nov 2026). Every 10 minutes: for
 * each Slack connection with metadata.giftingDigest.enabled, if it's a weekday
 * at/after the configured Chicago hour and today's summary hasn't gone out,
 * claim today atomically (so two instances can't both post), build the summary
 * for the window since the last one, and post it to the configured channel.
 * Days with no activity are marked done without posting.
 */
import { and, eq, sql } from "drizzle-orm";
import { db, slackConnectionsTable } from "@workspace/db";
import { logger } from "./logger";
import { slackService } from "./slack-service";
import { buildGiftClaimUpdate, buildSheetWriteFailedAlert, digestDue, giftAlertsDue, readAlertState, readDigestSettings, zonedClock, type GiftClaimUpdate } from "./gifting-digest";
import { GIFTING_URL, giftAlertInputs, giftingDigestFor } from "../routes/lp/gift-exchange";

const TICK_MS = 10 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
let inflight = false;

/** Send one tenant's summary now. `force` posts even on a quiet day (Send now). Returns whether Slack accepted it. */
export async function sendGiftingDigest(tenantId: number, channelId: string, opts: { now: Date; since?: Date; force?: boolean }): Promise<"sent" | "quiet" | "failed"> {
  const since = opts.since ?? new Date(opts.now.getTime() - DAY_MS);
  const msg = await giftingDigestFor(tenantId, { now: opts.now, since, force: opts.force });
  if (!msg) return "quiet";
  const ok = await slackService.postMessage(tenantId, { ...msg, channelId });
  return ok ? "sent" : "failed";
}

export async function runGiftingDigestTick(now = new Date()): Promise<void> {
  if (inflight) return;
  inflight = true;
  try {
    const rows = await db.select().from(slackConnectionsTable)
      .where(and(eq(slackConnectionsTable.status, "connected"), sql`(${slackConnectionsTable.metadata}->'giftingDigest'->>'enabled')::boolean is true`));
    for (const row of rows) {
      const cfg = readDigestSettings(row.metadata);
      if (!digestDue(now, cfg)) continue;
      const today = zonedClock(now).date;
      // Claim today's run: only one tick (or instance) gets the row back.
      const claimed = await db.update(slackConnectionsTable)
        .set({ metadata: sql`jsonb_set(coalesce(${slackConnectionsTable.metadata}, '{}'::jsonb), '{giftingDigest,lastSentDate}', to_jsonb(${today}::text))` })
        .where(and(eq(slackConnectionsTable.id, row.id), sql`coalesce(${slackConnectionsTable.metadata}->'giftingDigest'->>'lastSentDate', '') <> ${today}`))
        .returning({ id: slackConnectionsTable.id });
      if (!claimed.length) continue;
      const since = cfg.lastSentAt && Number.isFinite(Date.parse(cfg.lastSentAt)) ? new Date(cfg.lastSentAt) : new Date(now.getTime() - DAY_MS);
      const result = await sendGiftingDigest(row.tenantId, cfg.channelId, { now, since }).catch((err) => {
        logger.error({ err, tenantId: row.tenantId }, "gifting digest failed");
        return "failed" as const;
      });
      if (result !== "failed") {
        await db.update(slackConnectionsTable)
          .set({ metadata: sql`jsonb_set(coalesce(${slackConnectionsTable.metadata}, '{}'::jsonb), '{giftingDigest,lastSentAt}', to_jsonb(${now.toISOString()}::text))` })
          .where(eq(slackConnectionsTable.id, row.id));
      }
      logger.info({ tenantId: row.tenantId, result }, "gifting digest");
    }
  } catch (err) {
    logger.error({ err }, "gifting digest tick failed");
  } finally {
    inflight = false;
  }
}

/** The gifting channel and switches for a tenant, or null when Slack isn't connected or no channel is set. */
async function giftingChannel(tenantId: number): Promise<{ channelId: string; live: boolean; alerts: boolean } | null> {
  const connection = await slackService.getConnectionForTenant(tenantId);
  if (!connection || connection.status !== "connected") return null;
  const cfg = readDigestSettings((connection as { metadata?: unknown }).metadata);
  return cfg.channelId ? { channelId: cfg.channelId, live: cfg.live, alerts: cfg.alerts } : null;
}

/** Post one gift claim to the gifting channel as it happens. Never throws. */
export async function notifyGiftClaimed(tenantId: number, claim: Omit<GiftClaimUpdate, "appUrl">): Promise<void> {
  try {
    const ch = await giftingChannel(tenantId);
    if (!ch?.live) return;
    await slackService.postMessage(tenantId, { ...buildGiftClaimUpdate({ ...claim, appUrl: GIFTING_URL }), channelId: ch.channelId });
  } catch (err) {
    logger.error({ err, tenantId }, "gifting claim update failed");
  }
}

const WRITE_ALERT_GAP_MS = 30 * 60_000;
const lastWriteAlert = new Map<number, number>();
/** Tell the gifting channel a claim didn't reach the sheet; at most one every 30 minutes per tenant (the alert check covers a sheet that stays broken). Never throws. */
export async function notifyGiftSheetWriteFailed(tenantId: number, pageTitle: string, reason: string): Promise<void> {
  try {
    const now = Date.now();
    if (now - (lastWriteAlert.get(tenantId) ?? 0) < WRITE_ALERT_GAP_MS) return;
    const ch = await giftingChannel(tenantId);
    if (!ch?.alerts) return;
    lastWriteAlert.set(tenantId, now);
    await slackService.postMessage(tenantId, { ...buildSheetWriteFailedAlert(pageTitle, reason, GIFTING_URL), channelId: ch.channelId });
  } catch (err) {
    logger.error({ err, tenantId }, "gifting sheet-write alert failed");
  }
}

let alertsInflight = false;
/**
 * Every tick, for each Slack connection with a gifting channel and alerts on:
 * check the gifting sheet (problems, claims missing from it, gifts running
 * low or sold out) and post only what changed since the channel was last
 * told. The new state is saved with a compare-and-swap first, so two server
 * instances can't both post the same alert.
 */
export async function runGiftingAlertsTick(now = new Date()): Promise<void> {
  if (alertsInflight) return;
  alertsInflight = true;
  try {
    const rows = await db.select().from(slackConnectionsTable)
      .where(and(eq(slackConnectionsTable.status, "connected"), sql`coalesce(${slackConnectionsTable.metadata}->'giftingDigest'->>'channelId', '') <> ''`));
    for (const row of rows) {
      try {
        const cfg = readDigestSettings(row.metadata);
        if (!cfg.channelId || !cfg.alerts) continue;
        const input = await giftAlertInputs(row.tenantId, now);
        if (!input) continue;
        const prev = readAlertState(row.metadata);
        const { messages, next } = giftAlertsDue(prev, { ...input, appUrl: GIFTING_URL });
        const prevJson = JSON.stringify(((row.metadata ?? {}) as { giftingDigest?: { alertState?: unknown } }).giftingDigest?.alertState ?? null);
        if (JSON.stringify(next) === prevJson) continue;
        const claimed = await db.update(slackConnectionsTable)
          .set({ metadata: sql`jsonb_set(coalesce(${slackConnectionsTable.metadata}, '{}'::jsonb), '{giftingDigest,alertState}', ${JSON.stringify(next)}::jsonb)` })
          .where(and(eq(slackConnectionsTable.id, row.id), sql`coalesce(${slackConnectionsTable.metadata}->'giftingDigest'->'alertState', 'null'::jsonb) = ${prevJson}::jsonb`))
          .returning({ id: slackConnectionsTable.id });
        if (!claimed.length) continue;
        for (const msg of messages) {
          const ok = await slackService.postMessage(row.tenantId, { ...msg, channelId: cfg.channelId });
          logger.info({ tenantId: row.tenantId, ok, alert: msg.text }, "gifting alert");
        }
      } catch (err) {
        logger.error({ err, tenantId: row.tenantId }, "gifting alerts failed");
      }
    }
  } catch (err) {
    logger.error({ err }, "gifting alerts tick failed");
  } finally {
    alertsInflight = false;
  }
}

export function startGiftingDigestPoller(): void {
  const enabled = process.env.GIFTING_DIGEST_POLLER_ENABLED === "1" || process.env.NODE_ENV === "production";
  if (!enabled) return;
  setInterval(() => void runGiftingDigestTick(), TICK_MS).unref?.();
  setInterval(() => void runGiftingAlertsTick(), TICK_MS).unref?.();
  logger.info("gifting digest poller started");
}
