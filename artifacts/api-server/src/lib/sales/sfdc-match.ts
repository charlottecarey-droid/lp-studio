/** Pure pieces of the Salesforce-ID lookup for the gifting sheets (no DB). */
export interface SfdcMatch {
  /** Local sales_contacts.id of the match. */
  contactId: number;
  /** Salesforce Contact ID (003…), "" when the contact isn't linked to Salesforce. */
  sfContactId: string;
  /** Salesforce Account ID (001…), "" when the account isn't linked to Salesforce. */
  sfAccountId: string;
  accountName: string;
}

export const SF_COLUMNS = ["Salesforce Contact ID", "Salesforce Account ID", "Salesforce match"] as const;

export const normEmail = (v: unknown): string => (typeof v === "string" ? v.trim().toLowerCase() : "");

/** Several contacts can share an email: the one with a Salesforce ID wins, then the lowest local id. */
export function pickBestMatch(matches: SfdcMatch[]): SfdcMatch | null {
  if (!matches.length) return null;
  return [...matches].sort((a, b) => (Number(!!b.sfContactId) - Number(!!a.sfContactId)) || a.contactId - b.contactId)[0];
}

/** "matched" | "no Salesforce ID" (contact found, not linked) | "no contact". */
export function matchLabel(m: SfdcMatch | null | undefined): string {
  if (!m) return "no contact";
  return m.sfContactId ? "matched" : "no Salesforce ID";
}

/** The three sheet cells, in SF_COLUMNS order. */
export function sfSheetColumns(m: SfdcMatch | null | undefined): [string, string, string] {
  return [m?.sfContactId ?? "", m?.sfAccountId ?? "", matchLabel(m)];
}
