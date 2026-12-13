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
