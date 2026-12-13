/** Someone on a wizard list who already has a gift page or an order in the campaign running now. */
export interface ExistingRecipient { email: string; url?: string; createdAt?: string; madeBy: string; claimed: boolean; gift: string }

/** "page made Dec 12 from the reps' sheet, not claimed yet" / "already claimed Yeti Mug". */
export function existingLine(a: ExistingRecipient): string {
  if (a.claimed) return `already claimed${a.gift ? ` ${a.gift}` : " a gift"}`;
  const d = a.createdAt ? new Date(a.createdAt) : null;
  const when = d && Number.isFinite(d.getTime()) ? ` ${d.toLocaleDateString([], { month: "short", day: "numeric" })}` : "";
  return `page made${when}${a.madeBy === "sheet" ? " from the reps' sheet" : a.madeBy === "wizard" ? " in the wizard" : ""}, not claimed yet`;
}
