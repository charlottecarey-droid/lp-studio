/**
 * Backup of the holiday gifting sheet's Allocations and Inventory tabs, as
 * first set up (Enterprise Gifting Requests, Dec 2026). LP Studio uses it
 * for the Dandy workspace only, and only when the live sheet's own tab can't
 * be read or is empty, so the Sales Console keeps showing allocations,
 * gifts left and sold-out gifts. The live sheet always wins when it works.
 * Inventory is below; allocations come from a server setting (see below).
 */
import type { GiftTierKey } from "./gift-sheet-status";

export interface BaselineAllocation { email: string; name: string; role: string; premium: number; mid: number; swag: number }
export interface BaselineInventory { gift: string; ordered: number; tier: GiftTierKey }

/**
 * The original Allocations tab, read from the GIFT_BACKUP_ALLOCATIONS server
 * setting (JSON: [{ "email", "name", "premium", "mid", "swag" }, ...]) so
 * reps' names and emails aren't kept in the code. Empty when it isn't set;
 * rows without an email are skipped.
 */
export function backupAllocationsFromEnv(raw = process.env.GIFT_BACKUP_ALLOCATIONS): BaselineAllocation[] {
  if (!raw?.trim()) return [];
  try {
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return [];
    const n = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : 0);
    return list
      .map((a) => a as Record<string, unknown>)
      .filter((a) => typeof a?.email === "string" && a.email.includes("@"))
      .map((a) => ({ email: String(a.email).trim().toLowerCase(), name: String(a.name ?? "").trim(), role: String(a.role ?? ""), premium: n(a.premium), mid: n(a.mid), swag: n(a.swag) }));
  } catch {
    console.error("gift-backup: GIFT_BACKUP_ALLOCATIONS isn't valid JSON");
    return [];
  }
}

/** Gift names exactly as the gift form shows them. */
export const BASELINE_INVENTORY: BaselineInventory[] = [
  { gift: "Branded AirPods kit", ordered: 75, tier: "premium" },
  { gift: "Dandy Meta Ray-Bans", ordered: 75, tier: "premium" },
  { gift: "Yeti Mug and Wireless Charger Duo", ordered: 200, tier: "mid" },
  { gift: "Sugarfina Gourmet Candy Trio", ordered: 75, tier: "mid" },
  { gift: "Sugarfina Champagne Bears and Candy \"Bubbles\"", ordered: 75, tier: "mid" },
  { gift: "Columbia Zip Sweater", ordered: 42, tier: "swag" },
  { gift: "Dandy Windbreaker", ordered: 42, tier: "swag" },
  { gift: "Premium Zip Up Hoodie", ordered: 42, tier: "swag" },
];
