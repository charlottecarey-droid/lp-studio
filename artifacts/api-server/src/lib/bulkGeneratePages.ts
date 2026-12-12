/**
 * Make one page per row from a template page: the work behind POST
 * /lp/programmatic/bulk-generate, shared with the gift-requests sheet job
 * (which has no signed-in user or request).
 */
import { db, lpPagesTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { loadRepDirectory, fillRepVariables, applyRepToBlocks, applyGiftProps, sanitizeGiftProps } from "./sales/rep-directory";
import { triggerPublishedRender } from "./triggerPublishedRender";
import { createPageHotlink, opaqueSlug } from "./ensureHotlink";
import { findOrCreateRecipientContact, type RecipientContact } from "./sales/recipient-contacts";
import { isUniqueViolation } from "./dbErrors";

export interface BulkGenerateInput {
  tenantId: number;
  template: typeof lpPagesTable.$inferSelect;
  rows: Array<{ slug: string; variables: Record<string, string> }>;
  status: "published" | "draft";
  /** When a slug is taken, try slug-2, slug-3, … instead of failing the row. */
  autoSuffix?: boolean;
  /** Gifting wizard: restyle the template's gift blocks for the whole batch. */
  gifts?: unknown;
  /** Give each page a private link and tie it to a contact + account. */
  hotlinks?: boolean;
  /** Site address the private links are built on (needed with `hotlinks`). */
  origin?: string;
  createdByName?: string | null;
  createdByEmail?: string | null;
  /** Host used to render published pages. */
  requestHost?: string | null;
}

export interface BulkGenerateResult {
  created: Array<{ index: number; id: number; slug: string; status: string; url?: string; contactId?: number }>;
  errors: Array<{ index: number; slug: string; error: string }>;
  repUnmatched: string[];
  /** Whether `gifts` held a usable gift design. */
  usedGifts: boolean;
}

export async function generatePagesFromTemplate(input: BulkGenerateInput): Promise<BulkGenerateResult> {
  const { tenantId, template, rows, status, autoSuffix } = input;
  const needsReps = rows.some((r) => typeof r?.variables?.rep_email === "string" && r.variables.rep_email.trim());
  const repDir = needsReps ? await loadRepDirectory(tenantId) : null;
  const repUnmatched = new Set<string>();

  // Gifting wizard: restyle the template's gift blocks once for the whole batch.
  const giftOverride = sanitizeGiftProps(input.gifts);
  const baseBlocks = Array.isArray(template.blocks) ? template.blocks : [];

  const useHotlinks = input.hotlinks === true;
  const origin = useHotlinks ? input.origin ?? "" : "";
  const created: BulkGenerateResult["created"] = [];
  const errors: BulkGenerateResult["errors"] = [];

  const baseVars = (template.pageVariables && typeof template.pageVariables === "object" && !Array.isArray(template.pageVariables))
    ? template.pageVariables as Record<string, string>
    : {};

  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    const rawSlug = useHotlinks ? "(hotlink)" : String(row?.slug ?? "").trim().toLowerCase();
    if (!rawSlug) {
      errors.push({ index, slug: "", error: "Missing slug" });
      continue;
    }
    let rowVars: Record<string, string> = {};
    for (const [k, v] of Object.entries(row.variables ?? {})) rowVars[String(k).toLowerCase()] = String(v ?? "");
    let repMatched = false;
    if (repDir) {
      const filled = fillRepVariables(rowVars, repDir);
      rowVars = filled.vars;
      if (filled.matched === false) repUnmatched.add(rowVars.rep_email.trim());
      repMatched = filled.matched === true;
    }
    const templateBlocks = giftOverride ? applyGiftProps(baseBlocks, giftOverride) : baseBlocks;
    const pageBlocks = repMatched ? applyRepToBlocks(templateBlocks, rowVars) : templateBlocks;
    // Merge template pageVariables with row-specific overrides
    const mergedVars = { ...baseVars, ...rowVars };
    const who = [rowVars.first_name, rowVars.last_name].filter(Boolean).join(" ") || rowVars.company || (useHotlinks ? "Recipient" : rawSlug);

    // Hotlink pages are tied to a real contact + account (created if new), so
    // views name the recipient and the page files under their account.
    let recipient: RecipientContact | null = null;
    if (useHotlinks) {
      try {
        recipient = await findOrCreateRecipientContact(tenantId, rowVars, input.createdByName ?? null);
      } catch (contactErr) {
        console.error("bulk-generate: recipient contact failed:", contactErr);
      }
    }

    let done = false;
    for (let attempt = 0; attempt < (autoSuffix || useHotlinks ? 20 : 1) && !done; attempt++) {
      const slug = useHotlinks ? opaqueSlug() : attempt === 0 ? rawSlug : `${rawSlug}-${attempt + 1}`;
      try {
        const [page] = await db
          .insert(lpPagesTable)
          .values({
            tenantId,
            title: `${template.title} — ${who}`,
            slug,
            blocks: pageBlocks,
            status,
            customCss: template.customCss ?? "",
            metaTitle: template.metaTitle ?? "",
            metaDescription: template.metaDescription ?? "",
            ogImage: template.ogImage ?? "",
            // The template's share-card wording and look carry to every page made from it
            // (the captured card image does not: each page captures its own).
            ogCardHeadline: template.ogCardHeadline ?? null,
            ogCardSubheadline: template.ogCardSubheadline ?? null,
            ogCardBackground: template.ogCardBackground ?? null,
            ogCardPartnerLogo: template.ogCardPartnerLogo ?? null,
            ogCardLinkLabel: template.ogCardLinkLabel ?? null,
            animationsEnabled: template.animationsEnabled ?? true,
            smoothScroll: template.smoothScroll ?? true,
            styleOverrides: template.styleOverrides ?? null,
            pageVariables: mergedVars,
            ...(recipient ? { accountId: recipient.accountId } : {}),
            createdBy: input.createdByEmail ?? null,
          })
          .returning({ id: lpPagesTable.id, slug: lpPagesTable.slug, status: lpPagesTable.status });
        let url: string | undefined;
        if (useHotlinks) {
          try {
            const link = await createPageHotlink(tenantId, page.id, recipient);
            url = `${origin}/p/${link.token}`;
          } catch (linkErr) {
            // No link, no point keeping an unreachable-by-design page.
            await db.delete(lpPagesTable).where(eq(lpPagesTable.id, page.id)).catch(() => {});
            throw linkErr;
          }
        }
        created.push({ index, id: page.id, slug: page.slug, status: page.status, ...(url ? { url } : {}), ...(recipient ? { contactId: recipient.contactId } : {}) });
        if (page.status === "published") {
          triggerPublishedRender({ pageId: page.id, requestHost: input.requestHost ?? null });
        }
        done = true;
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        const isDupe = isUniqueViolation(err) || message.includes("23505") || message.includes("duplicate");
        if (isDupe && (autoSuffix || useHotlinks)) continue;
        errors.push({ index, slug, error: isDupe ? "Slug already exists" : "Failed to create" });
        done = true;
      }
    }
    if (!done) errors.push({ index, slug: useHotlinks ? "" : rawSlug, error: "Slug already exists" });
  }
  return { created, errors, repUnmatched: [...repUnmatched], usedGifts: !!giftOverride };
}
