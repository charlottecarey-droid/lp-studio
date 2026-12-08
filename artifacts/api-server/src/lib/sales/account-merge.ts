/**
 * Account merge + duplicate detection — the pure half.
 *
 * Accounts arrive from several places (Salesforce sync, CSV import, form
 * leads, the gifting wizard) and each matches existing accounts differently,
 * so the same company regularly ends up as two rows. This module decides
 * which rows look like the same company and what the surviving row should
 * hold after a merge. No DB here: the route loads rows, calls these, and
 * writes the result.
 */
import { cleanAccountDisplayName } from "@workspace/lead-utils";
import type { AccountTeam, AccountTeamMember } from "@workspace/db";
import { normalizeCompanyKey, normalizeDomain } from "./account-search";
import { isClosedWon } from "./account-status";

/** The account fields these helpers read. A subset of the table row. */
export interface MergeAccount {
  id: number;
  name: string;
  displayName: string | null;
  salesforceId: string | null;
  domain: string | null;
  owner: string | null;
  industry: string | null;
  segment: string | null;
  parentAccountId: number | null;
  status: string;
  abmTier: string | null;
  abmStage: string | null;
  practiceSegment: string | null;
  numLocations: number | null;
  msaSigned: string | null;
  enterprisePilot: string | null;
  dsoSize: string | null;
  privateEquityFirm: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  country: string | null;
  notes: string | null;
  accountTeam: AccountTeam | null;
  metadata: unknown;
  createdAt: Date | string;
  contactCount?: number;
}

export type DuplicateReason = "salesforce" | "name" | "website";

export interface DuplicateGroup {
  /** Stable for a given set of accounts: the ids, ascending, joined. */
  key: string;
  /** Why these were grouped, strongest first. */
  reasons: DuplicateReason[];
  /** The account we'd keep. */
  suggestedPrimaryId: number;
  accountIds: number[];
}

/**
 * Mail providers and similar shared hosts. A form lead with a new email domain
 * creates an account named after that domain, so two "gmail.com" accounts are
 * two strangers, not one company.
 */
const SHARED_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "hotmail.com",
  "outlook.com", "live.com", "msn.com", "aol.com", "icloud.com", "me.com",
  "mac.com", "comcast.net", "att.net", "verizon.net", "sbcglobal.net",
  "protonmail.com", "proton.me", "mail.com", "gmx.com", "zoho.com",
  "cox.net", "charter.net", "bellsouth.net", "earthlink.net",
]);

/** The catch-all buckets the Marketo/HubSpot importers park people in. */
const CATCH_ALL_RE = /imported \(unlinked\)$/i;

/** Salesforce ids are 15 or 18 characters; the first 15 identify the record. */
function sfdcKey(id: string | null | undefined): string {
  const v = (id ?? "").trim();
  return v.length >= 15 ? v.slice(0, 15) : "";
}

function nameKeys(a: MergeAccount): string[] {
  const keys = new Set<string>();
  for (const raw of [a.name, a.displayName]) {
    const key = normalizeCompanyKey(cleanAccountDisplayName(raw));
    // One- and two-letter keys ("a", "dr") collide by accident.
    if (key.length >= 3) keys.add(key);
  }
  return [...keys];
}

function domainKey(a: MergeAccount): string {
  const d = normalizeDomain(a.domain);
  return d && d.includes(".") && !SHARED_DOMAINS.has(d) ? d : "";
}

/** Ids this account was told it is NOT a duplicate of. */
export function dismissedIds(metadata: unknown): number[] {
  const list = (metadata as { notDuplicateOf?: unknown } | null)?.notDuplicateOf;
  return Array.isArray(list) ? list.filter((n): n is number => typeof n === "number") : [];
}

/**
 * Which account to keep: one that's linked to Salesforce, then the one with
 * the most contacts, then the oldest. The caller can always override.
 */
export function pickPrimary(accounts: MergeAccount[]): MergeAccount {
  return [...accounts].sort((a, b) => {
    const sf = Number(Boolean(b.salesforceId)) - Number(Boolean(a.salesforceId));
    if (sf !== 0) return sf;
    const contacts = (b.contactCount ?? 0) - (a.contactCount ?? 0);
    if (contacts !== 0) return contacts;
    const age = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    return age !== 0 ? age : a.id - b.id;
  })[0];
}

const REASON_ORDER: DuplicateReason[] = ["salesforce", "name", "website"];

/**
 * Group accounts that look like the same company.
 *
 * Two accounts are linked when they share a Salesforce id, a cleaned company
 * name, or a website. Links are skipped when the pair was dismissed, when one
 * is the other's parent, or when both carry DIFFERENT Salesforce ids and only
 * the website matches (a group and its practices share one website and are
 * separate Salesforce accounts on purpose).
 */
export function findDuplicateGroups(accounts: MergeAccount[]): DuplicateGroup[] {
  const usable = accounts.filter((a) => !CATCH_ALL_RE.test(a.name));
  const byId = new Map(usable.map((a) => [a.id, a]));
  const dismissed = new Map(usable.map((a) => [a.id, new Set(dismissedIds(a.metadata))]));

  const parent = new Map<number, number>(usable.map((a) => [a.id, a.id]));
  const find = (x: number): number => {
    let r = x;
    while (parent.get(r)! !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  const pairReasons = new Map<string, Set<DuplicateReason>>();

  const blocked = (a: MergeAccount, b: MergeAccount, reason: DuplicateReason): boolean => {
    if (dismissed.get(a.id)!.has(b.id) || dismissed.get(b.id)!.has(a.id)) return true;
    if (a.parentAccountId === b.id || b.parentAccountId === a.id) return true;
    const sa = sfdcKey(a.salesforceId);
    const sb = sfdcKey(b.salesforceId);
    return reason === "website" && Boolean(sa) && Boolean(sb) && sa !== sb;
  };

  const link = (keyOf: (a: MergeAccount) => string[], reason: DuplicateReason) => {
    const buckets = new Map<string, MergeAccount[]>();
    for (const a of usable) {
      for (const k of keyOf(a)) {
        if (!k) continue;
        const list = buckets.get(k);
        if (list) list.push(a); else buckets.set(k, [a]);
      }
    }
    for (const list of buckets.values()) {
      if (list.length < 2) continue;
      // Every account links to the bucket's first unblocked partner; that is
      // enough for union-find and keeps a 500-row bucket linear.
      for (let i = 1; i < list.length; i++) {
        const partner = list.slice(0, i).find((p) => !blocked(p, list[i], reason));
        if (!partner) continue;
        const [ra, rb] = [find(partner.id), find(list[i].id)];
        if (ra !== rb) parent.set(rb, ra);
        const pair = `${partner.id}:${list[i].id}`;
        pairReasons.set(pair, (pairReasons.get(pair) ?? new Set<DuplicateReason>()).add(reason));
      }
    }
  };

  link((a) => [sfdcKey(a.salesforceId)], "salesforce");
  link(nameKeys, "name");
  link((a) => [domainKey(a)], "website");

  const members = new Map<number, number[]>();
  for (const a of usable) {
    const root = find(a.id);
    const list = members.get(root);
    if (list) list.push(a.id); else members.set(root, [a.id]);
  }

  const groups: DuplicateGroup[] = [];
  for (const ids of members.values()) {
    if (ids.length < 2) continue;
    const idSet = new Set(ids);
    const reasons = new Set<DuplicateReason>();
    for (const [k, set] of pairReasons) {
      const [x, y] = k.split(":").map(Number);
      if (idSet.has(x) && idSet.has(y)) for (const r of set) reasons.add(r);
    }
    const sorted = [...ids].sort((a, b) => a - b);
    groups.push({
      key: sorted.join("-"),
      reasons: REASON_ORDER.filter((r) => reasons.has(r)),
      suggestedPrimaryId: pickPrimary(sorted.map((id) => byId.get(id)!)).id,
      accountIds: sorted,
    });
  }

  // Strongest evidence first, then bigger groups.
  const rank = (g: DuplicateGroup) => REASON_ORDER.indexOf(g.reasons[0] ?? "website");
  return groups.sort((a, b) => rank(a) - rank(b) || b.accountIds.length - a.accountIds.length || a.accountIds[0] - b.accountIds[0]);
}

// ── Merging ─────────────────────────────────────────────────────────────────

/** Fields where the kept account wins and a blank is filled from the others. */
const FILL_FIELDS = [
  "displayName", "salesforceId", "domain", "owner", "industry", "segment",
  "parentAccountId", "abmTier", "abmStage", "practiceSegment", "numLocations",
  "msaSigned", "enterprisePilot", "dsoSize", "privateEquityFirm", "address",
  "city", "state", "zip", "country",
] as const satisfies readonly (keyof MergeAccount)[];

const isBlank = (v: unknown) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");

function memberKey(m: AccountTeamMember): string {
  return (m.email?.trim().toLowerCase() || m.name.trim().toLowerCase());
}

/**
 * What the kept account should hold after absorbing the others.
 *
 * The kept account's own values always win; blanks are filled from the others
 * in the order given. Notes are joined, account teams combined, and any
 * Salesforce id that loses out is remembered in `metadata.mergedSalesforceIds`
 * so the link isn't silently dropped.
 */
export function mergedAccountFields(primary: MergeAccount, others: MergeAccount[]): Partial<MergeAccount> {
  const out: Record<string, unknown> = {};
  const mergedIds = new Set([primary.id, ...others.map((o) => o.id)]);

  for (const field of FILL_FIELDS) {
    if (!isBlank(primary[field])) continue;
    const donor = others.find((o) => !isBlank(o[field]));
    if (!donor) continue;
    // Never point the account at itself or at a row that's about to go.
    if (field === "parentAccountId" && mergedIds.has(donor.parentAccountId!)) continue;
    out[field] = donor[field];
  }

  // A Closed - Won account is a customer.
  if (isClosedWon(out.abmStage ?? primary.abmStage) && primary.status !== "customer") out.status = "customer";

  const notes = [primary, ...others].map((a) => a.notes?.trim()).filter((n): n is string => Boolean(n));
  const uniqueNotes = notes.filter((n, i) => notes.indexOf(n) === i);
  if (uniqueNotes.join("\n\n") !== (primary.notes?.trim() ?? "")) out.notes = uniqueNotes.join("\n\n");

  const seen = new Set<string>();
  const members: AccountTeamMember[] = [];
  for (const a of [primary, ...others]) {
    for (const m of a.accountTeam?.members ?? []) {
      const k = memberKey(m);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      members.push(m);
    }
  }
  if (members.length !== (primary.accountTeam?.members ?? []).length) {
    out.accountTeam = { ...(primary.accountTeam ?? {}), members };
  }

  const keptSf = sfdcKey((out.salesforceId as string | undefined) ?? primary.salesforceId);
  const lostSf = others
    .map((o) => o.salesforceId?.trim())
    .filter((id): id is string => Boolean(id) && sfdcKey(id) !== keptSf);
  const primaryMeta = (primary.metadata && typeof primary.metadata === "object" ? primary.metadata : {}) as Record<string, unknown>;
  let metadata: Record<string, unknown> = {};
  // Oldest donor first so the kept account's own keys are applied last and win.
  for (const o of [...others].reverse()) {
    if (o.metadata && typeof o.metadata === "object") metadata = { ...metadata, ...(o.metadata as Record<string, unknown>) };
  }
  metadata = { ...metadata, ...primaryMeta };
  const previouslyLost = Array.isArray(primaryMeta.mergedSalesforceIds) ? (primaryMeta.mergedSalesforceIds as string[]) : [];
  const allLost = [...new Set([...previouslyLost, ...lostSf])];
  if (allLost.length > 0) metadata.mergedSalesforceIds = allLost;
  // A dismissal that points at a merged-away row means nothing any more.
  const stillDismissed = [...new Set([primary, ...others].flatMap((a) => dismissedIds(a.metadata)))].filter((id) => !mergedIds.has(id));
  if (stillDismissed.length > 0) metadata.notDuplicateOf = stillDismissed; else delete metadata.notDuplicateOf;
  if (JSON.stringify(metadata) !== JSON.stringify(primaryMeta)) out.metadata = metadata;

  return out as Partial<MergeAccount>;
}

/** Two different Salesforce ids among the accounts being merged. */
export function hasSalesforceConflict(accounts: MergeAccount[]): boolean {
  return new Set(accounts.map((a) => sfdcKey(a.salesforceId)).filter(Boolean)).size > 1;
}
