/**
 * Look a recipient up by email in the workspace's Sales contacts and return the
 * Salesforce Contact ID and Account ID, for the gifting tracking sheets.
 *
 * Read-only. Several contacts can share an email; the one with a Salesforce ID
 * wins (then the lowest local id), so a local wizard-made duplicate never hides
 * the real record.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { normEmail, pickBestMatch, type SfdcMatch } from "./sfdc-match";
import { db, salesAccountsTable, salesContactsTable } from "@workspace/db";

/** email (lowercased) → best match, for every email that has a contact. */
export async function lookupSfdcByEmails(tenantId: number, emails: string[]): Promise<Map<string, SfdcMatch>> {
  const wanted = [...new Set(emails.map(normEmail).filter(Boolean))];
  const out = new Map<string, SfdcMatch>();
  if (!wanted.length) return out;
  const rows = await db
    .select({
      email: sql<string>`lower(${salesContactsTable.email})`,
      contactId: salesContactsTable.id,
      sfContactId: salesContactsTable.salesforceId,
      sfAccountId: salesAccountsTable.salesforceId,
      accountName: salesAccountsTable.name,
    })
    .from(salesContactsTable)
    .innerJoin(salesAccountsTable, eq(salesAccountsTable.id, salesContactsTable.accountId))
    .where(and(eq(salesContactsTable.tenantId, tenantId), inArray(sql`lower(${salesContactsTable.email})`, wanted)));
  const grouped = new Map<string, SfdcMatch[]>();
  for (const r of rows) {
    const list = grouped.get(r.email) ?? [];
    list.push({ contactId: r.contactId, sfContactId: r.sfContactId ?? "", sfAccountId: r.sfAccountId ?? "", accountName: r.accountName ?? "" });
    grouped.set(r.email, list);
  }
  for (const [email, list] of grouped) { const best = pickBestMatch(list); if (best) out.set(email, best); }
  return out;
}

export async function lookupSfdcByEmail(tenantId: number, email: unknown): Promise<SfdcMatch | null> {
  const e = normEmail(email);
  if (!e) return null;
  return (await lookupSfdcByEmails(tenantId, [e])).get(e) ?? null;
}
