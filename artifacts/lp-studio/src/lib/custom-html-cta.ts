/**
 * Custom HTML → native CTA bridge.
 *
 * A custom-html block renders in a sandboxed, opaque-origin iframe, so it
 * can't call into the page. It can ask the page to open LP Studio's own CTA
 * modals instead:
 *
 *   window.parent.postMessage({ __lpOpenCta: { mode: "chilipiper", email } }, "*")
 *
 * mode:  "chilipiper" — the Chili Piper scheduler, prefilled with `email`
 *        "form"       — the lead-form modal (page/workspace CTA form settings)
 *        "cta"        — whatever the page's default CTA does
 * url:   optional Chili Piper URL (https, *.chilipiper.com only); otherwise the
 *        page CTA's, then the workspace's, Chili Piper URL is used.
 *
 * It can also hand over a lead without opening anything, for embeds that
 * collect the email in their own UI (a newsletter signup, say):
 *
 *   window.parent.postMessage({ __lpSubmitLead: { email, requestId } }, "*")
 *
 * With `formId` (an LP Studio form in the page's workspace) and `values`
 * keyed by that form's field labels, the page submits it AS that form, so the
 * form's Marketo / Salesforce / Slack / email routing runs on the server.
 * Third-party form scripts (Marketo Forms2) can't run in the sandboxed frame;
 * this is how custom HTML reaches Marketo.
 *
 * The page stores the lead against itself (never a page the frame names) and
 * answers the frame with `{ __lpLeadResult: { ok, requestId, reason? } }`.
 *
 * This module only validates the message and decides what to open. Pure.
 */
import type { CtaConfig } from "@/lib/cta/ctaConfig";

export type LpCtaRequest = { mode: "chilipiper" | "form" | "cta"; email: string; url?: string };

export type LpCtaAction =
  | { kind: "chilipiper"; url: string; email: string }
  | { kind: "form"; email: string }
  | { kind: "navigate"; url: string }
  | { kind: "none"; reason: string };

const EMAIL_RE = /^[^\s@<>"']{1,64}@[^\s@<>"']{1,190}\.[a-z]{2,}$/i;

export function isChiliPiperUrl(raw: unknown): raw is string {
  if (typeof raw !== "string" || raw.length > 2000) return false;
  try {
    const u = new URL(raw);
    const h = u.hostname.toLowerCase();
    return u.protocol === "https:" && (h === "chilipiper.com" || h.endsWith(".chilipiper.com"));
  } catch {
    return false;
  }
}

/** The `__lpOpenCta` payload of a message, validated, or null when it isn't one. */
export function parseLpCtaMessage(data: unknown): LpCtaRequest | null {
  if (!data || typeof data !== "object") return null;
  const req = (data as { __lpOpenCta?: unknown }).__lpOpenCta;
  if (!req || typeof req !== "object") return null;
  const r = req as { mode?: unknown; email?: unknown; url?: unknown };
  const mode = r.mode === "chilipiper" || r.mode === "form" || r.mode === "cta" ? r.mode : null;
  if (!mode) return null;
  const email = typeof r.email === "string" && EMAIL_RE.test(r.email.trim()) ? r.email.trim() : "";
  return { mode, email, ...(isChiliPiperUrl(r.url) ? { url: r.url } : {}) };
}

/** What to open for a request, given the resolved page CTA and the brand's Chili Piper URL. */
export function resolveLpCtaAction(req: LpCtaRequest, cta: CtaConfig, brandChiliPiperUrl?: string | null): LpCtaAction {
  const cpUrl = req.url ?? cta.modalChilipiperUrl ?? cta.chilipiper ?? brandChiliPiperUrl ?? "";
  const chili = (): LpCtaAction => (cpUrl ? { kind: "chilipiper", url: cpUrl, email: req.email } : { kind: "none", reason: "No Chili Piper URL is set on this page or workspace." });
  if (req.mode === "chilipiper") return chili();
  if (req.mode === "form") return { kind: "form", email: req.email };
  switch (cta.action) {
    case "chilipiper":
    case "modal-chilipiper":
      return chili();
    case "modal-form":
      return { kind: "form", email: req.email };
    case "url":
      return cta.url && /^https?:\/\//i.test(cta.url) ? { kind: "navigate", url: cta.url } : { kind: "none", reason: "The page CTA has no link." };
    default:
      return { kind: "none", reason: "The page CTA can't be opened from custom HTML." };
  }
}

/** A lead the frame collected in its own UI, to be stored without a modal. */
export type LpLeadRequest = {
  email: string;
  /** Optional contact fields, trimmed and length-capped. */
  fields: { firstName?: string; lastName?: string; company?: string; phone?: string };
  /** Echoed back in the reply so the frame can match it to its form. */
  requestId?: string;
  /** LP Studio form to submit through (its routing and field mappings apply). */
  formId?: number;
  /** Answers keyed by the LP Studio form's field labels (only used with formId). */
  values?: Record<string, string>;
};

const LEAD_TEXT_FIELDS = ["firstName", "lastName", "company", "phone"] as const;
const LEAD_FIELD_MAX = 200;
const REQUEST_ID_RE = /^[\w-]{1,64}$/;
const MAX_VALUES = 50;
const VALUE_LABEL_MAX = 120;
const VALUE_MAX = 2000;

/**
 * The `__lpSubmitLead` payload of a message, validated, or null when it isn't
 * one or carries no usable email. Only a fixed set of contact fields is kept:
 * the frame is author-supplied markup, so it never chooses the page, the
 * source label or arbitrary field names.
 */
export function parseLpLeadMessage(data: unknown): LpLeadRequest | null {
  if (!data || typeof data !== "object") return null;
  const req = (data as { __lpSubmitLead?: unknown }).__lpSubmitLead;
  if (!req || typeof req !== "object") return null;
  const r = req as Record<string, unknown>;
  const email = typeof r.email === "string" && EMAIL_RE.test(r.email.trim()) ? r.email.trim() : "";
  if (!email) return null;
  const fields: LpLeadRequest["fields"] = {};
  for (const key of LEAD_TEXT_FIELDS) {
    const v = r[key];
    if (typeof v !== "string") continue;
    const t = v.trim().slice(0, LEAD_FIELD_MAX);
    if (t) fields[key] = t;
  }
  const requestId = typeof r.requestId === "string" && REQUEST_ID_RE.test(r.requestId) ? r.requestId : undefined;
  const formId = typeof r.formId === "number" && Number.isInteger(r.formId) && r.formId > 0 && r.formId < 2 ** 31 ? r.formId : undefined;
  let values: Record<string, string> | undefined;
  if (formId && r.values && typeof r.values === "object" && !Array.isArray(r.values)) {
    values = {};
    for (const [k, v] of Object.entries(r.values as Record<string, unknown>).slice(0, MAX_VALUES)) {
      const label = k.trim().slice(0, VALUE_LABEL_MAX);
      const val = typeof v === "string" ? v.trim().slice(0, VALUE_MAX) : typeof v === "number" || typeof v === "boolean" ? String(v) : "";
      if (label && val) values[label] = val;
    }
  }
  return { email, fields, ...(requestId ? { requestId } : {}), ...(formId ? { formId } : {}), ...(values && Object.keys(values).length ? { values } : {}) };
}
