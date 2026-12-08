import { getTenantId } from "../../middleware/requireAuth";
import { tenantPagesWhere } from "../../lib/pagePrivacy";
import { Router } from "express";
import { randomBytes } from "crypto";
import { eq, desc, and, or, isNotNull, sql, inArray } from "drizzle-orm";
import { db } from "@workspace/db";
import { cleanAccountDisplayName } from "@workspace/lead-utils";
import {
  salesAccountsTable,
  salesContactsTable,
  salesSignalsTable,
  salesHotlinksTable,
  lpPagesTable,
  sfdcConnectionsTable,
} from "@workspace/db";
import { restoreRows } from "../../lib/restoreRows";
import { SfdcService } from "../../lib/sfdc-service";
import type { AccountTeamMember } from "@workspace/db";
import { loadHeadshotIndex, attachHeadshots } from "../../lib/sales/rep-headshots";
import {
  rankAndDedupeAccounts,
  type AccountSearchCandidate,
} from "../../lib/sales/account-search";

import { syncAccountsFromSheet } from "../../lib/accountSheetSync";
import { ACCOUNT_STATUSES, isClosedWon } from "../../lib/sales/account-status";
import {
  findDuplicateGroups,
  mergedAccountFields,
  dismissedIds,
  type MergeAccount,
} from "../../lib/sales/account-merge";
const SHEET_ID_RE = /^[A-Za-z0-9_-]{20,}$/;

const router = Router();

// ─── GET /sales/accounts/search?q= ───────────────────────────────────────────
// P0-B — typeahead account search returning ranked matches with a confidence
// indicator and a dedupe signal. For each match:
//   { id, name, domain, crmId?, source (crm|local), dataRichness, confidence,
//     isLikelyDuplicateOf? }
// Ranking puts the highest-confidence / richest-data account first; accounts
// that look like the same company (same normalized domain/name) are grouped and
// flagged so the UI can warn before creating a duplicate. When the tenant has a
// connected CRM/SFDC the search includes CRM autocomplete results merged with
// local accounts (deduped by domain/name); without a connection it returns
// local accounts only. Fail-open throughout — CRM errors never block local
// results. The pure ranking/dedupe/confidence logic lives in
// lib/sales/account-search.ts (unit-tested).
router.get("/accounts/search", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res); if (tenantId === null) return;
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 50);

    // Local accounts + their richness signals (contacts, opportunities, notes,
    // enriched fields). A LIKE filter narrows the candidate set; an empty query
    // returns the most-recently-updated accounts (pure richness ordering).
    const like = q ? `%${q.replace(/[%_]/g, (m) => `\\${m}`)}%` : null;
    const rows = await db.execute(sql`
      SELECT
        sa.id, sa.salesforce_id, sa.name, sa.display_name, sa.domain,
        sa.industry, sa.segment, sa.num_locations, sa.notes,
        (SELECT COUNT(*)::int FROM sales_contacts sc WHERE sc.account_id = sa.id) AS contact_count,
        (SELECT COUNT(*)::int FROM sfdc_opportunities op WHERE op.account_id = sa.id) AS opportunity_count
      FROM sales_accounts sa
      WHERE sa.tenant_id = ${tenantId}
        ${like
          ? sql`AND (sa.name ILIKE ${like} OR sa.display_name ILIKE ${like} OR sa.domain ILIKE ${like})`
          : sql``}
      ORDER BY sa.updated_at DESC
      LIMIT 200
    `);

    const localCandidates: AccountSearchCandidate[] = rows.rows.map((r) => {
      const row = r as Record<string, unknown>;
      const enrichedFieldCount = [row.domain, row.industry, row.segment, row.num_locations]
        .filter((v) => v !== null && v !== undefined && String(v).trim() !== "").length;
      return {
        id: row.id as number,
        crmId: (row.salesforce_id as string | null) ?? undefined,
        name: (row.display_name as string | null)?.trim() || (row.name as string),
        domain: (row.domain as string | null) ?? null,
        // Surfaced so the agenda builder can show which segment it will match
        // on before the rep decides whether to override it.
        segment: (row.segment as string | null) ?? null,
        source: "local",
        contactCount: (row.contact_count as number) ?? 0,
        opportunityCount: (row.opportunity_count as number) ?? 0,
        hasNotes: Boolean(row.notes && String(row.notes).trim()),
        enrichedFieldCount,
      };
    });

    // CRM autocomplete — only when this tenant has a connected SFDC org. The
    // local rows already mirror synced SFDC accounts (they carry salesforce_id),
    // so we surface UNSYNCED CRM-side matches by querying live. Fail-open: any
    // error (no connection, token expired, rate limit) silently yields no CRM
    // rows and the local results stand on their own.
    let crmCandidates: AccountSearchCandidate[] = [];
    if (q) {
      try {
        const [conn] = await db
          .select({ id: sfdcConnectionsTable.id })
          .from(sfdcConnectionsTable)
          .where(and(eq(sfdcConnectionsTable.tenantId, tenantId), eq(sfdcConnectionsTable.status, "connected")))
          .orderBy(desc(sfdcConnectionsTable.createdAt))
          .limit(1);
        if (conn) {
          crmCandidates = await fetchCrmAccountMatches(conn.id, q);
        }
      } catch (err) {
        console.warn("GET /sales/accounts/search: CRM autocomplete skipped (fail-open):", err);
        crmCandidates = [];
      }
    }

    const results = rankAndDedupeAccounts(q, [...localCandidates, ...crmCandidates], { limit });
    res.json({ results, crmConnected: crmCandidates.length > 0 });
  } catch (err) {
    console.error("GET /sales/accounts/search error:", err);
    res.status(500).json({ error: "Failed to search accounts" });
  }
});

/**
 * Live CRM (SFDC) account autocomplete for the search typeahead. Returns CRM
 * candidates that are NOT already mirrored locally (the route dedupes against
 * local rows by domain/name anyway). Fail-open: returns [] on any error.
 *
 * SOQL is parameterised via a soft-matched, escaped query string (the SFDC
 * service hardcodes the field list — no user fields are interpolated other than
 * the escaped search term). Kept defensive so a CRM hiccup never blocks local
 * search.
 */
async function fetchCrmAccountMatches(connectionId: number, query: string): Promise<AccountSearchCandidate[]> {
  // Lazy import so the search route doesn't pull the SFDC service into every
  // accounts request, and so a missing service module fails open.
  let sfdcService: typeof import("../../lib/sfdc-service").sfdcService;
  try {
    ({ sfdcService } = await import("../../lib/sfdc-service"));
  } catch {
    return [];
  }
  const escaped = query.replace(/['\\]/g, "\\$&");
  const soql = `SELECT Id, Name, Website FROM Account WHERE Name LIKE '%${escaped}%' ORDER BY LastModifiedDate DESC LIMIT 25`;
  const result = await sfdcService.querySalesforce(connectionId, soql);
  const records = ((result as unknown as { records?: Array<Record<string, unknown>> })?.records) ?? [];
  return records
    .filter((rec) => typeof rec?.Name === "string" && (rec.Name as string).trim())
    .map((rec) => ({
      crmId: String(rec.Id ?? ""),
      name: rec.Name as string,
      domain: typeof rec.Website === "string" ? rec.Website : null,
      source: "crm" as const,
      // CRM-side richness is unknown from a name lookup; left at 0 so a fully
      // synced local row (with contacts/opps) outranks the raw CRM hit.
      contactCount: 0,
      opportunityCount: 0,
    }));
}

// snake_case → camelCase helper for raw SQL rows
function rowToCamel(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k.replace(/_([a-z])/g, (_, c) => c.toUpperCase())] = v;
  }
  return out;
}

// List all accounts — derives abmTier from contacts when the account column is empty
router.get("/accounts", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res); if (tenantId === null) return;
    const rows = await db.execute(sql`
      SELECT
        sa.*,
        COALESCE(
          NULLIF(sa.abm_tier, ''),
          (
            SELECT sc.tier
            FROM sales_contacts sc
            WHERE sc.account_id = sa.id
              AND sc.tier IS NOT NULL
              AND sc.tier <> ''
            GROUP BY sc.tier
            ORDER BY COUNT(*) DESC
            LIMIT 1
          )
        ) AS abm_tier,
        (
          SELECT COUNT(*)::int
          FROM sales_contacts sc2
          WHERE sc2.account_id = sa.id
        ) AS contact_count
      FROM sales_accounts sa
      WHERE sa.tenant_id = ${tenantId}
      ORDER BY sa.updated_at DESC
    `);
    res.json(rows.rows.map(r => rowToCamel(r as Record<string, unknown>)));
  } catch (err) {
    console.error("GET /sales/accounts error:", err);
    res.status(500).json({ error: "Failed to load accounts" });
  }
});

// ─── Duplicates + merge ──────────────────────────────────────────────────────
// Registered before "/accounts/:id" so Express doesn't read "duplicates" or
// "merge" as an :id.

async function loadMergeAccounts(tenantId: number, ids?: number[]): Promise<MergeAccount[]> {
  const rows = await db
    .select({
      account: salesAccountsTable,
      contactCount: sql<number>`(SELECT COUNT(*)::int FROM sales_contacts sc WHERE sc.account_id = ${salesAccountsTable.id})`,
    })
    .from(salesAccountsTable)
    .where(and(
      eq(salesAccountsTable.tenantId, tenantId),
      ids ? inArray(salesAccountsTable.id, ids) : undefined,
    ));
  return rows.map((r) => ({ ...r.account, contactCount: r.contactCount }));
}

/** Likely-duplicate accounts, grouped, each with the one we'd keep. */
router.get("/accounts/duplicates", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res); if (tenantId === null) return;
    const accounts = await loadMergeAccounts(tenantId);
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const groups = findDuplicateGroups(accounts).map((g) => ({
      ...g,
      accounts: g.accountIds.map((id) => {
        const a = byId.get(id)!;
        return {
          id: a.id, name: a.name, displayName: a.displayName, domain: a.domain,
          owner: a.owner, salesforceId: a.salesforceId, contactCount: a.contactCount ?? 0,
          createdAt: a.createdAt,
        };
      }),
    }));
    res.json({ groups });
  } catch (err) {
    console.error("GET /sales/accounts/duplicates error:", err);
    res.status(500).json({ error: "Failed to look for duplicates" });
  }
});

/** "These aren't duplicates": remember it on each account so the group stops being suggested. */
router.post("/accounts/duplicates/dismiss", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res); if (tenantId === null) return;
    const ids = parseIdList((req.body as { ids?: unknown })?.ids);
    if (ids.length < 2) { res.status(400).json({ error: "Pick at least two accounts" }); return; }
    const accounts = await loadMergeAccounts(tenantId, ids);
    for (const a of accounts) {
      const others = accounts.map((o) => o.id).filter((id) => id !== a.id);
      const meta = (a.metadata && typeof a.metadata === "object" ? a.metadata : {}) as Record<string, unknown>;
      const notDuplicateOf = [...new Set([...dismissedIds(meta), ...others])];
      await db.update(salesAccountsTable)
        .set({ metadata: { ...meta, notDuplicateOf } })
        .where(and(eq(salesAccountsTable.tenantId, tenantId), eq(salesAccountsTable.id, a.id)));
    }
    res.json({ ok: true });
  } catch (err) {
    console.error("POST /sales/accounts/duplicates/dismiss error:", err);
    res.status(500).json({ error: "Failed to save" });
  }
});

/**
 * Merge accounts into one.
 *
 * Everything hanging off the merged-away accounts (contacts, pages, signals,
 * briefings, campaigns, agendas, opportunities, saved audiences, child
 * accounts) is moved to the kept account, blanks on the kept account are
 * filled from the others, and the others are deleted — all in one
 * transaction, so a failure leaves every account as it was.
 *
 * Contacts are moved as they are: the same person on both accounts stays as
 * two contact rows.
 */
router.post("/accounts/merge", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res); if (tenantId === null) return;
    const body = req.body as { primaryId?: unknown; mergeIds?: unknown };
    const primaryId = Number(body.primaryId);
    const mergeIds = parseIdList(body.mergeIds).filter((id) => id !== primaryId);
    if (!Number.isInteger(primaryId) || primaryId <= 0 || mergeIds.length === 0) {
      res.status(400).json({ error: "Pick the account to keep and at least one to merge into it" });
      return;
    }
    if (mergeIds.length > 50) { res.status(400).json({ error: "Merge at most 50 accounts at a time" }); return; }

    const accounts = await loadMergeAccounts(tenantId, [primaryId, ...mergeIds]);
    const primary = accounts.find((a) => a.id === primaryId);
    // Kept in the order the caller sent, which decides whose value fills a blank.
    const others = mergeIds.map((id) => accounts.find((a) => a.id === id)).filter((a): a is MergeAccount => Boolean(a));
    if (!primary || others.length !== mergeIds.length) { res.status(404).json({ error: "Account not found" }); return; }

    const updates = mergedAccountFields(primary, others);
    // The ids were just loaded under this tenant, so `IN (gone)` is tenant-safe
    // on tables that carry no tenant_id of their own.
    const gone = sql.join(mergeIds.map((id) => sql`${id}`), sql`, `);
    const numeric = sql.raw(`'^[0-9]{1,9}$'`);
    // filters.accountIds / metadata.accountIds: swap merged ids for the kept one.
    const remap = (col: string) => sql`(
      SELECT COALESCE(jsonb_agg(DISTINCT v), '[]'::jsonb)
      FROM (
        SELECT CASE WHEN e::int IN (${gone}) THEN ${primaryId}::int ELSE e::int END AS v
        FROM jsonb_array_elements_text(${sql.raw(col)} -> 'accountIds') e
        WHERE e ~ ${numeric}
      ) t
    )`;
    const touches = (col: string) => sql`
      jsonb_typeof(${sql.raw(col)} -> 'accountIds') = 'array'
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(${sql.raw(col)} -> 'accountIds') e
        WHERE CASE WHEN e ~ ${numeric} THEN e::int IN (${gone}) ELSE false END
      )`;

    // Saved audiences are created outside the migrations, so a workspace
    // database can lack the table; a missing table must not fail the merge.
    const audienceCheck = await db.execute(sql`SELECT to_regclass('public.sales_audiences') IS NOT NULL AS present`);
    const hasAudiences = (audienceCheck.rows[0] as { present?: boolean } | undefined)?.present === true;

    const moved = await db.transaction(async (tx) => {
      const contacts = await tx.execute(sql`UPDATE sales_contacts SET account_id = ${primaryId} WHERE account_id IN (${gone})`);
      const pages = await tx.execute(sql`UPDATE lp_pages SET account_id = ${primaryId} WHERE account_id IN (${gone})`);
      await tx.execute(sql`UPDATE sales_signals SET account_id = ${primaryId} WHERE account_id IN (${gone})`);
      await tx.execute(sql`UPDATE sales_briefings SET account_id = ${primaryId} WHERE account_id IN (${gone})`);
      await tx.execute(sql`UPDATE sales_inbound_emails SET account_id = ${primaryId} WHERE account_id IN (${gone})`);
      await tx.execute(sql`UPDATE sales_email_campaigns SET account_id = ${primaryId} WHERE account_id IN (${gone})`);
      await tx.execute(sql`UPDATE sales_event_agendas SET account_id = ${primaryId} WHERE account_id IN (${gone})`);
      await tx.execute(sql`UPDATE sfdc_opportunities SET account_id = ${primaryId} WHERE account_id IN (${gone})`);
      await tx.execute(sql`UPDATE sfdc_leads SET converted_account_id = ${primaryId} WHERE converted_account_id IN (${gone})`);
      await tx.execute(sql`
        UPDATE sales_accounts SET parent_account_id = ${primaryId}
        WHERE tenant_id = ${tenantId} AND parent_account_id IN (${gone}) AND id <> ${primaryId}`);
      if (hasAudiences) await tx.execute(sql`
        UPDATE sales_audiences SET filters = jsonb_set(filters::jsonb, '{accountIds}', ${remap("filters::jsonb")})
        WHERE tenant_id = ${tenantId} AND ${touches("filters::jsonb")}`);
      await tx.execute(sql`
        UPDATE sales_email_campaigns SET metadata = jsonb_set(metadata::jsonb, '{accountIds}', ${remap("metadata::jsonb")})
        WHERE ${touches("metadata::jsonb")}`);

      // Delete before updating: the kept account may be taking over a
      // Salesforce id that is unique per workspace and still on a merged row.
      await tx.delete(salesAccountsTable)
        .where(and(eq(salesAccountsTable.tenantId, tenantId), inArray(salesAccountsTable.id, mergeIds)));
      if (primary.parentAccountId !== null && mergeIds.includes(primary.parentAccountId)) {
        (updates as Record<string, unknown>).parentAccountId = null;
      }
      const { id: _id, contactCount: _c, createdAt: _created, ...set } = updates as Record<string, unknown>;
      // Always touch the row so it sorts to the top of the list after a merge.
      const [account] = await tx.update(salesAccountsTable)
        .set({ ...set, updatedAt: new Date() })
        .where(and(eq(salesAccountsTable.tenantId, tenantId), eq(salesAccountsTable.id, primaryId)))
        .returning();
      return { account, contacts: contacts.rowCount ?? 0, pages: pages.rowCount ?? 0 };
    });

    res.json({ ok: true, account: moved.account, merged: mergeIds.length, moved: { contacts: moved.contacts, pages: moved.pages } });
  } catch (err) {
    console.error("POST /sales/accounts/merge error:", err);
    res.status(500).json({ error: "Failed to merge accounts. Nothing was changed." });
  }
});

function parseIdList(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
}

// Get single account
router.get("/accounts/:id", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res); if (tenantId === null) return;
    const [account] = await db
      .select()
      .from(salesAccountsTable)
      .where(and(eq(salesAccountsTable.tenantId, tenantId), eq(salesAccountsTable.id, Number(req.params.id))));
    if (!account) {
      res.status(404).json({ error: "Account not found" });
      return;
    }

    /**
     * Borrow account-team headshots from the Sales Reps library.
     *
     * Salesforce gives us SmallPhotoUrl, which needs a Salesforce session to
     * fetch and renders broken anywhere public. The library photo lives in our
     * own object storage, so one headshot per rep serves the account page,
     * event agendas and the microsite meet-the-team block alike.
     */
    const members = (account.accountTeam?.members ?? []) as AccountTeamMember[];
    if (members.length > 0) {
      const index = await loadHeadshotIndex(tenantId);
      const resolved = attachHeadshots(
        members.map((m) => ({ name: m.name, email: m.email, imageUrl: undefined })),
        index,
      );
      account.accountTeam = {
        ...(account.accountTeam ?? {}),
        members: members.map((m, i) => ({ ...m, photoUrl: resolved[i].imageUrl ?? m.photoUrl })),
      };
    }

    res.json(account);
  } catch (err) {
    console.error("GET /sales/accounts/:id error:", err);
    res.status(500).json({ error: "Failed to load account" });
  }
});

// Create account
router.post("/accounts", async (req, res): Promise<void> => {
  const tenantId = getTenantId(req, res); if (tenantId === null) return;
  const { name, salesforceId, domain, industry, segment, parentAccountId, status, owner, notes, metadata } = req.body;
  if (!name || typeof name !== "string") {
    res.status(400).json({ error: "name is required" });
    return;
  }
  try {
    const [account] = await db
      .insert(salesAccountsTable)
      .values({
        tenantId,
        salesforceId: salesforceId ?? null,
        name,
        // Auto-derive the clean display name when the raw CRM name carries
        // decoration ("-HQ", corporate suffixes); NULL when already clean so
        // the UI's displayName ?? name fallback stays meaningful.
        displayName: (() => {
          const cleaned = cleanAccountDisplayName(name);
          return cleaned && cleaned !== (name ?? "").trim() ? cleaned : null;
        })(),
        domain: domain ?? null,
        industry: industry ?? null,
        segment: segment ?? null,
        parentAccountId: parentAccountId ?? null,
        status: status ?? "prospect",
        owner: owner ?? null,
        notes: notes ?? null,
        metadata: metadata ?? {},
      })
      .returning();
    res.status(201).json(account);
  } catch (err) {
    console.error("POST /sales/accounts error:", err);
    res.status(500).json({ error: "Failed to create account" });
  }
});

// Update account
/** Free-text fields a rep can set from the Edit details form. "" clears to null. */
const EDITABLE_TEXT_FIELDS = [
  "displayName", "salesforceId", "domain", "industry", "segment", "owner",
  "notes", "abmTier", "abmStage", "practiceSegment", "dsoSize",
  "privateEquityFirm", "address", "city", "state", "zip", "country",
] as const;

router.patch("/accounts/:id", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res); if (tenantId === null) return;
    const id = Number(req.params.id);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const updates: Record<string, unknown> = {};

    if (body.name !== undefined) {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name) { res.status(400).json({ error: "An account needs a name" }); return; }
      updates.name = name;
    }
    for (const field of EDITABLE_TEXT_FIELDS) {
      const v = body[field];
      if (v === undefined) continue;
      if (v !== null && typeof v !== "string") { res.status(400).json({ error: `${field} must be text` }); return; }
      updates[field] = v === null || v.trim() === "" ? null : v.trim();
    }
    if (body.status !== undefined) {
      if (typeof body.status !== "string" || !(ACCOUNT_STATUSES as readonly string[]).includes(body.status)) {
        res.status(400).json({ error: "Unknown status" }); return;
      }
      updates.status = body.status;
    }
    if (body.numLocations !== undefined) {
      const n = body.numLocations === null || body.numLocations === "" ? null : Number(body.numLocations);
      if (n !== null && (!Number.isInteger(n) || n < 0)) { res.status(400).json({ error: "Locations must be a whole number" }); return; }
      updates.numLocations = n;
    }
    if (body.parentAccountId !== undefined) updates.parentAccountId = body.parentAccountId;
    if (body.metadata !== undefined) updates.metadata = body.metadata;

    // Salesforce ids are unique per workspace; say which account has it
    // rather than failing on the index.
    if (typeof updates.salesforceId === "string") {
      const [taken] = await db
        .select({ id: salesAccountsTable.id, name: salesAccountsTable.name })
        .from(salesAccountsTable)
        .where(and(
          eq(salesAccountsTable.tenantId, tenantId),
          sql`left(${salesAccountsTable.salesforceId}, 15) = left(${updates.salesforceId}, 15)`,
          sql`${salesAccountsTable.id} <> ${id}`,
        ))
        .limit(1);
      if (taken) {
        res.status(409).json({ error: `That Salesforce ID is already on "${taken.name}". Merge the two accounts instead.`, conflictAccountId: taken.id });
        return;
      }
    }

    if (Object.keys(updates).length === 0) { res.status(400).json({ error: "Nothing to update" }); return; }

    const [updated] = await db
      .update(salesAccountsTable)
      .set(updates)
      .where(and(eq(salesAccountsTable.tenantId, tenantId), eq(salesAccountsTable.id, id)))
      .returning();

    if (!updated) {
      res.status(404).json({ error: "Account not found" });
      return;
    }
    // A Closed - Won account is a customer, whichever field this edit touched.
    if (isClosedWon(updated.abmStage) && updated.status !== "customer") {
      const [fixed] = await db
        .update(salesAccountsTable)
        .set({ status: "customer" })
        .where(and(eq(salesAccountsTable.tenantId, tenantId), eq(salesAccountsTable.id, id)))
        .returning();
      res.json(fixed ?? updated);
      return;
    }
    res.json(updated);
  } catch (err) {
    console.error("PATCH /sales/accounts/:id error:", err);
    res.status(500).json({ error: "Failed to update account" });
  }
});

// Bulk-delete accounts by IDs (cascades to contacts, signals, briefings).
// Returns the full deleted rows + cascade-deleted children for Undo.
// NOTE: must be registered before "/accounts/:id" so Express does not match
// "bulk" as an :id param.
router.delete("/accounts/bulk", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res); if (tenantId === null) return;
    const { ids } = req.body as { ids?: number[] };
    if (!Array.isArray(ids) || ids.length === 0) {
      res.status(400).json({ error: "ids must be a non-empty array" });
      return;
    }

    const contacts = await db.select().from(salesContactsTable)
      .where(and(eq(salesContactsTable.tenantId, tenantId), inArray(salesContactsTable.accountId, ids)));
    const signals = await db.select().from(salesSignalsTable)
      .where(and(eq(salesSignalsTable.tenantId, tenantId), inArray(salesSignalsTable.accountId, ids)));

    const deleted = await db
      .delete(salesAccountsTable)
      .where(and(
        eq(salesAccountsTable.tenantId, tenantId),
        inArray(salesAccountsTable.id, ids),
      ))
      .returning();
    res.json({ ok: true, deleted: deleted.length, restore: { accounts: deleted, contacts, signals } });
  } catch (err) {
    console.error("DELETE /sales/accounts/bulk error:", err);
    res.status(500).json({ error: "Failed to delete accounts" });
  }
});

// Delete account — returns the deleted account plus its cascade-deleted
// contacts/signals so the client can offer an Undo.
router.delete("/accounts/:id", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res); if (tenantId === null) return;
    const id = Number(req.params.id);

    // Snapshot cascade-deleted children before the delete removes them.
    const contacts = await db.select().from(salesContactsTable)
      .where(and(eq(salesContactsTable.tenantId, tenantId), eq(salesContactsTable.accountId, id)));
    const signals = await db.select().from(salesSignalsTable)
      .where(and(eq(salesSignalsTable.tenantId, tenantId), eq(salesSignalsTable.accountId, id)));

    const [deleted] = await db
      .delete(salesAccountsTable)
      .where(and(
        eq(salesAccountsTable.tenantId, tenantId),
        eq(salesAccountsTable.id, id),
      ))
      .returning();
    if (!deleted) {
      res.status(404).json({ error: "Account not found" });
      return;
    }
    res.json({ ok: true, restore: { accounts: [deleted], contacts, signals } });
  } catch (err) {
    console.error("DELETE /sales/accounts/:id error:", err);
    res.status(500).json({ error: "Failed to delete account" });
  }
});

// Restore accounts (and their contacts/signals) deleted via Undo.
router.post("/accounts/restore", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res); if (tenantId === null) return;
    const { accounts, contacts, signals } = req.body as {
      accounts?: unknown[]; contacts?: unknown[]; signals?: unknown[];
    };
    // Accounts first so FK references from contacts/signals resolve.
    const restoredAccounts = await restoreRows(salesAccountsTable, accounts, { tenantId });
    const restoredContacts = await restoreRows(salesContactsTable, contacts, { tenantId });
    const restoredSignals = await restoreRows(salesSignalsTable, signals, { tenantId });
    res.json({ ok: true, restored: { accounts: restoredAccounts, contacts: restoredContacts, signals: restoredSignals } });
  } catch (err) {
    console.error("POST /sales/accounts/restore error:", err);
    res.status(500).json({ error: "Failed to restore accounts" });
  }
});

// Delete ALL accounts for tenant.
//
// Every child relation of sales_accounts now carries an explicit ON DELETE rule
// (CASCADE: sales_contacts/signals/briefings; SET NULL:
// sales_email_campaigns.account_id, sfdc_opportunities.account_id,
// sfdc_leads.converted_account_id + converted_contact_id, sales_inbound_emails.
// account_id) — installed by migration 0066 + the converted_contact_id self-heal
// and present in the drizzle schema. So we just delete the accounts and let the
// constraints do the removal/nulling, exactly like DELETE /accounts/:id and
// /accounts/bulk. (The previous hand-rolled UPDATE pass was redundant AND
// referenced sfdc_leads.account_id — a column that doesn't exist — which 500'd
// the whole clear once a lead was present.)
router.delete("/accounts", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res); if (tenantId === null) return;
    await db.delete(salesAccountsTable).where(eq(salesAccountsTable.tenantId, tenantId));
    res.json({ ok: true });
  } catch (err) {
    console.error("DELETE /sales/accounts error:", err);
    res.status(500).json({ error: "Failed to clear accounts" });
  }
});

// ─── Token generation helper ────────────────────────────────
function generateToken(): string {
  return randomBytes(12).toString("base64url").slice(0, 16);
}

async function generateUniqueToken(maxAttempts = 5): Promise<string> {
  for (let i = 0; i < maxAttempts; i++) {
    const token = generateToken();
    const existing = await db.select({ id: salesHotlinksTable.id })
      .from(salesHotlinksTable)
      .where(eq(salesHotlinksTable.token, token))
      .limit(1);
    if (existing.length === 0) return token;
  }
  throw new Error("Failed to generate unique token after multiple attempts");
}

// GET /accounts/:id/microsites — list distinct pages for this account
/**
 * Replace an account's team by hand.
 *
 * Salesforce-sourced members are kept distinguishable (`source`), so a later
 * re-sync can refresh those without discarding anything typed here. Sending a
 * member with no name drops it rather than storing a blank row.
 */
router.put("/accounts/:id/team", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res); if (tenantId === null) return;
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) { res.status(400).json({ error: "Invalid id" }); return; }

    const raw = Array.isArray((req.body as { members?: unknown[] })?.members)
      ? ((req.body as { members: unknown[] }).members)
      : [];
    const members: AccountTeamMember[] = raw
      .map((m) => {
        const o = (m ?? {}) as Record<string, unknown>;
        const name = String(o.name ?? "").trim();
        if (!name) return null;
        const out: AccountTeamMember = {
          name,
          source: o.source === "salesforce" ? "salesforce" : "manual",
        };
        for (const k of ["title", "email", "phone", "photoUrl", "role", "salesforceUserId"] as const) {
          const v = String(o[k] ?? "").trim();
          if (v) out[k] = v;
        }
        return out;
      })
      .filter((m): m is AccountTeamMember => m !== null);

    const [updated] = await db
      .update(salesAccountsTable)
      .set({ accountTeam: { members, syncedAt: undefined } })
      .where(and(eq(salesAccountsTable.tenantId, tenantId), eq(salesAccountsTable.id, id)))
      .returning({ accountTeam: salesAccountsTable.accountTeam });
    if (!updated) { res.status(404).json({ error: "Account not found" }); return; }
    res.json(updated.accountTeam);
  } catch (err) {
    console.error("PUT /sales/accounts/:id/team error:", err);
    res.status(500).json({ error: "Failed to save the account team" });
  }
});

/**
 * Pull account teams from Salesforce.
 *
 * Tenant-wide rather than per-account: one SOQL query covers every account we
 * hold, so syncing 400 accounts one at a time would be 400 round trips for the
 * same data. Returns `unavailable` (not an error) when the org has Account
 * Teams switched off, so the UI can say why instead of showing a failure.
 */
router.post("/accounts/team/sync-salesforce", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res); if (tenantId === null) return;
    const svc = new SfdcService();
    const conn = await svc.getActiveConnection(tenantId);
    if (!conn) {
      res.status(400).json({ error: "Salesforce isn't connected for this workspace." });
      return;
    }
    const result = await svc.syncAccountTeams(conn.id, tenantId);
    res.json(result);
  } catch (err) {
    console.error("POST /sales/accounts/team/sync-salesforce error:", err);
    res.status(502).json({ error: "Salesforce rejected the account-team query." });
  }
});

// ─── POST /sales/accounts/sync-sheet ─────────────────────────────────────────
// Salesforce ids and account owners come from the account Google Sheet.
// Body: { dryRun?: boolean (default true), sheetId?, tab? }. A dry run returns
// what would change; { dryRun: false } writes it. Never creates accounts.
router.post("/accounts/sync-sheet", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res); if (tenantId === null) return;
    const body = (req.body ?? {}) as { dryRun?: unknown; sheetId?: unknown; tab?: unknown };
    const sheetId = typeof body.sheetId === "string" && SHEET_ID_RE.test(body.sheetId) ? body.sheetId : undefined;
    const tab = typeof body.tab === "string" && body.tab.trim() ? body.tab.trim().slice(0, 100) : undefined;
    const result = await syncAccountsFromSheet(tenantId, { sheetId, tab, dryRun: body.dryRun !== false });
    res.status(result.ok ? 200 : 400).json(result);
  } catch (err) {
    console.error("POST /sales/accounts/sync-sheet error:", err);
    res.status(500).json({ error: "The account sheet sync failed." });
  }
});

router.get("/accounts/:id/microsites", async (req, res): Promise<void> => {
  try {
    const tenantId = getTenantId(req, res); if (tenantId === null) return;
    const accountId = Number(req.params.id);

    // Verify account belongs to this tenant
    const [account] = await db.select({ id: salesAccountsTable.id, salesforceId: salesAccountsTable.salesforceId })
      .from(salesAccountsTable)
      .where(and(eq(salesAccountsTable.tenantId, tenantId), eq(salesAccountsTable.id, accountId)));
    if (!account) {
      res.status(404).json({ error: "Account not found" });
      return;
    }

    // Path A: pages found through hotlinks on this account's contacts
    const contacts = await db.select({ id: salesContactsTable.id })
      .from(salesContactsTable)
      .where(eq(salesContactsTable.accountId, accountId));

    const allHotlinks: Array<typeof salesHotlinksTable.$inferSelect> = [];
    for (const contact of contacts) {
      const hl = await db.select().from(salesHotlinksTable)
        .where(eq(salesHotlinksTable.contactId, contact.id));
      allHotlinks.push(...hl);
    }

    const hotlinkPageIds = new Set(allHotlinks.map(h => h.pageId));

    // Path B: pages tagged with salesAccountId in pageVariables (scoped to tenant)
    const taggedPages = await db.select().from(lpPagesTable)
      .where(and(
        tenantPagesWhere(req, tenantId),
        sql`${lpPagesTable.pageVariables}->>'salesAccountId' = ${String(accountId)}`
      ));

    const taggedPageIds = new Set(taggedPages.map(p => p.id));

    // Path C: pages linked via the account_id / sfdc_account_id columns — the
    // canonical link written by the AI microsite generator and used by the
    // accounts-list overview. Without this, AI-generated microsites appear in
    // the accounts list ("N pages") but not on the account detail page
    // ("0 MICROSITES" / empty Microsites tab). Mirrors hotlinks.ts overview.
    const sfdcMatch = account.salesforceId
      ? and(isNotNull(lpPagesTable.sfdcAccountId), eq(lpPagesTable.sfdcAccountId, account.salesforceId))
      : undefined;
    const columnLinkedPages = await db.select().from(lpPagesTable)
      .where(and(
        tenantPagesWhere(req, tenantId),
        eq(lpPagesTable.isTemplate, false),
        sfdcMatch
          ? or(eq(lpPagesTable.accountId, accountId), sfdcMatch)
          : eq(lpPagesTable.accountId, accountId),
      ));
    const columnLinkedPageIds = new Set(columnLinkedPages.map(p => p.id));

    // Merge all distinct page IDs
    const allPageIds = new Set([...hotlinkPageIds, ...taggedPageIds, ...columnLinkedPageIds]);

    if (allPageIds.size === 0) {
      res.json([]);
      return;
    }

    // Fetch page details and aggregate hotlink counts
    const results = [];
    for (const pageId of allPageIds) {
      const page = taggedPages.find(p => p.id === pageId) ??
        columnLinkedPages.find(p => p.id === pageId) ??
        (await db.select().from(lpPagesTable).where(
          and(tenantPagesWhere(req, tenantId), eq(lpPagesTable.id, pageId))
        ))[0];
      if (!page) continue;

      const pageHotlinks = allHotlinks.filter(h => h.pageId === pageId);
      const firstHotlink = pageHotlinks[0];

      results.push({
        pageId: page.id,
        title: page.title,
        slug: page.slug,
        status: page.status,
        updatedAt: page.updatedAt,
        hotlinkCount: pageHotlinks.length,
        firstToken: firstHotlink?.token ?? null,
      });
    }

    // Sort by most recently updated page
    results.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

    res.json(results);
  } catch (err) {
    console.error("GET /sales/accounts/:id/microsites error:", err);
    res.status(500).json({ error: "Failed to load microsites" });
  }
});

// POST /accounts/:id/microsites — create hotlinks for contacts with email on
// this account. By default this covers every contact with an email, but callers
// can pass `contactIds` to restrict link creation to a hand-picked subset (the
// "New Microsite" modal sends the reps the user explicitly selected).
router.post("/accounts/:id/microsites", async (req, res): Promise<void> => {
  const { pageId, contactIds } = req.body;
  if (!pageId) {
    res.status(400).json({ error: "pageId is required" });
    return;
  }
  // Optional allow-list of contact ids to generate links for, treated as a
  // tri-state so an explicit empty selection never falls back to "everyone":
  //  - omitted/not an array -> null  -> all contacts (backward compatible)
  //  - []                    -> empty set -> no contacts get links
  //  - [ids...]              -> restrict to that hand-picked subset
  const contactIdAllowList = Array.isArray(contactIds)
    ? new Set(contactIds.map((v: unknown) => Number(v)).filter((n) => Number.isFinite(n)))
    : null;

  try {
    const tenantId = getTenantId(req, res); if (tenantId === null) return;
    const accountId = Number(req.params.id);

    // Verify account belongs to this tenant
    const [account] = await db.select({ id: salesAccountsTable.id })
      .from(salesAccountsTable)
      .where(and(eq(salesAccountsTable.tenantId, tenantId), eq(salesAccountsTable.id, accountId)));
    if (!account) {
      res.status(404).json({ error: "Account not found" });
      return;
    }

    // Verify the page belongs to this tenant too (and is visible to the caller)
    const pageIdNum = Number(pageId);
    const [page] = Number.isInteger(pageIdNum) && pageIdNum > 0
      ? await db.select({ id: lpPagesTable.id })
          .from(lpPagesTable)
          .where(and(tenantPagesWhere(req, tenantId), eq(lpPagesTable.id, pageIdNum)))
      : [];
    if (!page) {
      res.status(404).json({ error: "Page not found" });
      return;
    }

    // Get all contacts for this account that have an email
    const contacts = await db.select().from(salesContactsTable)
      .where(eq(salesContactsTable.accountId, accountId));

    const contactsWithEmail = contacts.filter(
      c =>
        c.email &&
        c.email.trim() !== "" &&
        (contactIdAllowList === null || contactIdAllowList.has(c.id)),
    );

    const hotlinks: Array<typeof salesHotlinksTable.$inferSelect> = [];
    let createdCount = 0;

    for (const contact of contactsWithEmail) {
      // Skip if hotlink already exists for this contact+page
      const existing = await db.select().from(salesHotlinksTable)
        .where(and(
          eq(salesHotlinksTable.contactId, contact.id),
          eq(salesHotlinksTable.pageId, Number(pageId)),
        ))
        .limit(1);

      if (existing.length > 0) {
        hotlinks.push(existing[0]);
        continue;
      }

      const token = await generateUniqueToken();
      const [hotlink] = await db.insert(salesHotlinksTable).values({
        tenantId,
        token,
        contactId: contact.id,
        sfdcContactId: contact.salesforceId ?? null,
        pageId: Number(pageId),
      }).returning();
      hotlinks.push(hotlink);
      createdCount++;
    }

    res.status(201).json({
      createdCount,
      totalCount: hotlinks.length,
      hotlinks,
    });
  } catch (err) {
    console.error("POST /sales/accounts/:id/microsites error:", err);
    res.status(500).json({ error: "Failed to create microsites" });
  }
});

export default router;
