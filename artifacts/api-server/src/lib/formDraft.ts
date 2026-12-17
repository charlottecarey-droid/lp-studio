/**
 * Forms built by someone's Claude (connector tools check_form_draft /
 * create_form, and the /forms/new-from-claude screen).
 *
 * Claude describes the visible fields; this module turns that into a full LP
 * Studio form with the Marketo side done the safe way:
 *
 *  - It starts from a base form the workspace already uses. Its proven field
 *    mappings carry over by label, and its hidden attribution fields (UTMs,
 *    click ids, Slug → event) come along unchanged.
 *  - Every mapping is checked against the Marketo instance's REAL lead fields
 *    (describe.json). Marketo skips the WHOLE lead when one field name is
 *    unknown, so a field with no valid Marketo field gets excludeFromCrmSync.
 *  - A new field whose label names a real Marketo field (e.g. "City" → city)
 *    maps to it; Claude may also suggest one, which is used only if it exists.
 *  - Chili Piper, redirect, Sheets and webhook are NOT copied: they belong to
 *    the base form's own use. A Google Sheet is set only when asked for.
 *
 * Pure: the caller loads the base form and the Marketo field list.
 */

export type DraftFieldType = "text" | "email" | "phone" | "textarea" | "select" | "checkbox";
export const DRAFT_FIELD_TYPES: DraftFieldType[] = ["text", "email", "phone", "textarea", "select", "checkbox"];

export interface DraftField {
  label: string;
  type: DraftFieldType;
  required?: boolean;
  options?: string[];
  placeholder?: string;
  /** A Marketo REST field name Claude suggests. Used only if Marketo has it. */
  marketoField?: string;
}

export interface FormDraft {
  name: string;
  description?: string;
  /** Form whose mappings and hidden fields to start from. */
  baseFormId?: number;
  fields: DraftField[];
  submitButtonText?: string;
  successMessage?: string;
  /** Marketo static list id to add every submitter to. */
  marketoListId?: string;
  emailRecipients?: string[];
  /** Google Sheet every lead is added to as a row (the workspace's Sheets connection writes it). */
  googleSheet?: { sheetId: string; tabName?: string };
}

/** A spreadsheet id from a Google Sheets link or a bare id; null if it's neither. */
export function sheetIdFrom(input: string): string | null {
  const s = input.trim();
  const m = s.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{20,}$/.test(s) ? s : null;
}

export interface MarketoFieldInfo { name: string; displayName?: string }

type Row = Record<string, unknown>;
type StoredField = { id: string; type: string; label: string; required: boolean; placeholder?: string; options?: string[]; defaultValue?: string; excludeFromCrmSync?: boolean };

export interface FieldReport {
  label: string;
  type: string;
  /** Marketo field this lead value goes to, or null when CRM sync is off for it. */
  marketoField: string | null;
  how: "from base form" | "matches a Marketo field" | "Claude's suggestion" | "sync off";
  note?: string;
}

export interface DraftResult {
  form: Row;
  report: {
    marketoChecked: boolean;
    fields: FieldReport[];
    hiddenFromBase: FieldReport[];
    warnings: string[];
  };
}

const canon = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function fieldId(label: string, i: number): string {
  const slug = canon(label).slice(0, 24) || "field";
  return `f-${slug}-${i}`;
}

/** Visible and hidden fields of a stored form, in order. */
function storedFields(form: Row | null): StoredField[] {
  const steps = Array.isArray(form?.steps) ? (form!.steps as Row[]) : [];
  return steps.flatMap((s) => (Array.isArray(s.fields) ? (s.fields as StoredField[]) : []));
}

export function buildFormDraft(draft: FormDraft, base: Row | null, marketoFields: MarketoFieldInfo[] | null): DraftResult {
  const warnings: string[] = [];
  const checked = Array.isArray(marketoFields) && marketoFields.length > 0;
  // Exact REST names, plus a canonical index for case/spacing slips.
  const exact = new Set((marketoFields ?? []).map((f) => f.name));
  const byCanon = new Map<string, string>();
  for (const f of marketoFields ?? []) {
    byCanon.set(canon(f.name), f.name);
    if (f.displayName && !byCanon.has(canon(f.displayName))) byCanon.set(canon(f.displayName), f.name);
  }
  /** The real Marketo field for a name, or null. Without the list, trust nothing new. */
  const real = (name: string | undefined): string | null => {
    if (!name || !checked) return null;
    if (exact.has(name)) return name;
    return byCanon.get(canon(name)) ?? null;
  };

  const baseMappings = ((base?.marketoConfig as Row | null)?.fieldMappings ?? {}) as Record<string, string>;
  const baseMapByCanon = new Map(Object.entries(baseMappings).map(([l, t]) => [canon(l), t]));
  const baseFields = storedFields(base);

  const mappings: Record<string, string> = {};
  const fields: StoredField[] = [];
  const fieldReports: FieldReport[] = [];
  const seen = new Set<string>();

  draft.fields.forEach((f, i) => {
    const label = f.label.trim();
    const key = canon(label);
    if (!label || seen.has(key)) {
      if (label) warnings.push(`"${label}" appears twice; kept the first.`);
      return;
    }
    seen.add(key);
    // A visible field with the base form's label keeps the base's options
    // when Claude gave none (Job Role, Number of Locations…).
    const baseField = baseFields.find((b) => canon(b.label) === key && b.type !== "hidden");
    const options = f.options?.length ? f.options : f.type === "select" ? baseField?.options : undefined;
    if (f.type === "select" && !options?.length) warnings.push(`"${label}" is a dropdown with no options.`);

    const fromBase = baseMapByCanon.get(key);
    let target: string | null = null;
    let how: FieldReport["how"] = "sync off";
    let note: string | undefined;
    if (fromBase) {
      // A proven mapping. Still checked when we can: a field deleted from
      // Marketo since would make every lead skip.
      if (!checked || real(fromBase)) { target = checked ? real(fromBase) : fromBase; how = "from base form"; }
      else note = `The base form maps it to ${fromBase}, which Marketo doesn't have any more.`;
    }
    if (!target && f.marketoField) {
      const r = real(f.marketoField);
      if (r) { target = r; how = "Claude's suggestion"; }
      else note = checked ? `Marketo has no field called ${f.marketoField}.` : "Marketo's field list couldn't be checked, so only the base form's mappings are used.";
    }
    if (!target) {
      const r = real(label);
      if (r) { target = r; how = "matches a Marketo field"; }
    }
    if (target) mappings[label] = target;
    else if (!note) note = checked ? "No matching Marketo field, so it stays in LP Studio (and Sheets/alerts) only." : "Marketo's field list couldn't be checked, so it isn't sent to Marketo.";

    fields.push({
      id: fieldId(label, i),
      type: f.type,
      label,
      required: !!f.required,
      ...(f.placeholder ? { placeholder: f.placeholder } : {}),
      ...(options?.length ? { options } : {}),
      ...(target ? {} : { excludeFromCrmSync: true }),
    });
    fieldReports.push({ label, type: f.type, marketoField: target, how, ...(note ? { note } : {}) });
  });

  if (!fields.some((f) => f.type === "email")) warnings.push("There's no email field. Leads need an email to reach Marketo.");

  // Hidden attribution fields from the base form, unchanged.
  const hiddenReports: FieldReport[] = [];
  baseFields.filter((b) => b.type === "hidden").forEach((b, i) => {
    const key = canon(b.label);
    if (seen.has(key)) return;
    seen.add(key);
    const mapped = baseMapByCanon.get(key);
    const ok = mapped ? (!checked ? mapped : real(mapped)) : checked ? real(b.label) : null;
    const keepExcluded = !!b.excludeFromCrmSync;
    if (ok && !keepExcluded) mappings[b.label] = ok;
    fields.push({
      id: `h-${canon(b.label).slice(0, 24) || "hidden"}-${i}`,
      type: "hidden",
      label: b.label,
      required: false,
      ...(b.defaultValue != null ? { defaultValue: b.defaultValue } : {}),
      ...(ok && !keepExcluded ? {} : { excludeFromCrmSync: true }),
    });
    hiddenReports.push({ label: b.label, type: "hidden", marketoField: ok && !keepExcluded ? ok : null, how: ok && !keepExcluded ? "from base form" : "sync off" });
  });

  if (!checked) warnings.push("Couldn't read the Marketo field list (no Marketo connection, or Marketo didn't answer). Only the base form's mappings were kept; every other field has CRM sync off.");
  if (!base && draft.baseFormId) warnings.push(`Form ${draft.baseFormId} wasn't found in this workspace, so nothing was copied from it.`);
  if (!base) warnings.push("No base form: tracking fields (UTMs, click ids, event slug) aren't included. Starting from the form the team normally uses is better.");

  const listId = (draft.marketoListId ?? "").trim();
  const form: Row = {
    name: draft.name.trim(),
    description: draft.description?.trim() || null,
    steps: [{ title: "", fields }],
    multiStep: false,
    submitButtonText: draft.submitButtonText?.trim() || (base?.submitButtonText as string | undefined) || "Submit",
    successMessage: draft.successMessage?.trim() || (base?.successMessage as string | undefined) || null,
    redirectUrl: null,
    backgroundStyle: (base?.backgroundStyle as string | undefined) ?? "white",
    emailRecipients: draft.emailRecipients ?? [],
    webhookUrl: null,
    marketoConfig: { enabled: true, fieldMappings: mappings, ...(listId ? { listId } : {}) },
    salesforceConfig: base?.salesforceConfig ?? null,
    // A sheet of its own when asked for; otherwise null, which means the
    // workspace's default lead sheet (if one is set), like any new form.
    sheetsConfig: draft.googleSheet ? { enabled: true, sheetId: draft.googleSheet.sheetId, tabName: draft.googleSheet.tabName || "Leads" } : null,
    chiliPiperConfig: null,
    gtmDataLayerConfig: base?.gtmDataLayerConfig ?? null,
    styling: base?.styling ?? null,
  };
  return { form, report: { marketoChecked: checked, fields: fieldReports, hiddenFromBase: hiddenReports, warnings } };
}

/** Validate an incoming draft body. Returns the draft or an error message. */
export function parseFormDraft(body: unknown): FormDraft | string {
  const b = (body ?? {}) as Row;
  const name = typeof b.name === "string" ? b.name.trim() : "";
  if (!name || name.length > 200) return "Give the form a name (up to 200 characters).";
  if (!Array.isArray(b.fields) || b.fields.length === 0) return "Give at least one field.";
  if (b.fields.length > 60) return "At most 60 fields.";
  const fields: DraftField[] = [];
  for (const raw of b.fields as Row[]) {
    const label = typeof raw?.label === "string" ? raw.label.trim() : "";
    if (!label || label.length > 120) return "Every field needs a label (up to 120 characters).";
    const type = (typeof raw.type === "string" ? raw.type : "text") as DraftFieldType;
    if (!DRAFT_FIELD_TYPES.includes(type)) return `"${label}": type must be one of ${DRAFT_FIELD_TYPES.join(", ")}.`;
    const options = Array.isArray(raw.options) ? raw.options.map((o) => String(o).trim()).filter(Boolean).slice(0, 100) : undefined;
    fields.push({
      label,
      type,
      required: raw.required === true,
      ...(options?.length ? { options } : {}),
      ...(typeof raw.placeholder === "string" && raw.placeholder.trim() ? { placeholder: raw.placeholder.trim().slice(0, 200) } : {}),
      ...(typeof raw.marketoField === "string" && raw.marketoField.trim() ? { marketoField: raw.marketoField.trim().slice(0, 120) } : {}),
    });
  }
  const baseFormId = b.baseFormId == null || b.baseFormId === "" ? undefined : Number(b.baseFormId);
  if (baseFormId !== undefined && !(Number.isInteger(baseFormId) && baseFormId > 0)) return "baseFormId must be a form's number.";
  const listRaw = b.marketoListId == null ? "" : String(b.marketoListId).trim();
  if (listRaw && !/^\d{1,12}$/.test(listRaw)) return "marketoListId must be the Marketo list's number (the digits in its URL or details).";
  const emails = Array.isArray(b.emailRecipients) ? b.emailRecipients.map((e) => String(e).trim()).filter(Boolean) : [];
  if (emails.some((e) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) return "emailRecipients must be email addresses.";
  let googleSheet: FormDraft["googleSheet"];
  if (b.googleSheet != null && b.googleSheet !== "") {
    const g = (typeof b.googleSheet === "string" ? { sheet: b.googleSheet } : b.googleSheet) as Row;
    const sheetId = sheetIdFrom(String(g.sheet ?? g.sheetUrl ?? g.sheetId ?? g.url ?? ""));
    if (!sheetId) return "googleSheet.sheet must be the Google Sheet's link (or its id).";
    const tab = typeof g.tabName === "string" ? g.tabName.trim().slice(0, 100) : "";
    if (/[[\]*?:\\/]/.test(tab)) return "googleSheet.tabName can't contain [ ] * ? : \\ or /.";
    googleSheet = { sheetId, ...(tab ? { tabName: tab } : {}) };
  }
  const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
  return {
    name,
    ...(str(b.description, 1000) ? { description: str(b.description, 1000) } : {}),
    ...(baseFormId ? { baseFormId } : {}),
    fields,
    ...(str(b.submitButtonText, 80) ? { submitButtonText: str(b.submitButtonText, 80) } : {}),
    ...(str(b.successMessage, 1000) ? { successMessage: str(b.successMessage, 1000) } : {}),
    ...(listRaw ? { marketoListId: listRaw } : {}),
    ...(emails.length ? { emailRecipients: emails.slice(0, 20) } : {}),
    ...(googleSheet ? { googleSheet } : {}),
  };
}
