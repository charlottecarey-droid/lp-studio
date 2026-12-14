/** People Marketo holds more than once under one email: which record a list push uses. Pure. */

export interface MarketoDuplicate { id: number; email?: string; sfdcContactId?: string | null; sfdcLeadId?: string | null; updatedAt?: string | null }

/**
 * Which of several Marketo records with the same email to use: the one that
 * is a Salesforce contact, else a Salesforce lead, else the most recently
 * updated (ties: the oldest record). One only, so a list-triggered campaign
 * runs once for the person.
 */
export function pickMarketoDuplicate(records: MarketoDuplicate[]): MarketoDuplicate | null {
  const rank = (r: MarketoDuplicate): number => (r.sfdcContactId ? 2 : r.sfdcLeadId ? 1 : 0);
  const when = (r: MarketoDuplicate): number => { const t = Date.parse(r.updatedAt ?? ""); return Number.isFinite(t) ? t : 0; };
  return [...records].sort((a, b) => rank(b) - rank(a) || when(b) - when(a) || a.id - b.id)[0] ?? null;
}

/** Marketo's refusal to createOrUpdate by email because several records share it (error 1005). */
export const isDuplicateRefusal = (reasons: Array<{ code?: string; message?: string }> | undefined): boolean =>
  (reasons ?? []).some((x) => String(x.code) === "1005" || /multiple lead match/i.test(x.message ?? ""));

/**
 * A Salesforce id in its 18-character form (Marketo stores that one; LP Studio
 * often holds the 15-character one). "" for anything that isn't an id.
 */
export function sfdcId18(raw: string | null | undefined): string {
  const id = String(raw ?? "").trim();
  if (/^[A-Za-z0-9]{18}$/.test(id)) return id;
  if (!/^[A-Za-z0-9]{15}$/.test(id)) return "";
  const ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZ012345";
  let suffix = "";
  for (let i = 0; i < 3; i++) {
    let bits = 0;
    for (let j = 0; j < 5; j++) { const c = id[i * 5 + j]; if (c >= "A" && c <= "Z") bits |= 1 << j; }
    suffix += ALPHA[bits];
  }
  return id + suffix;
}

