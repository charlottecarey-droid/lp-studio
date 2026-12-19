// Prune a database copy down to a keep-list of tenants — the mechanical half
// of the "Neon branch-and-prune" instance split (July 2026 plan: the public
// product gets its own deployment + database; Dandy keeps this one; either
// side of a split starts as a full Neon branch/copy of prod and is then
// pruned to just its tenants with this script).
//
// Usage (ALWAYS dry-run first — prints the full impact report and mutates
// nothing without --apply):
//
//   DATABASE_URL=<copy> pnpm --filter @workspace/api-server exec tsx scripts/prune-tenants.ts --keep 1,5
//   DATABASE_URL=<copy> pnpm --filter @workspace/api-server exec tsx scripts/prune-tenants.ts --keep 1,5 --reassign-global-to 1 --apply
//
// What it does, in order (single transaction when --apply):
//   1. Confirms every keep-list tenant exists and prints its slug/name.
//   2. GLOBAL TEMPLATE GUARD: lp_pages rows with is_global=true are the
//      cross-tenant template library, but each row is OWNED by some tenant —
//      deleting that tenant cascades the library away. The script always
//      reports globals owned by pruned tenants and REFUSES to apply while any
//      exist unless --reassign-global-to <keepTenantId> is given (which
//      re-homes them first).
//   3. Sweeps every public-schema table that has a tenant_id column:
//      DELETE WHERE tenant_id IS NOT NULL AND tenant_id NOT IN (keep…).
//      (NULL tenant_id rows — e.g. the shared starter media library — are
//      always kept.)
//   4. Deletes the pruned tenants rows themselves (FK cascades take any
//      children that don't carry their own tenant_id).
//   5. Verifies: re-counts every swept table and aborts (rollback) if any
//      out-of-keep-list rows survive.
//
//   6. RESIDUE SWEEP: a few tables have no tenant_id column but still name
//      tenants or their users, so step 3 can't see them. They are cleaned by
//      the explicit rules in RESIDUE below (audit log entries about pruned
//      tenants or by their users, login sessions, the brand-import cache,
//      the trial-phone release log). Found Dec 2026 on a practice split: a
//      "Dandy-only" copy still carried another customer's custom-domain
//      audit entries, sessions and cached site scan.
//
// Every other table without a tenant_id column is left alone (plan config,
// email shell templates, recipe overrides, block catalog, etc. are
// platform-level and belong on both instances).
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

interface Args {
  keep: number[];
  apply: boolean;
  reassignGlobalTo: number | null;
}

function parseArgs(argv: string[]): Args {
  let keep: number[] = [];
  let apply = false;
  let reassignGlobalTo: number | null = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--keep" && argv[i + 1]) {
      keep = argv[++i]
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
    } else if (argv[i] === "--apply") {
      apply = true;
    } else if (argv[i] === "--reassign-global-to" && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isInteger(n) && n > 0) reassignGlobalTo = n;
    }
  }
  return { keep, apply, reassignGlobalTo };
}

type Sql = ReturnType<typeof sql>;

/** `text` is a tenant id that is NOT on the keep-list. Non-numeric / NULL
 *  values are never matched (CASE guards the cast; NULL NOT IN → not true). */
function outsideKeep(text: Sql, keepList: Sql): Sql {
  return sql`(CASE WHEN ${text} ~ '^[0-9]{1,15}$' THEN (${text})::bigint END) NOT IN (${keepList})`;
}

/**
 * Tables with no tenant_id column that still carry tenant-identifying rows.
 * `where` gets the keep-list and a subquery/table yielding the ids of the
 * app_users this prune removes (their rows are gone by the time the residue
 * sweep runs, so the ids are captured first).
 */
const RESIDUE: { table: string; why: string; where: (keepList: Sql, prunedUsers: Sql) => Sql }[] = [
  {
    table: "audit_log",
    why: "entries about pruned tenants, or made by their users",
    where: (keepList, prunedUsers) => sql`
      ${outsideKeep(sql`metadata->>'tenantId'`, keepList)}
      OR ${outsideKeep(sql`metadata->>'fromTenantId'`, keepList)}
      OR ${outsideKeep(sql`metadata->>'toTenantId'`, keepList)}
      OR (target_type = 'tenant' AND ${outsideKeep(sql`target_key`, keepList)})
      OR actor_user_id IN (${prunedUsers})`,
  },
  {
    table: "app_sessions",
    why: "login sessions for pruned tenants or users, and expired ones",
    where: (keepList, prunedUsers) => sql`
      expire < now()
      OR ${outsideKeep(sql`sess::jsonb->>'tenantId'`, keepList)}
      OR (CASE WHEN sess::jsonb->>'userId' ~ '^[0-9]{1,15}$' THEN (sess::jsonb->>'userId')::bigint END) IN (${prunedUsers})`,
  },
  {
    table: "lp_brand_import_cache",
    why: "cached website scans (any tenant's; rebuilt on demand)",
    where: () => sql`true`,
  },
  {
    table: "trial_phone_release_log",
    why: "names of pruned tenants",
    where: (keepList) => sql`prior_tenant_id IS NOT NULL AND prior_tenant_id NOT IN (${keepList})`,
  },
];

async function main(): Promise<void> {
  const { keep, apply, reassignGlobalTo } = parseArgs(process.argv.slice(2));
  if (keep.length === 0) {
    console.error("Usage: tsx scripts/prune-tenants.ts --keep <id,id,…> [--reassign-global-to <id>] [--apply]");
    process.exit(1);
  }
  if (reassignGlobalTo !== null && !keep.includes(reassignGlobalTo)) {
    console.error(`--reassign-global-to ${reassignGlobalTo} must be one of the kept tenants (${keep.join(",")})`);
    process.exit(1);
  }
  const keepList = sql.join(keep.map((id) => sql`${id}`), sql`, `);

  // ── 1. Keep-list sanity ───────────────────────────────────────────────────
  const tenants = await db.execute<{ id: number; slug: string | null; name: string | null }>(
    sql`SELECT id, slug, name FROM tenants ORDER BY id`,
  );
  const tenantRows = tenants.rows ?? [];
  const byId = new Map(tenantRows.map((t) => [Number(t.id), t]));
  for (const id of keep) {
    if (!byId.has(id)) {
      console.error(`Keep-list tenant ${id} does not exist in this database — aborting.`);
      process.exit(1);
    }
  }
  const pruned = tenantRows.filter((t) => !keep.includes(Number(t.id)));
  console.log(`Database has ${tenantRows.length} tenants.`);
  console.log(`KEEPING:  ${keep.map((id) => `${id} (${byId.get(id)?.slug ?? byId.get(id)?.name ?? "?"})`).join(", ")}`);
  console.log(`PRUNING:  ${pruned.length === 0 ? "(none)" : pruned.map((t) => `${t.id} (${t.slug ?? t.name ?? "?"})`).join(", ")}`);
  if (pruned.length === 0) {
    // Keep going: an already-pruned copy can still hold residue (step 6).
    console.log("No tenants to prune — checking residue tables only.");
  }

  // ── 2. Global template guard ─────────────────────────────────────────────
  const globals = await db.execute<{ count: string }>(
    sql`SELECT count(*) AS count FROM lp_pages WHERE is_global = true AND tenant_id IS NOT NULL AND tenant_id NOT IN (${keepList})`,
  );
  const globalCount = Number(globals.rows?.[0]?.count ?? 0);
  if (globalCount > 0) {
    console.log(`\n⚠ ${globalCount} GLOBAL template page(s) are owned by pruned tenants.`);
    if (reassignGlobalTo === null) {
      console.log("  Deleting their owners would cascade the shared template library away.");
      console.log("  Re-run with --reassign-global-to <keptTenantId> to re-home them first.");
      if (apply) {
        console.error("\nRefusing to --apply while unhandled global templates exist.");
        process.exit(1);
      }
    } else {
      console.log(`  Will reassign them to tenant ${reassignGlobalTo} before pruning.`);
    }
  }

  // ── 3. Discover tenant-scoped tables + impact report ─────────────────────
  const tablesRes = await db.execute<{ table_name: string }>(
    sql`SELECT table_name FROM information_schema.columns
        WHERE table_schema = 'public' AND column_name = 'tenant_id'
        ORDER BY table_name`,
  );
  const tables = (tablesRes.rows ?? []).map((r) => r.table_name).filter((t) => t !== "tenants");

  console.log(`\nImpact report (${tables.length} tenant-scoped tables):`);
  let totalToDelete = 0;
  for (const table of tables) {
    const res = await db.execute<{ count: string }>(
      sql`SELECT count(*) AS count FROM ${sql.identifier(table)} WHERE tenant_id IS NOT NULL AND tenant_id NOT IN (${keepList})`,
    );
    const count = Number(res.rows?.[0]?.count ?? 0);
    totalToDelete += count;
    if (count > 0) console.log(`  ${table.padEnd(40)} ${count}`);
  }
  console.log(`  ${"tenants".padEnd(40)} ${pruned.length}`);
  console.log(`Total rows to delete (before FK cascades): ${totalToDelete + pruned.length}`);

  // Residue tables (no tenant_id column). Skip any that don't exist in this
  // database so the script keeps working on older schemas.
  const residue: typeof RESIDUE = [];
  for (const r of RESIDUE) {
    const exists = await db.execute<{ ok: boolean }>(sql`SELECT to_regclass(${"public." + r.table}) IS NOT NULL AS ok`);
    if (exists.rows?.[0]?.ok) residue.push(r);
  }
  const prunedUsersLive = sql`SELECT id FROM app_users WHERE tenant_id IS NOT NULL AND tenant_id NOT IN (${keepList})`;
  console.log(`\nResidue report (${residue.length} tables without a tenant_id column):`);
  for (const r of residue) {
    const res = await db.execute<{ count: string }>(
      sql`SELECT count(*) AS count FROM ${sql.identifier(r.table)} WHERE ${r.where(keepList, prunedUsersLive)}`,
    );
    console.log(`  ${r.table.padEnd(40)} ${String(res.rows?.[0]?.count ?? 0).padEnd(8)} ${r.why}`);
  }

  if (!apply) {
    console.log("\nDry run — nothing deleted. Re-run with --apply to execute.");
    return;
  }

  // ── 4. Apply, in one transaction ─────────────────────────────────────────
  console.log("\nApplying…");
  await db.transaction(async (tx) => {
    // Capture the users this prune removes BEFORE they are deleted — the
    // residue sweep needs their ids.
    await tx.execute(
      sql`CREATE TEMP TABLE _pruned_users ON COMMIT DROP AS
          SELECT id FROM app_users WHERE tenant_id IS NOT NULL AND tenant_id NOT IN (${keepList})`,
    );
    const prunedUsers = sql`SELECT id FROM _pruned_users`;
    if (globalCount > 0 && reassignGlobalTo !== null) {
      await tx.execute(
        sql`UPDATE lp_pages SET tenant_id = ${reassignGlobalTo}
            WHERE is_global = true AND tenant_id IS NOT NULL AND tenant_id NOT IN (${keepList})`,
      );
      console.log(`  reassigned ${globalCount} global template(s) to tenant ${reassignGlobalTo}`);
    }
    for (const table of tables) {
      await tx.execute(
        sql`DELETE FROM ${sql.identifier(table)} WHERE tenant_id IS NOT NULL AND tenant_id NOT IN (${keepList})`,
      );
    }
    await tx.execute(sql`DELETE FROM tenants WHERE id NOT IN (${keepList})`);
    for (const r of residue) {
      await tx.execute(sql`DELETE FROM ${sql.identifier(r.table)} WHERE ${r.where(keepList, prunedUsers)}`);
    }

    // ── 5. Verify inside the transaction — any survivor rolls back ────────
    for (const table of tables) {
      const res = await tx.execute<{ count: string }>(
        sql`SELECT count(*) AS count FROM ${sql.identifier(table)} WHERE tenant_id IS NOT NULL AND tenant_id NOT IN (${keepList})`,
      );
      const left = Number(res.rows?.[0]?.count ?? 0);
      if (left > 0) {
        throw new Error(`Verification failed: ${table} still has ${left} out-of-keep-list rows — rolled back.`);
      }
    }
    for (const r of residue) {
      const res = await tx.execute<{ count: string }>(
        sql`SELECT count(*) AS count FROM ${sql.identifier(r.table)} WHERE ${r.where(keepList, prunedUsers)}`,
      );
      const left = Number(res.rows?.[0]?.count ?? 0);
      if (left > 0) {
        throw new Error(`Verification failed: ${r.table} still has ${left} residue rows — rolled back.`);
      }
    }
  });
  console.log("Done. Database now contains only the kept tenants (plus platform-level rows).");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
