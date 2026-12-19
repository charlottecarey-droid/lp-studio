/**
 * Workstream C — two-pass critique.
 *
 * After the main composer generates a page, the banned-phrase post-validator
 * (Workstream B) tells us which blocks carry the most clichés / brand-forbidden
 * phrases. This module makes a SECOND, tightly-scoped LLM call that rewrites the
 * copy of only the worst 1–2 blocks, then merges the rewritten text back into
 * the original blocks.
 *
 * June 2026 (page-variety/verification workstream): the pass briefly became
 * MANDATORY on every generation — with zero banned-phrase hits it targeted the
 * copy-heaviest 1–2 blocks and asked the model to "tighten" them anyway. That
 * regressed copy quality for content-rich brands: a generic rewrite of clean,
 * brand-grounded copy tends to SHORTEN it and sand off the brand's specifics
 * (owner report: "blocks look a little bare and the copy isn't as good as it
 * used to be"). The pass is CORRECTIVE, not reductive:
 *   - With banned-phrase hits, it always runs (mandatory-on-hits is kept).
 *   - With ZERO hits, it is skipped by default (zero-hits early return
 *     restored). The tighten-anyway fallback survives behind an explicit
 *     opt-in: CRITIQUE_PASS_TIGHTEN_FALLBACK=1.
 * Escape hatch: CRITIQUE_PASS_DISABLED=1 skips the pass entirely. (There is
 * no plan-based gating.)
 *
 * Design constraints:
 *  - Non-destructive on failure. Any error, timeout, or malformed response
 *    leaves the original blocks completely untouched (fail-open). The page must
 *    always ship even if the critique pass is slow or the model misbehaves.
 *  - Structure-preserving. We never let the model add/remove keys or touch
 *    non-string values (colors, image URLs, layout enums, CTA links). Only
 *    human-readable *string leaves* that already exist are replaced.
 *  - Hard timeout (default 3s) so the critique never becomes a latency tax on
 *    generation.
 */

import type OpenAI from "openai";
import { isQuoteField } from "./verbatim-quotes";
import { rankBlocksByHits, findBannedPhrases, type BannedPhraseHit } from "./banned-phrase-validator";
import { resolveGenerationModel, samplingParams, withModelFallback } from "../generation-model";

/** Per-block summary of what the critique pass rewrote, surfaced in the editor. */
export interface CritiqueAnnotation {
  blockId: string;
  blockType: string;
  /** Banned/cliché phrases that were present before the rewrite. */
  removedPhrases: string[];
  /** Whether re-scanning the rewritten block found zero remaining hits. */
  resolved: boolean;
}

export interface CritiqueResult {
  /** The (possibly) rewritten blocks. Same array reference is mutated in place. */
  blocks: unknown[];
  annotations: CritiqueAnnotation[];
  /** True only if a critique LLM call actually ran and produced a merge. */
  critiqued: boolean;
}

export interface CritiqueBrandVoice {
  toneOfVoice?: string | null;
  toneKeywords?: string[] | null;
  avoidPhrases?: string[] | null;
  /** The brand's own gold-standard marketing lines — fed to the rewrite so the
   *  corrected copy lands in the actual brand voice instead of generic
   *  "specific & concrete" filler. */
  copyExamples?: string[] | null;
  /** The brand's key themes — kept so a rewrite reinforces them rather than
   *  drifting into off-brand messaging. */
  messagingPillars?: { label: string; description: string }[] | null;
}

interface CritiqueOptions {
  blocks: unknown[];
  bannedPhraseHits: BannedPhraseHit[];
  brand: CritiqueBrandVoice;
  openai: OpenAI | null;
  /** Max blocks per LLM call (batch size). See CRITIQUE_TOTAL_BLOCK_CAP for
   *  the across-batches budget. */
  maxBlocks?: number;
  /** The FULL phrase list the caller scanned with (core forbidden + brand
   *  avoidPhrases). Used for the residual re-scan so `resolved` reflects the
   *  same rules that produced the hits; defaults to brand.avoidPhrases. */
  scanPhrases?: string[];
  /** Hard timeout for the critique LLM call. */
  timeoutMs?: number;
  /**
   * Optional concurrency wrapper for the model call (e.g. a shared
   * semaphore's `run`, June 2026 launch hardening). Defaults to invoking the
   * call directly. `timeoutMs` budgets the MODEL CALL only — it starts after
   * the slot is acquired, so queue wait under load can no longer starve the
   * pass into a silent skip.
   */
  limit?: <T>(fn: () => Promise<T>) => Promise<T>;
}

const DEFAULT_MAX_BLOCKS = 2;
/** Total hit-block budget across ALL batches (July 2026 widening). The old
 *  behavior fixed only the worst DEFAULT_MAX_BLOCKS blocks per page, so hits
 *  in every other block shipped untouched — the eval harness measured
 *  bannedPhrase as the weakest quality dimension because of it. Batches of
 *  DEFAULT_MAX_BLOCKS keep each call small (the 4096-token output budget
 *  truncates on big multi-block payloads); the cap bounds cost/latency. */
const DEFAULT_TOTAL_BLOCK_CAP = 6;
// The corrective rewrite is a real gpt-4o JSON call that runs behind the shared
// generation semaphore, so this budget must cover both queue-wait and the
// model round-trip. The original 3s was far too tight: the pass almost always
// timed out and failed open, shipping the very banned/cliché phrases it was
// meant to remove (e.g. a tenant's own avoidPhrases like "streamline"/"unlock"
// leaking onto the page). 12s lets the rewrite actually land while still
// bounding the worst-case latency tax on generation.
const DEFAULT_TIMEOUT_MS = 12000;

/** Minimum total copy length (chars) a block needs to be worth an opt-in
 *  (no-banned-hits) critique — tiny blocks (a lone CTA label) are skipped. */
const MIN_FALLBACK_COPY_LENGTH = 40;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Key names whose VALUES are never human-readable copy — colors, links, asset
 * paths, layout/theme enums, dimensions, ids. The critique pass must never let
 * the model rewrite these even if it returns a different string, because doing
 * so would silently break brand colors, CTA destinations, or images.
 */
const NON_COPY_KEY_RE =
  /(color|colour|url|href|src|image|img|icon|logo|slug|theme|variant|layout|mode|align|background|gradient|hex|width|height|ratio|position|target|anchor|link|cta|action|email|phone|tel|path|route|domain|host)/i;

function isCopyKey(key: string): boolean {
  if (key === "id" || key === "type") return false;
  return !NON_COPY_KEY_RE.test(key);
}

/**
 * Value-level defense in depth: a string that looks like a URL / link / contact
 * target is never copy, regardless of the key it sits under. This stops a
 * misbehaving model from turning visible copy into a redirect even if the key
 * name slipped past NON_COPY_KEY_RE.
 */
const URLISH_RE = /^\s*(https?:\/\/|\/\/|mailto:|tel:|#|\/[^\s]|www\.)/i;

function isUrlish(s: string): boolean {
  return URLISH_RE.test(s);
}

/**
 * Overlay only human-readable string leaves from `rewritten` onto `original`,
 * recursing through nested objects and arrays. Rules that guarantee the model
 * can only change copy — never structure, colors, links, or images:
 *  - Keys absent from `original` are ignored (no new keys).
 *  - Non-copy keys (see NON_COPY_KEY_RE) keep their original subtree entirely.
 *  - Non-string originals (numbers, booleans, null) are never replaced.
 */
function mergeStringLeaves(original: unknown, rewritten: unknown): unknown {
  if (typeof original === "string") {
    // Only replace plain copy strings; never a URL/link/contact-target value.
    if (typeof rewritten !== "string") return original;
    if (isUrlish(original) || isUrlish(rewritten)) return original;
    return rewritten;
  }
  if (Array.isArray(original)) {
    if (!Array.isArray(rewritten)) return original;
    return original.map((item, i) =>
      i < rewritten.length ? mergeStringLeaves(item, rewritten[i]) : item,
    );
  }
  if (isPlainObject(original)) {
    if (!isPlainObject(rewritten)) return original;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(original)) {
      // Absent in rewrite, a protected non-copy field, or quoted speech
      // (a real person's words are never "improved") → keep original.
      if (!(key in rewritten) || !isCopyKey(key) || isQuoteField(key, original)) {
        out[key] = original[key];
        continue;
      }
      out[key] = mergeStringLeaves(original[key], rewritten[key]);
    }
    return out;
  }
  // numbers, booleans, null — never overwritten.
  return original;
}

/** Total length of the human-readable copy-string leaves in a value (the same
 *  copy-key / urlish rules as mergeStringLeaves). Used to pick fallback targets
 *  for the mandatory critique when no banned phrases were found. */
function copyLength(value: unknown): number {
  if (typeof value === "string") return isUrlish(value) ? 0 : value.length;
  if (Array.isArray(value)) return value.reduce<number>((sum, v) => sum + copyLength(v), 0);
  if (isPlainObject(value)) {
    let sum = 0;
    for (const [key, v] of Object.entries(value)) {
      if (!isCopyKey(key)) continue;
      sum += copyLength(v);
    }
    return sum;
  }
  return 0;
}

/** Ids of the copy-heaviest blocks — the opt-in tighten-fallback targets
 *  (CRITIQUE_PASS_TIGHTEN_FALLBACK=1) when the banned-phrase validator found
 *  nothing to rank by. */
function pickCopyHeaviestBlockIds(blocks: unknown[], maxBlocks: number): string[] {
  const ranked = blocks
    .filter(isPlainObject)
    .map((b) => ({
      id: typeof b.id === "string" ? b.id : null,
      len: copyLength(b.props),
    }))
    .filter((e): e is { id: string; len: number } => e.id !== null && e.len >= MIN_FALLBACK_COPY_LENGTH)
    .sort((a, b) => b.len - a.len);
  return ranked.slice(0, maxBlocks).map((e) => e.id);
}

function blockId(block: unknown): string | null {
  if (!isPlainObject(block)) return null;
  return typeof block.id === "string" ? block.id : null;
}

function blockType(block: unknown): string {
  if (!isPlainObject(block)) return "unknown";
  return typeof block.type === "string" ? block.type : "unknown";
}

function buildVoiceContext(brand: CritiqueBrandVoice): string {
  const parts: string[] = [];
  if (brand.toneOfVoice) parts.push(`Tone: ${brand.toneOfVoice}`);
  if (brand.toneKeywords?.length) parts.push(`Style keywords: ${brand.toneKeywords.join(", ")}`);
  if (brand.messagingPillars?.length) {
    parts.push(
      `Key themes to reinforce: ${brand.messagingPillars
        .map((p) => `${p.label} (${p.description})`)
        .join("; ")}`,
    );
  }
  if (brand.copyExamples?.length) {
    parts.push(
      `WRITE IN THIS VOICE — match the rhythm, sentence length, vocabulary, and degree of specificity of these example lines from the brand's own marketing. Treat them as the gold standard the rewrite is compared against:\n${brand.copyExamples
        .map((e) => `  • ${e}`)
        .join("\n")}`,
    );
  }
  return parts.join("\n");
}

const CRITIQUE_SYSTEM_PROMPT = [
  "You are a senior B2B copy editor. You are handed landing-page content blocks whose copy leans on clichés or banned phrases.",
  "Rewrite the human-readable text so it is specific, concrete, vivid, and on-brand — replace vague hype with substance.",
  "HARD RULES:",
  "- Return ONLY valid JSON, no markdown fences, no commentary.",
  '- Shape: { "blocks": [ { "id": "<same id>", "props": { ...same shape... } } ] }.',
  "- Preserve the EXACT JSON structure of each block's props: keep every key, never add or remove keys.",
  "- Only change string values that are human-readable copy. NEVER change URLs, color hex values, image paths, layout/theme enum values, booleans, or numbers.",
  "- Do not reintroduce any of the banned phrases or their close variants.",
  "- This is a SURGICAL edit, not a summary: rewrite to remove the flagged phrase while PRESERVING the original length, specificity, and concrete details of every field. Each rewritten string should be roughly as long as the original (never less than ~80% of its word count).",
  "- NEVER summarize away value props, statistics, numbers, customer names, quotes, or proof points — every concrete fact in the original copy must survive the rewrite verbatim or near-verbatim.",
  "- Strings that contain no flagged phrase and are already specific should be returned UNCHANGED.",
].join("\n");

/**
 * Run the critique pass. Selects the worst 1–2 blocks by banned-phrase hit
 * count, asks the model to rewrite their copy, and merges string leaves back.
 * Mutates `blocks` in place when a rewrite succeeds. Always fail-open.
 */
export async function critiqueAndRewriteBlocks(
  opts: CritiqueOptions,
): Promise<CritiqueResult> {
  const {
    blocks,
    bannedPhraseHits,
    brand,
    openai,
    maxBlocks = DEFAULT_MAX_BLOCKS,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    limit = (fn) => fn(),
    scanPhrases,
  } = opts;
  const residualPhrases = scanPhrases ?? brand.avoidPhrases ?? [];

  const empty: CritiqueResult = { blocks, annotations: [], critiqued: false };

  // Explicit escape hatch — skips the pass entirely, hits or not.
  if (process.env.CRITIQUE_PASS_DISABLED === "1") return empty;

  if (!openai || !Array.isArray(blocks) || blocks.length === 0) return empty;
  const hits = Array.isArray(bannedPhraseHits) ? bannedPhraseHits : [];

  // The critique pass is CORRECTIVE, not reductive. With ZERO banned-phrase /
  // cliché hits there is nothing to correct, so we do NOT rewrite for
  // tightness alone — a generic "tighten" rewrite of clean, brand-grounded
  // copy reliably shortens it and strips the brand's specifics (June 2026
  // "bare blocks" regression). The copy-heaviest tighten-anyway fallback is
  // available only behind an explicit opt-in env flag.
  const tightenFallbackEnabled = process.env.CRITIQUE_PASS_TIGHTEN_FALLBACK === "1";
  if (hits.length === 0 && !tightenFallbackEnabled) return empty;

  // Pick EVERY block with hits (ranked worst-first, capped) that still exists
  // in the output — the old worst-1-2-only selection shipped the rest of the
  // page's hits untouched. With zero hits (opt-in fallback mode only), target
  // the copy-heaviest blocks instead.
  const totalCap = Number(process.env.CRITIQUE_TOTAL_BLOCK_CAP) || DEFAULT_TOTAL_BLOCK_CAP;
  const targetIds: string[] = [];
  if (hits.length > 0) {
    const ranked = rankBlocksByHits(hits);
    for (const { blockId: id } of ranked) {
      if (blocks.some((b) => blockId(b) === id)) targetIds.push(id);
      if (targetIds.length >= totalCap) break;
    }
  } else {
    targetIds.push(...pickCopyHeaviestBlockIds(blocks, maxBlocks));
  }
  if (targetIds.length === 0) return empty;

  const targets = targetIds
    .map((id) => blocks.find((b) => blockId(b) === id))
    .filter((b): b is Record<string, unknown> => isPlainObject(b));
  if (targets.length === 0) return empty;

  const phrasesByBlock = new Map<string, Set<string>>();
  for (const hit of hits) {
    if (!targetIds.includes(hit.blockId)) continue;
    if (!phrasesByBlock.has(hit.blockId)) phrasesByBlock.set(hit.blockId, new Set());
    phrasesByBlock.get(hit.blockId)!.add(hit.phrase);
  }

  const voiceContext = buildVoiceContext(brand);

  // One LLM call per batch of `maxBlocks` targets, batches run concurrently
  // (each acquires `limit` separately so the shared semaphore paces them).
  // Small batches keep each call's payload inside the 4096-token output
  // budget — a whole-page single call truncated on content-heavy blocks.
  // Each batch is independently fail-open: one bad batch never blocks the
  // others' fixes from merging.
  const runBatch = async (
    batchTargets: Record<string, unknown>[],
  ): Promise<{ annotations: CritiqueAnnotation[]; didRewrite: boolean }> => {
    const batchIds = batchTargets.map((b) => b.id as string);
    const bannedList = [
      ...new Set(hits.filter((h) => batchIds.includes(h.blockId)).map((h) => h.phrase)),
    ];
    const userPrompt = [
      voiceContext ? `BRAND VOICE:\n${voiceContext}\n` : "",
      bannedList.length > 0
        ? `Banned/cliché phrases that MUST be removed (and not replaced with close variants): ${bannedList.join(", ")}. Rewrite ONLY what is needed to remove them — preserve each field's length, specificity, and every concrete detail (value props, numbers, names, proof points).`
        : "No specific banned phrases were detected. Replace only vague hype, filler, and generic claims with specific, concrete, on-brand substance. Keep anything already specific UNCHANGED, preserve each field's length (do not shorten), and never drop value props, numbers, or proof points.",
      "",
      "Rewrite the copy in these blocks:",
      JSON.stringify({ blocks: batchTargets.map((b) => ({ id: b.id, type: b.type, props: b.props })) }),
    ]
      .filter(Boolean)
      .join("\n");

    let rewritten: { blocks?: Array<{ id?: unknown; props?: unknown }> };
    try {
      // The timeout budget starts AFTER the semaphore slot is acquired
      // (July 2026): previously the timer started before `limit`, so on a
      // busy instance the whole budget was consumed by QUEUE WAIT and the
      // pass aborted before its model call even began — the dominant cause
      // of "the copy-polish pass didn't run" ledger warnings. Queue wait is
      // now unbounded but harmless: the batch holds no slot while waiting,
      // and generation never blocks on the critique (it's the last pass).
      const critiqueModel = resolveGenerationModel("CRITIQUE");
      const completion = await limit(() => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        return withModelFallback(critiqueModel, (m) => openai.chat.completions
          .create(
            {
              model: m,
              ...samplingParams(m, 0.7),
              max_completion_tokens: 4096,
              response_format: { type: "json_object" },
              messages: [
                { role: "system", content: CRITIQUE_SYSTEM_PROMPT },
                { role: "user", content: userPrompt },
              ],
            },
            { signal: controller.signal },
          ))
          .finally(() => clearTimeout(timer));
      });
      const raw = completion.choices[0]?.message?.content?.trim() ?? "";
      if (!raw) return { annotations: [], didRewrite: false };
      const cleaned = raw.replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "");
      rewritten = JSON.parse(cleaned);
    } catch {
      // Timeout, abort, network error, or invalid JSON — this batch ships
      // unchanged; sibling batches are unaffected.
      return { annotations: [], didRewrite: false };
    }

    if (!rewritten || !Array.isArray(rewritten.blocks)) {
      return { annotations: [], didRewrite: false };
    }

    const rewrittenById = new Map<string, unknown>();
    for (const rb of rewritten.blocks) {
      if (isPlainObject(rb) && typeof rb.id === "string") {
        rewrittenById.set(rb.id, rb.props);
      }
    }

    const annotations: CritiqueAnnotation[] = [];
    let didRewrite = false;
    for (const target of batchTargets) {
      const id = target.id as string;
      if (!rewrittenById.has(id)) continue;
      const mergedProps = mergeStringLeaves(target.props, rewrittenById.get(id));
      target.props = mergedProps;
      didRewrite = true;

      // Re-scan the merged block so the annotation reports whether the rewrite
      // actually cleared the phrases (vs. the model leaving some behind). Uses
      // the caller's FULL scan list so `resolved` matches the rules that
      // produced the hits.
      const residual = findBannedPhrases([target], residualPhrases);
      annotations.push({
        blockId: id,
        blockType: blockType(target),
        removedPhrases: [...(phrasesByBlock.get(id) ?? [])],
        resolved: residual.length === 0,
      });
    }
    return { annotations, didRewrite };
  };

  const batches: Record<string, unknown>[][] = [];
  for (let i = 0; i < targets.length; i += Math.max(1, maxBlocks)) {
    batches.push(targets.slice(i, i + Math.max(1, maxBlocks)));
  }
  const results = await Promise.all(batches.map(runBatch));
  const annotations = results.flatMap((r) => r.annotations);
  if (!results.some((r) => r.didRewrite)) return empty;
  return { blocks, annotations, critiqued: true };
}
