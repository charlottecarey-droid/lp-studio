import { pgTable, text, serial, timestamp, jsonb, integer, uniqueIndex } from "drizzle-orm/pg-core";

/**
 * Report reader highlights and notes (migration 0176). One row per reader
 * email per report. `report_key` is the report's source path, so every page
 * that shows the same report (the gated reader and the web version) shares a
 * reader's notes. Written only by api-server/src/routes/lp/report-notes.ts,
 * which checks the email against a lead in the page's tenant.
 */
export const lpReportNotesTable = pgTable(
  "lp_report_notes",
  {
    id: serial("id").primaryKey(),
    tenantId: integer("tenant_id").notNull(),
    reportKey: text("report_key").notNull(),
    email: text("email").notNull(),
    pageId: integer("page_id"),
    notes: jsonb("notes").notNull().default([]),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("lp_report_notes_reader_idx").on(table.tenantId, table.reportKey, table.email)],
);

export type LpReportNotes = typeof lpReportNotesTable.$inferSelect;
