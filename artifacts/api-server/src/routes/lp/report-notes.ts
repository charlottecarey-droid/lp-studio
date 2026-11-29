import { Router } from "express";
import { and, eq, sql } from "drizzle-orm";
import { db, lpLeadsTable, lpPagesTable, lpReportNotesTable } from "@workspace/db";
import { rateLimit, envLimit } from "../../lib/rateLimit";
import { mergeReportNotes, sanitizeReportNotes } from "../../lib/reportNotes";
import { logger } from "../../lib/logger";

/**
 * Report reader highlights and notes, saved per reader email.
 *
 *   GET /lp/report-notes?pageId&key&email&leadId  → { notes }
 *   PUT /lp/report-notes  { pageId, key, email, leadId, notes } → { ok, notes }
 *
 * Public (readers aren't users), so access is tied to the email gate: the
 * reader's browser holds the lead id it got when it unlocked, and a row is only
 * read or written when that lead exists in the page's tenant with that email.
 * Anything else is a 404 and the reader keeps their notes on the device.
 */
const router = Router();

const notesLimiter = rateLimit({
  name: "lp-report-notes",
  windowMs: 60 * 1000,
  max: envLimit("RATE_LIMIT_REPORT_NOTES_PER_MIN", 120),
});

interface Reader {
  tenantId: number;
  pageId: number;
  key: string;
  email: string;
}

async function resolveReader(raw: Record<string, unknown>): Promise<Reader | null> {
  const pageId = Number(raw.pageId);
  const leadId = Number(raw.leadId);
  const key = typeof raw.key === "string" ? raw.key.trim().slice(0, 300) : "";
  const email = typeof raw.email === "string" ? raw.email.trim().toLowerCase().slice(0, 254) : "";
  if (!Number.isInteger(pageId) || pageId <= 0 || !Number.isInteger(leadId) || leadId <= 0) return null;
  if (!key || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return null;
  const [page] = await db
    .select({ id: lpPagesTable.id, tenantId: lpPagesTable.tenantId })
    .from(lpPagesTable)
    .where(eq(lpPagesTable.id, pageId))
    .limit(1);
  if (!page) return null;
  const [lead] = await db
    .select({ id: lpLeadsTable.id })
    .from(lpLeadsTable)
    .where(and(eq(lpLeadsTable.id, leadId), eq(lpLeadsTable.tenantId, page.tenantId), sql`lower(${lpLeadsTable.fields}->>'email') = ${email}`))
    .limit(1);
  if (!lead) return null;
  return { tenantId: page.tenantId, pageId: page.id, key, email };
}

router.get("/lp/report-notes", notesLimiter, async (req, res): Promise<void> => {
  try {
    const reader = await resolveReader(req.query as Record<string, unknown>);
    if (!reader) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const [row] = await db
      .select({ notes: lpReportNotesTable.notes })
      .from(lpReportNotesTable)
      .where(and(eq(lpReportNotesTable.tenantId, reader.tenantId), eq(lpReportNotesTable.reportKey, reader.key), eq(lpReportNotesTable.email, reader.email)))
      .limit(1);
    res.setHeader("Cache-Control", "no-store");
    res.json({ notes: sanitizeReportNotes(row?.notes ?? []) });
  } catch (err) {
    logger.error({ err }, "report-notes read failed");
    res.status(500).json({ error: "Couldn't load notes" });
  }
});

router.put("/lp/report-notes", notesLimiter, async (req, res): Promise<void> => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const reader = await resolveReader(body);
    if (!reader) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    // Merge with what's saved, so a second device never wipes the first.
    const [saved] = await db
      .select({ notes: lpReportNotesTable.notes })
      .from(lpReportNotesTable)
      .where(and(eq(lpReportNotesTable.tenantId, reader.tenantId), eq(lpReportNotesTable.reportKey, reader.key), eq(lpReportNotesTable.email, reader.email)))
      .limit(1);
    const notes = mergeReportNotes(sanitizeReportNotes(saved?.notes ?? []), sanitizeReportNotes(body.notes));
    await db
      .insert(lpReportNotesTable)
      .values({ tenantId: reader.tenantId, reportKey: reader.key, email: reader.email, pageId: reader.pageId, notes })
      .onConflictDoUpdate({
        target: [lpReportNotesTable.tenantId, lpReportNotesTable.reportKey, lpReportNotesTable.email],
        set: { notes, pageId: reader.pageId, updatedAt: new Date() },
      });
    res.json({ ok: true, notes });
  } catch (err) {
    logger.error({ err }, "report-notes write failed");
    res.status(500).json({ error: "Couldn't save notes" });
  }
});

export default router;
