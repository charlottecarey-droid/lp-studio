const EMAIL_RE = /^[^\s@<>"']{1,64}@[^\s@<>"']{1,190}\.[a-z]{2,}$/i;

/**
 * The submitter's email from a form's submitted fields: the `email` key
 * first, then any other key named like an email field. Lower-cased, or null.
 */
export function emailFromFields(fields: Record<string, unknown> | null | undefined): string | null {
  if (!fields) return null;
  const keys = Object.keys(fields);
  const ordered = [...keys.filter((k) => k.toLowerCase() === "email"), ...keys.filter((k) => k.toLowerCase() !== "email" && /e-?mail/i.test(k))];
  for (const k of ordered) {
    const v = fields[k];
    if (typeof v === "string" && EMAIL_RE.test(v.trim())) return v.trim().toLowerCase();
  }
  return null;
}
