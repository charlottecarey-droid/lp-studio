/**
 * When the gifting sheet stops working, fill in from LP Studio's own data:
 *  - claims (orders) from the claims saved in LP Studio, when the sheet's
 *    claims tab can't be read or has no "Gift" or "Slug" column;
 *  - allocations (GIFT_BACKUP_ALLOCATIONS setting) and inventory from the
 *    original sheet (gift-baseline-data.ts), when those tabs are missing or empty.
 * Each part falls back on its own, so whatever still works on the sheet wins.
 * Pure functions; the route does the reading.
 */
import { BASELINE_INVENTORY, backupAllocationsFromEnv } from "./gift-baseline-data";
import { giftKey, type GiftOrderRow, type GiftSheetData, type GiftTierKey, type RepAllocation } from "./gift-sheet-status";

export interface SavedClaim { slug: string; createdAt: Date; fields: Record<string, unknown>; pageRepEmail: string | null }

/** A field by name, ignoring case and spaces/underscores ("Rep email" = "rep_email"). */
export function field(fields: Record<string, unknown>, ...names: string[]): string {
  const norm = (k: string) => k.toLowerCase().replace(/[\s_-]+/g, "");
  const want = new Set(names.map(norm));
  for (const [k, v] of Object.entries(fields)) if (want.has(norm(k)) && v != null && String(v).trim()) return String(v).trim();
  return "";
}

/** LP Studio's saved claims as order rows, the shape the sheet's claims tab gives. Claims without a gift are skipped. */
export function ordersFromSavedClaims(claims: SavedClaim[]): { orders: GiftOrderRow[]; claimed: Map<string, number> } {
  const orders: GiftOrderRow[] = [];
  const claimed = new Map<string, number>();
  for (const c of [...claims].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const gift = field(c.fields, "Gift");
    if (!gift) continue;
    claimed.set(giftKey(gift), (claimed.get(giftKey(gift)) ?? 0) + 1);
    orders.push({
      slug: c.slug, gift, shipDate: "", deliveredDate: "",
      repEmail: (c.pageRepEmail?.trim() || field(c.fields, "Rep email")).toLowerCase(),
      fallback: field(c.fields, "Fallback").toLowerCase(),
      timestamp: c.createdAt.toISOString(),
    });
  }
  return { orders, claimed };
}

export function baselineAllocations(raw?: string): Map<string, RepAllocation> {
  return new Map(backupAllocationsFromEnv(raw).map((a) => [a.email, { email: a.email, name: a.name, allocated: { premium: a.premium, mid: a.mid, swag: a.swag } }]));
}

export function baselineInventory(): { stock: Map<string, number>; tiers: Map<string, GiftTierKey> } {
  return {
    stock: new Map(BASELINE_INVENTORY.map((g) => [giftKey(g.gift), g.ordered])),
    tiers: new Map(BASELINE_INVENTORY.map((g) => [giftKey(g.gift), g.tier])),
  };
}

/**
 * The sheet's data with each broken part replaced. `sheet` is null when the
 * sheet couldn't be read at all; `sheetOrdersOk` says whether its claims tab
 * was usable. `saved` is LP Studio's claims, needed only when that tab isn't.
 * Returns the data and a plain-English list of what came from the backup.
 */
export function withBackup(sheet: GiftSheetData | null, sheetOrdersOk: boolean, saved: SavedClaim[] | null): { data: GiftSheetData; used: string[] } {
  const used: string[] = [];
  let orders = sheet?.orders ?? [];
  let claimed = sheet?.claimed ?? new Map<string, number>();
  if (!sheet || !sheetOrdersOk) {
    ({ orders, claimed } = ordersFromSavedClaims(saved ?? []));
    used.push("claimed gifts from the claims saved in LP Studio");
  }
  let allocations = sheet?.allocations;
  if (!allocations?.size) {
    const backup = baselineAllocations();
    if (backup.size) { allocations = backup; used.push("allocations from the original allocation list"); }
  }
  let stock = sheet?.stock ?? new Map<string, number>();
  let tiers = sheet?.tiers;
  if (!stock.size || !tiers?.size) { ({ stock, tiers } = baselineInventory()); used.push("inventory from the original inventory list"); }
  return { data: { stock, claimed, orders, tiers, allocations }, used };
}
