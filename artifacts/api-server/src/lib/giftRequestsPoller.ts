// Gift requests sheet: every 5 minutes, check each workspace's linked sheet
// for people marked to send to, make their gift pages and write the links
// back (see giftRequestsSheet). Production-only unless
// GIFT_REQUESTS_POLLER_ENABLED=1; never throws.
import { logger } from "./logger";
import { runGiftRequests, tenantsWithGiftRequests } from "./giftRequestsSheet";

const TICK_MS = 5 * 60 * 1000;
let inflight = false;

export async function runGiftRequestsTick(): Promise<void> {
  if (inflight) return;
  inflight = true;
  try {
    for (const tenantId of await tenantsWithGiftRequests()) {
      const run = await runGiftRequests(tenantId).catch((err) => {
        logger.error({ err, tenantId }, "gift requests tick failed");
        return null;
      });
      if (run && (run.created || run.problems.length)) logger.info({ tenantId, created: run.created, linked: run.linked, flagged: run.flagged, waiting: run.waiting, problems: run.problems }, "gift requests checked");
    }
  } catch (err) {
    logger.error({ err }, "gift requests tick failed");
  } finally {
    inflight = false;
  }
}

export function startGiftRequestsPoller(): void {
  const enabled = process.env.GIFT_REQUESTS_POLLER_ENABLED === "1" || process.env.NODE_ENV === "production";
  if (!enabled) return;
  setInterval(() => void runGiftRequestsTick(), TICK_MS).unref?.();
  logger.info("gift requests poller started");
}
