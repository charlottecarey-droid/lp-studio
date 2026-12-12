import { pgTable, text, serial, timestamp, integer, jsonb, uniqueIndex } from "drizzle-orm/pg-core";
import { tenantsTable } from "./tenants";

/**
 * Draft Email research cache. One row per (tenant, scope, ref):
 *   scope "contact" → person/company research + its dated-fact digest
 *   scope "account" → the company website read
 * Freshness is decided in code from fetchedAt; rows are overwritten in place.
 * No FK on refId (two scopes share the column); the tenant cascade cleans up.
 */
export const salesResearchCacheTable = pgTable("sales_research_cache", {
  id: serial("id").primaryKey(),
  tenantId: integer("tenant_id").notNull().references(() => tenantsTable.id, { onDelete: "cascade" }),
  scope: text("scope").notNull(),
  refId: integer("ref_id").notNull(),
  payload: jsonb("payload").notNull().default({}),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  refUnique: uniqueIndex("uq_sales_research_cache_ref").on(t.tenantId, t.scope, t.refId),
}));
