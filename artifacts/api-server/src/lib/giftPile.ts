/**
 * Shared gift pile (Dec 2026). A workspace setting that stops gifts being
 * allocated per rep: from the moment it is on, every gift left in stock is one
 * pile, first come, first served. Recipients' claims were always limited by
 * stock alone, so what changes is what reps see (the pile, not "your loot")
 * and that there is nothing left to trade.
 *
 * An admin switches it on right away or from a date. Stored as the
 * "gift_shared_pile" row of lp_integrations: `enabled` plus `startsAt`.
 * Pure functions here; lib/giftPileStore.ts reads and saves the setting.
 */
import { GIFT_TIER_KEYS, tierKey, type GiftSheetData, type GiftTierKey } from "./gift-sheet-status";

export const GIFT_PILE_PROVIDER = "gift_shared_pile";

export interface GiftPileSetting {
  enabled: boolean;
  /** ISO time the pile opens; null = as soon as it is switched on. */
  startsAt: string | null;
  updatedBy?: string;
  updatedAt?: string;
}

export function readGiftPileSetting(row: { config: unknown; enabled: boolean } | null): GiftPileSetting {
  const c = (row?.config && typeof row.config === "object" ? row.config : {}) as Record<string, unknown>;
  const at = typeof c.startsAt === "string" && !Number.isNaN(Date.parse(c.startsAt)) ? new Date(c.startsAt).toISOString() : null;
  return {
    enabled: row?.enabled === true,
    startsAt: at,
    ...(typeof c.updatedBy === "string" ? { updatedBy: c.updatedBy } : {}),
    ...(typeof c.updatedAt === "string" ? { updatedAt: c.updatedAt } : {}),
  };
}

/** On, and its start time (if any) has passed. */
export function pileActive(s: Pick<GiftPileSetting, "enabled" | "startsAt">, now = new Date()): boolean {
  if (!s.enabled) return false;
  return !s.startsAt || Date.parse(s.startsAt) <= now.getTime();
}

/** Validates the admin's change: { enabled, startsAt? }. A start time must be a real date. */
export function parseGiftPilePatch(body: unknown): { enabled: boolean; startsAt: string | null } | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.enabled !== "boolean") return { error: "Say whether the shared pile is on or off." };
  if (!b.enabled || b.startsAt == null || b.startsAt === "") return { enabled: b.enabled, startsAt: null };
  const at = typeof b.startsAt === "string" ? Date.parse(b.startsAt) : NaN;
  if (Number.isNaN(at)) return { error: "That start date isn't a date." };
  return { enabled: true, startsAt: new Date(at).toISOString() };
}

export interface PileTier { tier: GiftTierKey; ordered: number; claimed: number; left: number }

/** The pile per tier: every gift ordered, less every claim, whoever's page it came from. */
export function sharedPile(data: Pick<GiftSheetData, "stock" | "claimed" | "tiers">): PileTier[] {
  return GIFT_TIER_KEYS.map((tier) => {
    let ordered = 0;
    let claimed = 0;
    let left = 0;
    for (const [name, qty] of data.stock) {
      if (data.tiers?.get(name) !== tier) continue;
      const taken = data.claimed.get(name) ?? 0;
      ordered += qty;
      claimed += taken;
      // Per gift: one gift claimed past its stock doesn't use up another's.
      left += Math.max(0, qty - taken);
    }
    return { tier, ordered, claimed, left };
  });
}

export interface StockRow { name: string; tier: GiftTierKey; ordered: number; /** 1-based row on the Inventory tab. */ row: number }

/**
 * The Inventory tab as rows an admin can restock: each gift with a tier, its
 * name as typed, its Ordered quantity and where that cell is. Rows without a
 * tier (Total, notes) are left out. `orderedCol` is 0-based; -1 when the tab
 * has no Ordered column.
 */
export function stockRows(values: string[][]): { orderedCol: number; rows: StockRow[] } {
  const headerIdx = values.findIndex((r) => r.some((c) => /^ordered$/i.test(String(c).trim())));
  if (headerIdx < 0) return { orderedCol: -1, rows: [] };
  const header = values[headerIdx].map((c) => String(c).trim());
  const nameCol = header.findIndex((h) => /^gift name/i.test(h));
  const orderedCol = header.findIndex((h) => /^ordered$/i.test(h));
  const tierCol = header.findIndex((h) => /^tier$/i.test(h));
  if (nameCol < 0 || tierCol < 0) return { orderedCol, rows: [] };
  const rows: StockRow[] = [];
  values.forEach((r, i) => {
    if (i <= headerIdx) return;
    const name = String(r[nameCol] ?? "").trim();
    const tier = tierKey(String(r[tierCol] ?? ""));
    const ordered = Number(String(r[orderedCol] ?? "").replace(/[$,\s]/g, ""));
    if (name && tier) rows.push({ name, tier, ordered: Number.isFinite(ordered) ? ordered : 0, row: i + 1 });
  });
  return { orderedCol, rows };
}

/** Validates a restock: { gift, add } where add is a whole number of gifts (negative takes some away). */
export function parseRestock(body: unknown): { gift: string; add: number } | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const gift = typeof b.gift === "string" ? b.gift.trim() : "";
  if (!gift) return { error: "Choose a gift." };
  const add = Number(b.add);
  if (!Number.isInteger(add) || add === 0 || Math.abs(add) > 10_000) return { error: "Enter a whole number of gifts to add, like 20." };
  return { gift, add };
}
