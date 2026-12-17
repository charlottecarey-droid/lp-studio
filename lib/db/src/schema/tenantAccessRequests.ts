import { pgTable, text, serial, integer, timestamp, unique, index } from "drizzle-orm/pg-core";
import { tenantsTable } from "./tenants";
import { appUsersTable } from "./appUsers";

/**
 * Tenant Access Requests — one row per (workspace, person) who signed in on a
 * workspace's own sign-in host without being a member of it.
 *
 * A workspace host is invite-only: a successful sign-in by a non-member leaves
 * them on the "Access Pending" screen. That sign-in is recorded here so the
 * workspace's admins can see who tried to get in and approve them (which adds
 * a `tenant_members` row) or decline them.
 *
 * `status` is "pending" | "approved" | "denied". Repeat sign-ins bump
 * `last_attempt_at` / `attempt_count` on the same row. A declined request stays
 * declined on later sign-ins; an approved one returns to pending only if the
 * person was since removed from the workspace and signs in again.
 */
export const tenantAccessRequestsTable = pgTable(
  "tenant_access_requests",
  {
    id: serial("id").primaryKey(),
    tenantId: integer("tenant_id").notNull().references(() => tenantsTable.id, { onDelete: "cascade" }),
    userId: integer("user_id").notNull().references(() => appUsersTable.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    name: text("name").notNull().default(""),
    status: text("status").notNull().default("pending"),
    attemptCount: integer("attempt_count").notNull().default(1),
    firstAttemptAt: timestamp("first_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    reviewedByUserId: integer("reviewed_by_user_id"),
    reviewedByEmail: text("reviewed_by_email"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  },
  (t) => [
    unique("tenant_access_requests_tenant_user_unique").on(t.tenantId, t.userId),
    index("tenant_access_requests_tenant_status_idx").on(t.tenantId, t.status),
  ],
);

export type TenantAccessRequest = typeof tenantAccessRequestsTable.$inferSelect;
