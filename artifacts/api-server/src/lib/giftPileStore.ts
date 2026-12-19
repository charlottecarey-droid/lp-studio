/** Reads and saves the shared gift pile setting (rules in lib/giftPile.ts). */
import { getIntegration, upsertIntegration } from "./lpIntegrationsStore";
import { GIFT_PILE_PROVIDER, pileActive, readGiftPileSetting, type GiftPileSetting } from "./giftPile";

export async function loadGiftPileSetting(tenantId: number): Promise<GiftPileSetting> {
  return readGiftPileSetting(await getIntegration(GIFT_PILE_PROVIDER, tenantId));
}

/** Whether the workspace's gifts are one shared pile right now. A failed lookup reads as off. */
export async function giftPileActive(tenantId: number, now = new Date()): Promise<boolean> {
  try {
    return pileActive(await loadGiftPileSetting(tenantId), now);
  } catch (err) {
    console.error("gift-pile: setting lookup failed:", err);
    return false;
  }
}

export async function saveGiftPileSetting(tenantId: number, patch: { enabled: boolean; startsAt: string | null }, by: string, now = new Date()): Promise<GiftPileSetting> {
  const config = { startsAt: patch.startsAt, updatedBy: by, updatedAt: now.toISOString() };
  await upsertIntegration(GIFT_PILE_PROVIDER, config, patch.enabled, tenantId);
  return { enabled: patch.enabled, ...config };
}
