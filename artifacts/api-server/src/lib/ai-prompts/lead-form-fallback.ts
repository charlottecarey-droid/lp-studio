/**
 * Lead-form fallback (Oct 2026, Charlotte's decision).
 *
 * The dead-link pass (dead-links.ts) resolves every generated CTA to the
 * tenant's defaultCtaUrl, else to the page's form block, else it CLEARS the
 * CTA ("empty beats dead"). A tenant with no default CTA URL, no Chili Piper
 * link and a page with no form therefore shipped a sale page whose every
 * button was hidden — no way to convert at all (the HVAC page).
 *
 * This pass runs right BEFORE the dead-link pass on both page paths: when the
 * tenant has no CTA destination and the page has no form block, it inserts a
 * native lead-capture form ahead of the footer (anchor "get-started"), so the
 * dead-link pass anchors every CTA to it instead of clearing them. Pure,
 * deterministic, fail-open at the call site.
 */
import { FORM_BLOCK_TYPES } from "./dead-links";

export interface LeadFormBrand {
  brandName?: string | null;
  defaultCtaUrl?: string | null;
  chilipiperUrl?: string | null;
}

/** True when CTAs have somewhere real to point without a form. */
export function hasCtaDestination(brand: LeadFormBrand | null | undefined): boolean {
  const real = (v: unknown): boolean => typeof v === "string" && v.trim().length > 0 && v.trim() !== "#";
  return real(brand?.defaultCtaUrl) || real(brand?.chilipiperUrl);
}

export const LEAD_FORM_ANCHOR = "get-started";
export const LEAD_FORM_BLOCK_ID = "block-form-lead-injected";

type Block = { id?: unknown; type?: unknown; props?: unknown; blockSettings?: unknown };

// ── Form copy language (Dec 2026) ───────────────────────────────────────────
//
// The form is injected by code, not written by the model, so it used to be
// English on every page — a French wheel-repair page shipped "Talk to …" /
// "Your name" under French sections. The page copy is the only reliable
// language signal (the model writes in the language of the brief), so we
// detect it from the generated blocks with a stopword count — deterministic,
// no model call — and fall back to English whenever the signal is weak.
export type LeadFormLanguage = "en" | "fr" | "es" | "de" | "it" | "pt" | "nl";

const STOPWORDS: Record<LeadFormLanguage, readonly string[]> = {
  en: ["the", "and", "your", "with", "for", "you", "our", "from", "that", "this", "are", "we", "of", "to", "is"],
  fr: ["le", "les", "des", "vos", "votre", "nos", "notre", "et", "une", "pour", "avec", "sans", "sur", "est", "du", "au", "chez", "dès"],
  es: ["el", "los", "las", "y", "su", "sus", "con", "para", "una", "nuestro", "nuestra", "sin", "del", "más", "tu", "es", "por"],
  de: ["der", "die", "das", "und", "ihr", "ihre", "mit", "für", "ein", "eine", "wir", "unser", "unsere", "ohne", "ist", "von", "zu", "sie"],
  it: ["il", "gli", "e", "con", "per", "una", "nostro", "nostra", "senza", "della", "del", "più", "tuo", "tua", "di", "che", "i"],
  pt: ["os", "as", "e", "com", "para", "uma", "nosso", "nossa", "sem", "do", "da", "mais", "seu", "sua", "em", "você", "não"],
  nl: ["het", "een", "en", "uw", "met", "voor", "onze", "ons", "zonder", "van", "is", "je", "jouw", "wij", "op", "niet"],
};

/** Collect human-readable copy from block props (skips URLs, ids, tokens). */
function collectCopy(value: unknown, out: string[], depth = 0): void {
  if (depth > 6 || out.length > 400) return;
  if (typeof value === "string") {
    const v = value.trim();
    if (v.length >= 8 && /\s/.test(v) && !/^(https?:|\/|#|data:)/i.test(v) && !/[<>{}]/.test(v)) out.push(v);
    return;
  }
  if (Array.isArray(value)) {
    for (const v of value) collectCopy(v, out, depth + 1);
    return;
  }
  if (value && typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) collectCopy(v, out, depth + 1);
  }
}

/** Language of the page's own copy. English unless another language is the
 *  clear winner (enough hits, and clearly ahead of English). */
export function detectCopyLanguage(blocks: ReadonlyArray<{ props?: unknown }>): LeadFormLanguage {
  const copy: string[] = [];
  for (const b of blocks) collectCopy(b?.props, copy);
  const words = copy.join(" ").toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
  if (words.length < 12) return "en";
  const counts = new Map<string, number>();
  for (const w of words) counts.set(w, (counts.get(w) ?? 0) + 1);
  const score = (lang: LeadFormLanguage): number => STOPWORDS[lang].reduce((n, w) => n + (counts.get(w) ?? 0), 0);
  const en = score("en");
  let best: LeadFormLanguage = "en";
  let bestScore = en;
  for (const lang of Object.keys(STOPWORDS) as LeadFormLanguage[]) {
    const sc = score(lang);
    if (sc > bestScore) {
      best = lang;
      bestScore = sc;
    }
  }
  if (best === "en") return "en";
  return bestScore >= 5 && bestScore >= en * 1.5 ? best : "en";
}

interface LeadFormCopy {
  talkTo: (name: string) => string;
  getInTouch: string;
  subheadline: string;
  name: string;
  namePlaceholder: string;
  email: string;
  emailPlaceholder: string;
  phone: string;
  optional: string;
  message: string;
  messagePlaceholder: string;
  submit: string;
  success: string;
}

const LEAD_FORM_COPY: Record<LeadFormLanguage, LeadFormCopy> = {
  en: {
    talkTo: (n) => `Talk to ${n}`,
    getInTouch: "Get in touch",
    subheadline: "Tell us a little about what you need and we'll get back to you within one business day.",
    name: "Name", namePlaceholder: "Your name",
    email: "Email", emailPlaceholder: "you@company.com",
    phone: "Phone", optional: "Optional",
    message: "What can we help with?", messagePlaceholder: "A sentence or two is plenty",
    submit: "Send my request",
    success: "Thanks — we'll be in touch within one business day.",
  },
  fr: {
    talkTo: (n) => `Contactez ${n}`,
    getInTouch: "Contactez-nous",
    subheadline: "Dites-nous en quelques mots ce dont vous avez besoin : nous vous répondons sous un jour ouvré.",
    name: "Nom", namePlaceholder: "Votre nom",
    email: "E-mail", emailPlaceholder: "vous@exemple.fr",
    phone: "Téléphone", optional: "Facultatif",
    message: "Comment pouvons-nous vous aider ?", messagePlaceholder: "Une ou deux phrases suffisent",
    submit: "Envoyer ma demande",
    success: "Merci ! Nous vous recontactons sous un jour ouvré.",
  },
  es: {
    talkTo: (n) => `Contacta con ${n}`,
    getInTouch: "Contáctanos",
    subheadline: "Cuéntanos brevemente qué necesitas y te responderemos en un día hábil.",
    name: "Nombre", namePlaceholder: "Tu nombre",
    email: "Correo electrónico", emailPlaceholder: "tu@ejemplo.com",
    phone: "Teléfono", optional: "Opcional",
    message: "¿En qué podemos ayudarte?", messagePlaceholder: "Con una o dos frases basta",
    submit: "Enviar mi solicitud",
    success: "¡Gracias! Te responderemos en un día hábil.",
  },
  de: {
    talkTo: (n) => `Kontakt zu ${n}`,
    getInTouch: "Kontakt aufnehmen",
    subheadline: "Schreiben Sie uns kurz, was Sie brauchen – wir melden uns innerhalb eines Werktags.",
    name: "Name", namePlaceholder: "Ihr Name",
    email: "E-Mail", emailPlaceholder: "sie@beispiel.de",
    phone: "Telefon", optional: "Optional",
    message: "Wie können wir helfen?", messagePlaceholder: "Ein oder zwei Sätze genügen",
    submit: "Anfrage senden",
    success: "Vielen Dank! Wir melden uns innerhalb eines Werktags.",
  },
  it: {
    talkTo: (n) => `Contatta ${n}`,
    getInTouch: "Contattaci",
    subheadline: "Raccontaci in breve di cosa hai bisogno: ti rispondiamo entro un giorno lavorativo.",
    name: "Nome", namePlaceholder: "Il tuo nome",
    email: "E-mail", emailPlaceholder: "tu@esempio.it",
    phone: "Telefono", optional: "Facoltativo",
    message: "Come possiamo aiutarti?", messagePlaceholder: "Bastano una o due frasi",
    submit: "Invia la richiesta",
    success: "Grazie! Ti ricontattiamo entro un giorno lavorativo.",
  },
  pt: {
    talkTo: (n) => `Fale com ${n}`,
    getInTouch: "Fale conosco",
    subheadline: "Conte-nos em poucas palavras o que você precisa e responderemos em um dia útil.",
    name: "Nome", namePlaceholder: "Seu nome",
    email: "E-mail", emailPlaceholder: "voce@exemplo.com",
    phone: "Telefone", optional: "Opcional",
    message: "Como podemos ajudar?", messagePlaceholder: "Uma ou duas frases bastam",
    submit: "Enviar meu pedido",
    success: "Obrigado! Responderemos em um dia útil.",
  },
  nl: {
    talkTo: (n) => `Neem contact op met ${n}`,
    getInTouch: "Neem contact op",
    subheadline: "Vertel ons kort wat u nodig heeft; we reageren binnen één werkdag.",
    name: "Naam", namePlaceholder: "Uw naam",
    email: "E-mail", emailPlaceholder: "u@voorbeeld.nl",
    phone: "Telefoon", optional: "Optioneel",
    message: "Waarmee kunnen we helpen?", messagePlaceholder: "Eén of twee zinnen is genoeg",
    submit: "Aanvraag versturen",
    success: "Bedankt! We reageren binnen één werkdag.",
  },
};

export function buildLeadCaptureForm(
  brandName: string | null | undefined,
  language: LeadFormLanguage = "en",
): Record<string, unknown> {
  const name = (brandName ?? "").trim();
  const t = LEAD_FORM_COPY[language] ?? LEAD_FORM_COPY.en;
  return {
    id: LEAD_FORM_BLOCK_ID,
    type: "form",
    props: {
      headline: name ? t.talkTo(name) : t.getInTouch,
      subheadline: t.subheadline,
      multiStep: false,
      steps: [
        {
          title: t.getInTouch,
          fields: [
            { id: "name", type: "text", label: t.name, placeholder: t.namePlaceholder, required: true },
            { id: "email", type: "email", label: t.email, placeholder: t.emailPlaceholder, required: true },
            { id: "phone", type: "phone", label: t.phone, placeholder: t.optional, required: false },
            { id: "message", type: "textarea", label: t.message, placeholder: t.messagePlaceholder, required: false },
          ],
        },
      ],
      submitButtonText: t.submit,
      successMessage: t.success,
      redirectUrl: "#",
      backgroundStyle: "light-gray",
    },
    blockSettings: { anchorId: LEAD_FORM_ANCHOR },
  };
}

/**
 * Mutates `blocks` in place. Inserts the fallback form before the first footer
 * (or appends) when: the brand has no CTA destination, the page is not a
 * single self-contained full-page block, and no form-type block exists yet.
 */
export function ensureLeadCaptureForm(
  blocks: Block[],
  opts: { brand: LeadFormBrand | null | undefined; isSingleFullPage?: boolean },
): { injected: boolean; reason: "destination" | "full-page" | "has-form" | "injected" } {
  if (!Array.isArray(blocks)) return { injected: false, reason: "has-form" };
  if (hasCtaDestination(opts.brand)) return { injected: false, reason: "destination" };
  if (opts.isSingleFullPage) return { injected: false, reason: "full-page" };
  if (blocks.some((b) => typeof b?.type === "string" && FORM_BLOCK_TYPES.has(b.type))) {
    return { injected: false, reason: "has-form" };
  }
  const form = buildLeadCaptureForm(opts.brand?.brandName, detectCopyLanguage(blocks));
  const footerIdx = blocks.findIndex((b) => b?.type === "footer");
  if (footerIdx >= 0) blocks.splice(footerIdx, 0, form);
  else blocks.push(form);
  return { injected: true, reason: "injected" };
}
