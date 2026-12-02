import { Router, type Request, type Response } from "express";
import { visiblePagesSqlFor } from "../../lib/pagePrivacy";
import { eq, and, gt, sql, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import { getTenantId } from "../../middleware/requireAuth";
import {
  lpPageCommentsTable,
  lpPageReviewsTable,
  lpPagePresenceTable,
  lpPagesTable,
} from "@workspace/db";
import { z } from "zod";
import crypto from "crypto";
import { restoreRows } from "../../lib/restoreRows";
import { isForeignKeyViolation } from "../../lib/dbErrors";
import { renderTenantEmail } from "../../lib/tenantEmailRender";
import { buildCommentCtaBlock, buildReviewCommentBlock } from "../../lib/tenantEmailAssets";
import { resolveBroadcastRecipients } from "../../lib/broadcastRecipients";
import { resolveTenantSenderSafe } from "../../lib/tenantSender";

const router = Router();

/**
 * Guard a page-scoped mutation: confirms the page exists and belongs to the
 * caller's tenant. Returns false (and sends the response) when access is denied
 * so handlers can `if (!(await pageBelongsToTenant(...))) return;`.
 */
async function pageBelongsToTenant(req: Request, res: Response, pageId: number): Promise<boolean> {
  const tenantId = getTenantId(req, res);
  if (tenantId === null) return false; // getTenantId already sent 401/403
  const [page] = await db
    .select({ tenantId: lpPagesTable.tenantId })
    .from(lpPagesTable)
    .where(eq(lpPagesTable.id, pageId));
  if (!page || page.tenantId !== tenantId) {
    res.status(404).json({ error: "Page not found" });
    return false;
  }
  return true;
}

// ─── Email Helpers ─────────────────────────────────────────────────────────────

function escapeHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Origin of a page URL (drives the tenant shell's unsubscribe/footer link). */
function originOf(url?: string): string {
  if (!url) return "";
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

async function sendCollaborationEmail(
  tenantId: number,
  to: string[],
  subject: string,
  html: string,
): Promise<void> {
  const apiKey = process.env["RESEND_API_KEY"];
  if (!apiKey || to.length === 0) return;
  try {
    // Comment/review emails render in the tenant's branded shell, so they send
    // from the tenant's resolved sender too — never the platform envelope
    // (whose env override pointed at Dandy's domain in prod).
    const sender = await resolveTenantSenderSafe(tenantId, "notifications");
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: sender.from,
        ...(sender.replyTo ? { reply_to: sender.replyTo } : {}),
        to,
        subject,
        html,
      }),
    });
  } catch (err) {
    console.error("Failed to send collaboration email", err);
  }
}

async function notifyNewComment(pageId: number, authorName: string, message: string, pageUrl?: string) {
  try {
    const [page] = await db
      .select({
        id: lpPagesTable.id,
        title: lpPagesTable.title,
        tenantId: lpPagesTable.tenantId,
        createdBy: lpPagesTable.createdBy,
      })
      .from(lpPagesTable)
      .where(eq(lpPagesTable.id, pageId));
    if (!page?.tenantId) return;
    // Task #614 — recipients are now per-tenant configurable. Unconfigured =
    // legacy default (all workspace members).
    // Task #623 — pass the page author so the `page_author` group resolves. For a
    // comment, the page's creator is the relevant author (createdBy = email).
    const recipients = await resolveBroadcastRecipients(page.tenantId, "comment", {
      pageAuthor: { email: page.createdBy },
    });
    const to = recipients.map(r => r.email).filter(Boolean);
    if (to.length === 0) return;

    let subject = `💬 New comment on "${page.title}"`;
    let html: string | null = null;

    // Tenant-scope render (Task #588) with legacy fallback on any failure.
    try {
      const rendered = await renderTenantEmail({
        tenantId: page.tenantId,
        key: "comment",
        vars: {
          pageTitle: page.title,
          authorName,
          message,
          workspaceUrl: originOf(pageUrl),
        },
        rawSlots: { ctaBlock: buildCommentCtaBlock(pageUrl) },
      });
      if (rendered) {
        subject = rendered.subject;
        html = rendered.html;
      }
    } catch (err) {
      console.error("notifyNewComment tenant render failed — using legacy fallback", err);
    }

    if (html == null) {
      html = `<!DOCTYPE html><html><head><meta charset="utf-8"/></head>
<body style="font-family:system-ui,sans-serif;background:#f8fafc;margin:0;padding:24px">
<div style="max-width:520px;margin:0 auto;background:#fff;border-radius:10px;overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,0.1)">
  <div style="background:#003A30;padding:20px 28px">
    <h1 style="margin:0;color:#C7E738;font-size:17px;font-weight:700">New Comment</h1>
    <p style="margin:4px 0 0;color:rgba(255,255,255,0.65);font-size:13px">${escapeHtml(page.title)}</p>
  </div>
  <div style="padding:24px 28px">
    <p style="margin:0 0 6px;font-size:13px;font-weight:600;color:#003A30">${escapeHtml(authorName)}</p>
    <p style="margin:0;font-size:15px;color:#1e293b;line-height:1.6">${escapeHtml(message)}</p>
    ${pageUrl ? `<div style="margin-top:20px"><a href="${escapeHtml(pageUrl)}" style="background:#003A30;color:#C7E738;padding:10px 20px;border-radius:8px;text-decoration:none;font-size:13px;font-weight:600">View Page →</a></div>` : ""}
  </div>
</div>
</body></html>`;
    }
    await sendCollaborationEmail(page.tenantId, to, subject, html);
  } catch (err) {
    console.error("notifyNewComment failed", err);
  }
}

async function notifyReviewDecision(pageId: number, reviewerName: string, status: string, decisionComment?: string | null) {
  try {
    const [page] = await db
      .select({
        id: lpPagesTable.id,
        title: lpPagesTable.title,
        tenantId: lpPagesTable.tenantId,
        createdBy: lpPagesTable.createdBy,
        submittedByUserId: lpPagesTable.submittedByUserId,
      })
      .from(lpPagesTable)
      .where(eq(lpPagesTable.id, pageId));
    if (!page?.tenantId) return;
    // Task #614 — recipients are now per-tenant configurable. Unconfigured =
    // legacy default (all workspace members).
    // Task #623 — pass the page author so the `page_author` group resolves. For a
    // review decision the submitter is the author (submittedByUserId), falling
    // back to the page creator's email when no submitter is recorded.
    const recipients = await resolveBroadcastRecipients(page.tenantId, "review_decision", {
      pageAuthor: { userId: page.submittedByUserId, email: page.createdBy },
    });
    const to = recipients.map(r => r.email).filter(Boolean);
    if (to.length === 0) return;
    const isApproved = status === "approved";
    const statusLabel = isApproved ? "✅ Approved" : "🔄 Changes Requested";
    const statusColor = isApproved ? "#16a34a" : "#d97706";

    let subject = `${statusLabel}: "${page.title}"`;
    let html: string | null = null;

    // Tenant-scope render (Task #588) with legacy fallback on any failure.
    try {
      const rendered = await renderTenantEmail({
        tenantId: page.tenantId,
        key: "review_decision",
        vars: {
          pageTitle: page.title,
          reviewerName,
          statusLabel,
          statusColor,
        },
        rawSlots: { commentBlock: buildReviewCommentBlock(decisionComment, statusColor) },
      });
      if (rendered) {
        subject = rendered.subject;
        html = rendered.html;
      }
    } catch (err) {
      console.error("notifyReviewDecision tenant render failed — using legacy fallback", err);
    }

    if (html == null) {
      html = `<!DOCTYPE html><html><head><meta charset="utf-8"/></head>
<body style="font-family:system-ui,sans-serif;background:#f8fafc;margin:0;padding:24px">
<div style="max-width:520px;margin:0 auto;background:#fff;border-radius:10px;overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,0.1)">
  <div style="background:#003A30;padding:20px 28px">
    <h1 style="margin:0;color:#C7E738;font-size:17px;font-weight:700">Review Decision</h1>
    <p style="margin:4px 0 0;color:rgba(255,255,255,0.65);font-size:13px">${escapeHtml(page.title)}</p>
  </div>
  <div style="padding:24px 28px">
    <p style="margin:0 0 12px;font-size:15px;color:#1e293b"><strong>${escapeHtml(reviewerName)}</strong> reviewed your page.</p>
    <p style="margin:0 0 12px;font-size:15px;font-weight:700;color:${statusColor}">${statusLabel}</p>
    ${decisionComment ? `<p style="margin:0;font-size:14px;color:#475569;line-height:1.6;background:#f8fafc;border-left:3px solid ${statusColor};padding:12px 16px;border-radius:4px">${escapeHtml(decisionComment)}</p>` : ""}
  </div>
</div>
</body></html>`;
    }
    await sendCollaborationEmail(page.tenantId, to, subject, html);
  } catch (err) {
    console.error("notifyReviewDecision failed", err);
  }
}

// ─── Comment Summary (per-page counts for the pages gallery) ─────────────────

router.get("/lp/comments/summary", async (req, res): Promise<void> => {
  const tenantId = getTenantId(req, res);
  if (tenantId === null) return;

  const { rows } = await pool.query<{ page_id: string; unresolved_count: string }>(
    `SELECT c.page_id, COUNT(*) AS unresolved_count
     FROM lp_page_comments c
     JOIN lp_pages p ON p.id = c.page_id
     WHERE p.tenant_id = $1 AND c.resolved = false AND c.parent_id IS NULL${visiblePagesSqlFor(req, "p")}
     GROUP BY c.page_id`,
    [tenantId]
  );

  res.json(rows.map(r => ({ pageId: Number(r.page_id), unresolvedCount: Number(r.unresolved_count) })));
});

// ─── Comments ────────────────────────────────────────────────────────────────

router.get("/lp/pages/:pageId/comments", async (req, res): Promise<void> => {
  const pageId = parseInt(req.params.pageId, 10);
  if (isNaN(pageId)) { res.status(400).json({ error: "Invalid pageId" }); return; }

  const comments = await db
    .select()
    .from(lpPageCommentsTable)
    .where(eq(lpPageCommentsTable.pageId, pageId))
    .orderBy(lpPageCommentsTable.createdAt);

  const byBlock: Record<number, {
    blockIndex: number;
    threads: Record<number, { comment: typeof comments[0]; replies: typeof comments }>
  }> = {};

  for (const c of comments) {
    if (!byBlock[c.blockIndex]) byBlock[c.blockIndex] = { blockIndex: c.blockIndex, threads: {} };
    if (c.parentId === null || c.parentId === undefined) {
      if (!byBlock[c.blockIndex].threads[c.id]) {
        byBlock[c.blockIndex].threads[c.id] = { comment: c, replies: [] };
      } else {
        byBlock[c.blockIndex].threads[c.id].comment = c;
      }
    }
  }
  for (const c of comments) {
    if (c.parentId !== null && c.parentId !== undefined) {
      const block = byBlock[c.blockIndex];
      if (block && block.threads[c.parentId]) {
        block.threads[c.parentId].replies.push(c);
      }
    }
  }

  const result = Object.values(byBlock).map(b => ({
    blockIndex: b.blockIndex,
    threads: Object.values(b.threads),
  }));

  res.json(result);
});

const CreateCommentBody = z.object({
  blockIndex: z.number().int().default(0),
  authorName: z.string().min(1),
  message: z.string().min(1),
  parentId: z.number().int().optional(),
});

router.post("/lp/pages/:pageId/comments", async (req, res): Promise<void> => {
  const pageId = parseInt(req.params.pageId, 10);
  if (isNaN(pageId)) { res.status(400).json({ error: "Invalid pageId" }); return; }

  const parsed = CreateCommentBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const [comment] = await db
    .insert(lpPageCommentsTable)
    .values({
      pageId,
      blockIndex: parsed.data.blockIndex,
      authorName: parsed.data.authorName,
      message: parsed.data.message,
      parentId: parsed.data.parentId ?? null,
    })
    .returning();

  // Fire-and-forget email notification for top-level comments only
  if (!parsed.data.parentId) {
    void notifyNewComment(pageId, parsed.data.authorName, parsed.data.message);
  }

  res.status(201).json(comment);
});

router.patch("/lp/pages/:pageId/comments/:commentId", async (req, res): Promise<void> => {
  const pageId = parseInt(req.params.pageId, 10);
  const commentId = parseInt(req.params.commentId, 10);
  if (isNaN(pageId) || isNaN(commentId)) { res.status(400).json({ error: "Invalid id" }); return; }

  const parsed = z.object({ resolved: z.boolean() }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const [comment] = await db
    .update(lpPageCommentsTable)
    .set({ resolved: parsed.data.resolved })
    .where(and(eq(lpPageCommentsTable.id, commentId), eq(lpPageCommentsTable.pageId, pageId)))
    .returning();

  if (!comment) { res.status(404).json({ error: "Comment not found" }); return; }
  res.json(comment);
});

// ─── Reviews ─────────────────────────────────────────────────────────────────

router.post("/lp/pages/:pageId/reviews", async (req, res): Promise<void> => {
  const pageId = parseInt(req.params.pageId, 10);
  if (isNaN(pageId)) { res.status(400).json({ error: "Invalid pageId" }); return; }

  const [page] = await db.select().from(lpPagesTable).where(eq(lpPagesTable.id, pageId));
  if (!page) { res.status(404).json({ error: "Page not found" }); return; }

  const token = crypto.randomBytes(24).toString("hex");
  const [review] = await db
    .insert(lpPageReviewsTable)
    .values({ pageId, token, status: "pending" })
    .returning();

  res.status(201).json({ ...review, reviewUrl: `/review/${token}` });
});

router.get("/lp/pages/:pageId/reviews", async (req, res): Promise<void> => {
  const pageId = parseInt(req.params.pageId, 10);
  if (isNaN(pageId)) { res.status(400).json({ error: "Invalid pageId" }); return; }

  const reviews = await db
    .select()
    .from(lpPageReviewsTable)
    .where(eq(lpPageReviewsTable.pageId, pageId))
    .orderBy(lpPageReviewsTable.createdAt);

  res.json(reviews);
});

router.get("/lp/review/:token", async (req, res): Promise<void> => {
  const { token } = req.params;

  const [review] = await db
    .select()
    .from(lpPageReviewsTable)
    .where(eq(lpPageReviewsTable.token, token));

  if (!review) { res.status(404).json({ error: "Review not found" }); return; }

  const [page] = await db
    .select()
    .from(lpPagesTable)
    .where(eq(lpPagesTable.id, review.pageId));

  if (!page) { res.status(404).json({ error: "Page not found" }); return; }

  res.json({ review, page });
});

const UpdateReviewBody = z.object({
  reviewerName: z.string().min(1),
  status: z.enum(["approved", "changes_requested"]),
  decisionComment: z.string().optional(),
});

router.patch("/lp/review/:token", async (req, res): Promise<void> => {
  const { token } = req.params;

  const parsed = UpdateReviewBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const [review] = await db
    .update(lpPageReviewsTable)
    .set({
      reviewerName: parsed.data.reviewerName,
      status: parsed.data.status,
      decisionComment: parsed.data.decisionComment ?? null,
      updatedAt: new Date(),
    })
    .where(eq(lpPageReviewsTable.token, token))
    .returning();

  if (!review) { res.status(404).json({ error: "Review not found" }); return; }

  // Fire-and-forget email notification for approved / changes_requested decisions
  void notifyReviewDecision(review.pageId, parsed.data.reviewerName, parsed.data.status, parsed.data.decisionComment);

  res.json(review);
});

router.delete("/lp/pages/:pageId/reviews/:reviewId", async (req, res): Promise<void> => {
  const pageId = parseInt(req.params.pageId, 10);
  const reviewId = parseInt(req.params.reviewId, 10);
  if (isNaN(pageId) || isNaN(reviewId)) { res.status(400).json({ error: "Invalid id" }); return; }
  if (!(await pageBelongsToTenant(req, res, pageId))) return;

  const [deleted] = await db
    .delete(lpPageReviewsTable)
    .where(and(eq(lpPageReviewsTable.id, reviewId), eq(lpPageReviewsTable.pageId, pageId)))
    .returning();

  if (!deleted) { res.status(404).json({ error: "Review not found" }); return; }
  res.json({ success: true, restore: { reviews: [deleted] } });
});

const BulkDeleteReviewsBody = z.object({
  reviewIds: z.array(z.number().int()).min(1),
});

// Batch-delete review links. Scoped to the page in the URL (same posture as the
// single-delete route) and returns the removed rows so the client can offer Undo.
router.post("/lp/pages/:pageId/reviews/bulk-delete", async (req, res): Promise<void> => {
  const pageId = parseInt(req.params.pageId, 10);
  if (isNaN(pageId)) { res.status(400).json({ error: "Invalid id" }); return; }

  const parsed = BulkDeleteReviewsBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  if (!(await pageBelongsToTenant(req, res, pageId))) return;

  const deleted = await db
    .delete(lpPageReviewsTable)
    .where(and(
      eq(lpPageReviewsTable.pageId, pageId),
      inArray(lpPageReviewsTable.id, parsed.data.reviewIds),
    ))
    .returning();

  res.json({ success: true, deletedCount: deleted.length, restore: { reviews: deleted } });
});

// Restore review links deleted via Undo. pageId is forced from the URL so a
// restore can only ever re-create reviews on the page it was scoped to.
router.post("/lp/pages/:pageId/reviews/restore", async (req, res): Promise<void> => {
  const pageId = parseInt(req.params.pageId, 10);
  if (isNaN(pageId)) { res.status(400).json({ error: "Invalid id" }); return; }

  const { reviews } = req.body as { reviews?: unknown[] };
  const restored = await restoreRows(lpPageReviewsTable, reviews, { pageId });
  res.json({ success: true, restored });
});

// ─── Presence ─────────────────────────────────────────────────────────────────

const PRESENCE_TTL_SECONDS = 30;

const UpsertPresenceBody = z.object({
  viewerId: z.string().min(1),
  displayName: z.string().min(1).default("Anonymous"),
});

router.post("/lp/pages/:pageId/presence", async (req, res): Promise<void> => {
  const pageId = parseInt(req.params.pageId, 10);
  if (isNaN(pageId)) { res.status(400).json({ error: "Invalid pageId" }); return; }

  const parsed = UpsertPresenceBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const now = new Date();
  const cutoff = new Date(Date.now() - PRESENCE_TTL_SECONDS * 1000);

  try {
    // Single UPSERT — insert or update last_seen + displayName in one round-trip
    await db
      .insert(lpPagePresenceTable)
      .values({ pageId, viewerId: parsed.data.viewerId, displayName: parsed.data.displayName, lastSeen: now })
      .onConflictDoUpdate({
        target: [lpPagePresenceTable.pageId, lpPagePresenceTable.viewerId],
        set: { displayName: parsed.data.displayName, lastSeen: now },
      });
  } catch (err) {
    // Page was deleted while the builder tab was still open — FK violation.
    // Match the SQLSTATE via the cause chain; the top-level message omits it.
    if (isForeignKeyViolation(err)) {
      res.status(404).json({ error: "Page not found" });
      return;
    }
    throw err;
  }

  // Fetch active viewers (indexed on page_id)
  const viewers = await db
    .select()
    .from(lpPagePresenceTable)
    .where(and(eq(lpPagePresenceTable.pageId, pageId), gt(lpPagePresenceTable.lastSeen, cutoff)));

  // Fire-and-forget stale row cleanup — don't block the response
  db.delete(lpPagePresenceTable)
    .where(and(eq(lpPagePresenceTable.pageId, pageId), sql`last_seen < ${cutoff.toISOString()}`))
    .catch(() => {});

  res.json(viewers.slice(0, 5));
});

router.get("/lp/pages/:pageId/presence", async (req, res): Promise<void> => {
  const pageId = parseInt(req.params.pageId, 10);
  if (isNaN(pageId)) { res.status(400).json({ error: "Invalid pageId" }); return; }

  const cutoff = new Date(Date.now() - PRESENCE_TTL_SECONDS * 1000);
  const viewers = await db
    .select()
    .from(lpPagePresenceTable)
    .where(and(eq(lpPagePresenceTable.pageId, pageId), gt(lpPagePresenceTable.lastSeen, cutoff)));

  res.json(viewers.slice(0, 5));
});

export default router;
