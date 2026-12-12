import { motion, useReducedMotion } from "framer-motion";
import { Check, Gift, Loader2, Sparkles } from "lucide-react";
import type { BrandConfig } from "@/lib/brand-config";
import { useAnimInitial, useStaticRender } from "@/lib/reveal-fallback";
import { InlineText } from "@/components/InlineText";
import { INVITE_BODY, INVITE_PILL_CLASS, displayStyle, pillStyle } from "@/lib/invite-theme";
import { GIFT_CSS, GiftKicker, SparkleField, resolveGiftPalette, type GiftPalette } from "./gift/gift-theme";
import { shortFormCopy, useGiftForm, type GiftFormStatus, type GiftFormValues } from "./gift/use-gift-form";
import { cn } from "@/lib/utils";
import { AtelierGiftForm } from "./gift/AtelierGiftForm";
import type { GiftLayout } from "./gift/atelier-theme";

/* ----------------------------------------------------------------------------
 * Gift Form — type "gift-form"
 *
 * The claim form of the holiday gift page, two short steps on a cream card (gift, then shipping):
 * the gift (radio tiles; names come from the gift picker on the same page, or
 * from `options` here; a page with one gift just names it), an optional size,
 * who it is for (one "Sending to" line when the page was made for one person,
 * else name + email), and the shipping address, plus optional suite, phone and delivery notes. A sparkly success state. Posts to the shared /api/lp/leads pipeline with label-keyed
 * fields (so the lead's name/email/company land in their columns) and the
 * page's UTM attribution, so a rep's `?utm_content=<rep>` link tags the lead.
 * -------------------------------------------------------------------------- */

export interface GiftFormBlockProps {
  /** Classic (dark, snow, gold) or Atelier (light luxury retail). */
  layout?: GiftLayout;
  /** Atelier: "Label: value" lines under the selection summary. */
  summaryLines?: string[];
  kicker?: string;
  headline?: string;
  subheadline?: string;
  /** "What happens next" lines beside the card (0–4). */
  nextSteps?: string[];
  /** Gift names. Blank = use the names the gift picker on this page registered. */
  options?: string[];
  giftLabel?: string;
  /** Size choices; blank = no size question. */
  sizeLabel?: string;
  sizeOptions?: string[];
  /** No longer asked for (the form is kept short); kept so saved pages still load. */
  askPhone?: boolean;
  askRole?: boolean;
  askCompany?: boolean;
  companyLabel?: string;
  stepOneTitle?: string;
  stepTwoTitle?: string;
  stepThreeTitle?: string;
  submitText?: string;
  successHeadline?: string;
  successMessage?: string;
  consentText?: string;
  /** Pre-fill step two (e.g. "{{first_name}}" filled per page). Values still containing "{{" are ignored. */
  prefillFirstName?: string;
  prefillLastName?: string;
  prefillEmail?: string;
  prefillCompany?: string;
  /** Saved on the lead as "Sent by" (e.g. "{{rep_name}}"). */
  sentBy?: string;
  /** Saved on the lead as "Rep email" (e.g. "{{rep_email}}"); a library rep at this address is emailed on each submission. */
  repEmail?: string;
  /** Route leads through this global form (lp_forms id): its notifications, CRM sync, Sheets, webhook, follow-up and redirect apply; the gift form keeps its own design. */
  formId?: number;
  /** Who can claim: "one" per page, "many" (a team page shared with several people), or unset = automatic (one when the page is made for a named recipient, several otherwise). */
  claims?: "one" | "many";
  /** Lead source label saved with the lead. */
  source?: string;
  anchorId?: string;
  bgColor?: string;
  accentColor?: string;
  textColor?: string;
}

interface Props {
  props: GiftFormBlockProps;
  brand: BrandConfig;
  pageId?: number;
  variantId?: number;
  onFieldChange?: (updated: GiftFormBlockProps) => void;
}

export const GIFT_FORM_DEFAULT_PROPS: GiftFormBlockProps = {
  kicker: "Claim your gift",
  headline: "Tell us where\nto send it.",
  subheadline: "It takes a minute. We'll confirm once it ships.",
  nextSteps: [],
  options: [],
  giftLabel: "Which gift would you like?",
  sizeLabel: "",
  sizeOptions: [],
  askPhone: true,
  askRole: true,
  askCompany: true,
  companyLabel: "Company",
  stepOneTitle: "Your pick",
  stepTwoTitle: "About you",
  stepThreeTitle: "Where to send it",
  submitText: "Send my gift",
  successHeadline: "It's on its way.",
  successMessage: "Thank you! We'll follow up with tracking once your gift ships.",
  consentText: "We'll only use these details to ship your gift and to follow up about it.",
  source: "holiday-gift",
  anchorId: "redeem",
  layout: "classic",
  summaryLines: ["Delivery: Complimentary", "Arrives: Before the holidays"],
};

type Values = GiftFormValues;
type Status = GiftFormStatus;

export function BlockGiftForm(p: Props) {
  return p.props.layout === "atelier" ? <AtelierGiftForm {...p} /> : <ClassicGiftForm {...p} />;
}

function ClassicGiftForm({ props, brand, pageId, variantId, onFieldChange }: Props) {
  const reduced = useReducedMotion() ?? false;
  const staticRender = useStaticRender();
  const anim = useAnimInitial();
  const pal = resolveGiftPalette(props, brand);
  const isEditor = !!onFieldChange;
  const { options, sizes, askSize, values, errors, status, gift, set, chooseGift, submit, shipped, ordered, allSoldOut, identityKnown, showIdentity, editIdentity, twoStep, step, next, back } = useGiftForm(props, { pageId, variantId, isEditor });
  const subheadline = shortFormCopy(props.subheadline);

  const field = (key: keyof GiftFormBlockProps) =>
    onFieldChange ? (v: string) => onFieldChange({ ...props, [key]: v as GiftFormBlockProps[typeof key] }) : undefined;

  const inputStyle: React.CSSProperties = { background: "#FFFFFF", border: `1px solid ${pal.creamLine}`, color: pal.creamInk, fontFamily: INVITE_BODY };
  const inputCls = "gift-field w-full rounded-xl px-4 py-3 text-[15px] outline-none transition-shadow";
  const labelCls = "mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.22em]";
  const errCls = "mt-1 block text-[12px]";

  const ctl = { values, errors, set, pal, status };

  const giftFields = (
    <div className="flex flex-col gap-4">
      {options.length === 1 ? (
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[15px] font-medium" data-gift-choice={options[0]} data-gift-on="true">
          <span className="text-[10px] font-semibold uppercase tracking-[0.22em]" style={{ color: pal.creamMuted }}>
            <InlineText as="span" value={props.giftLabel || "Your gift"} onUpdate={field("giftLabel")} />
          </span>
          {options[0]}
        </p>
      ) : (
      <fieldset>
        <legend className={labelCls} style={{ color: pal.creamMuted }}>
          <InlineText as="span" value={props.giftLabel || "Which gift would you like?"} onUpdate={field("giftLabel")} />
          <span aria-hidden="true" style={{ color: pal.gold }}> *</span>
        </legend>
        {options.length === 0 ? (
          <p className="rounded-xl px-4 py-3 text-[13px]" style={{ background: "#FFFFFF", color: pal.creamMuted, border: `1px dashed ${pal.creamLine}` }}>
            Add a gift picker above this form, or list the gift names in this block's settings.
          </p>
        ) : (
          <div className={cn("grid gap-3", options.length >= 3 ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
            {options.map((name) => {
              const on = gift === name;
              return (
                <label
                  key={name}
                  data-gift-choice={name}
                  data-gift-on={on ? "true" : "false"}
                  className="relative flex cursor-pointer items-center gap-3 rounded-xl px-4 py-2.5 text-[14px] font-medium transition-shadow"
                  style={{ background: "#FFFFFF", color: pal.creamInk, boxShadow: on ? `0 0 0 2px ${pal.accent}` : `0 0 0 1px ${pal.creamLine}` }}
                >
                  <input type="radio" name="gift" value={name} checked={on} onChange={() => chooseGift(name)} className="sr-only" disabled={isEditor} />
                  <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full" style={{ background: on ? pal.accent : "transparent", color: pal.onAccent, boxShadow: on ? "none" : `inset 0 0 0 1.5px ${pal.creamLine}` }}>
                    {on && <Check className="h-3 w-3" strokeWidth={3} aria-hidden />}
                  </span>
                  <span>{name}</span>
                </label>
              );
            })}
          </div>
        )}
        {errors.gift && <span className={errCls} style={{ color: "#B23B3B" }}>{errors.gift}</span>}
      </fieldset>
      )}
      {askSize && (
        <div>
          <label htmlFor="gift-size" className={labelCls} style={{ color: pal.creamMuted }}>{props.sizeLabel || "Size"}</label>
          <select id="gift-size" name="size" value={values.size ?? ""} onChange={(e) => set("size", e.target.value)} className={inputCls} style={inputStyle} disabled={status === "loading"}>
            <option value="">Choose a size</option>
            {sizes.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
      )}
    </div>
  );

  const fullName = [values.firstName, values.lastName].filter(Boolean).join(" ");
  const detailFields = (
    <div className="flex flex-col gap-4">
      {showIdentity ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <GiftInput {...ctl} id="firstName" label="First name" autoComplete="given-name" placeholder="Jane" required />
            <GiftInput {...ctl} id="lastName" label="Last name" autoComplete="family-name" placeholder="Smith" required />
          </div>
          <GiftInput {...ctl} id="email" label="Email" type="email" autoComplete="email" placeholder="jane@company.com" required />
        </>
      ) : (
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[14px]" data-gift-identity="known" style={{ color: pal.creamInk }}>
          <span className="text-[10px] font-semibold uppercase tracking-[0.22em]" style={{ color: pal.creamMuted }}>Sending to</span>
          <span className="font-medium">{fullName}</span>
          <span style={{ color: pal.creamMuted }}>{values.email}</span>
          <button type="button" onClick={editIdentity} className="text-[13px] underline underline-offset-2" style={{ color: pal.creamMuted }}>Change</button>
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-[1fr_160px]">
        <GiftInput {...ctl} id="address" label="Shipping address" autoComplete="address-line1" placeholder="123 Main St" required />
        <GiftInput {...ctl} id="address2" label="Suite / unit" autoComplete="address-line2" placeholder="Suite 400" />
      </div>
      <div className="grid gap-4 sm:grid-cols-[1fr_96px_128px]">
        <GiftInput {...ctl} id="city" label="City" autoComplete="address-level2" placeholder="Austin" required />
        <GiftInput {...ctl} id="state" label="State" autoComplete="address-level1" placeholder="TX" required />
        <GiftInput {...ctl} id="zip" label="ZIP" autoComplete="postal-code" placeholder="78701" required />
      </div>
      <div className="grid gap-4 sm:grid-cols-[200px_1fr]">
        <GiftInput {...ctl} id="phone" label="Phone" type="tel" autoComplete="tel" placeholder="(555) 000-0000" />
        <GiftInput {...ctl} id="notes" label="Delivery notes" placeholder="Front desk, business hours only, etc." />
      </div>
    </div>
  );

  return (
    <section id={props.anchorId || "redeem"} className="relative overflow-hidden" style={{ background: pal.bg, color: pal.text, fontFamily: INVITE_BODY }}>
      <style>{`${GIFT_CSS} .gift-field::placeholder{color:${pal.creamMuted};opacity:.6} .gift-field:focus{box-shadow:0 0 0 2px ${pal.accent}}`}</style>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ background: `radial-gradient(60% 70% at 85% 100%, ${pal.goldSoft} 0%, transparent 70%)` }} />
      {!reduced && !staticRender && <SparkleField palette={pal} count={5} />}
      <div className="relative mx-auto grid w-full max-w-page grid-cols-1 gap-10 px-6 py-14 lg:grid-cols-12 lg:gap-16 lg:px-10 lg:py-20">
        <div className="flex flex-col gap-6 lg:col-span-5">
          {(props.kicker || isEditor) && <GiftKicker palette={pal} align="left"><InlineText as="span" value={props.kicker ?? ""} onUpdate={field("kicker")} /></GiftKicker>}
          {(props.headline || isEditor) && (
            <h2 className="whitespace-pre-line" style={displayStyle("clamp(2.2rem, 4.4vw, 3.6rem)")}>
              <InlineText as="span" value={props.headline ?? ""} onUpdate={field("headline")} multiline />
            </h2>
          )}
          {(subheadline || isEditor) && (
            <p className="max-w-[44ch] text-[15px] leading-relaxed" style={{ color: pal.muted }}>
              <InlineText as="span" value={subheadline} onUpdate={field("subheadline")} multiline />
            </p>
          )}
        </div>

        <motion.div
          initial={reduced ? false : anim({ opacity: 0, y: 24 })}
          whileInView={reduced ? undefined : { opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-80px" }}
          transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
          className="relative rounded-[26px] p-6 sm:p-8 lg:col-span-7"
          style={{ background: pal.cream, color: pal.creamInk, boxShadow: `0 60px 120px -50px rgba(0,0,0,0.9), 0 0 0 1px ${pal.creamLine}` }}
        >
          {shipped ? (
            <SuccessState palette={pal} headline="Your gift has shipped." message={`It shipped${shipped.date ? ` on ${shipped.date}` : ""}. Watch for a shipping confirmation, and reach out to your rep with any questions.`} gift={shipped.gift || gift} reduced={reduced} />
          ) : ordered ? (
            <SuccessState palette={pal} headline="We have your order." message="Your gift is being prepared. Your rep will follow up with tracking once it ships." gift={ordered.gift || gift} reduced={reduced} />
          ) : allSoldOut ? (
            <SuccessState palette={pal} headline="Every gift has been claimed." message="Thank you for stopping by. Reach out to your rep and they'll take it from here." gift="" reduced={reduced} />
          ) : status === "success" ? (
            <SuccessState palette={pal} headline={props.successHeadline || "It's on its way."} message={props.successMessage || ""} gift={gift} reduced={reduced} />
          ) : (
            <form
              onSubmit={(e) => { if (twoStep && step === 1) { e.preventDefault(); next(); } else void submit(e); }}
              noValidate
              data-gift-form={twoStep ? "two-step" : "short"}
              data-gift-step={step}
              className="flex flex-col gap-5"
            >
              {twoStep && (
                <p className="flex items-center gap-3 text-[10px] font-semibold uppercase tracking-[0.22em]" style={{ color: pal.creamMuted }} aria-live="polite">
                  <span>Step {step} of 2</span>
                  <span aria-hidden="true" className="flex gap-1.5">
                    {[1, 2].map((n) => <span key={n} className="h-1 w-8 rounded-full" style={{ background: n <= step ? pal.accent : pal.creamLine }} />)}
                  </span>
                  <span style={{ color: pal.creamInk }}>{step === 1 ? "Choose your gift" : "Where should we send it?"}</span>
                </p>
              )}

              {step === 1 ? giftFields : (
                <>
                  {twoStep ? (
                    <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[14px]" data-gift-chosen={gift} style={{ color: pal.creamInk }}>
                      <span className="text-[10px] font-semibold uppercase tracking-[0.22em]" style={{ color: pal.creamMuted }}>Your gift</span>
                      <span className="font-medium">{gift || "Not chosen yet"}{askSize && values.size ? `, ${values.size}` : ""}</span>
                      <button type="button" onClick={back} className="text-[13px] underline underline-offset-2" style={{ color: pal.creamMuted }}>Change</button>
                    </p>
                  ) : giftFields}
                  {detailFields}
                </>
              )}

              {status === "error" && (
                <p className="rounded-xl px-4 py-3 text-[13px]" style={{ background: "#FBE9E9", color: "#8A2B2B" }}>Something went wrong sending that. Please try again.</p>
              )}

              {step === 1 ? (
                <button type="submit" data-gift-next="true" className={cn(INVITE_PILL_CLASS, "!min-h-[48px] sm:min-w-[180px] sm:self-end")} style={pillStyle(pal)}>
                  Next: shipping details
                </button>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  {twoStep ? (
                    <button type="button" onClick={back} disabled={status === "loading"} className="text-[14px] underline underline-offset-4 disabled:opacity-60" style={{ color: pal.creamMuted }}>Back</button>
                  ) : <span />}
                  <button type="submit" disabled={status === "loading"} className={cn(INVITE_PILL_CLASS, "!min-h-[48px] disabled:opacity-70 sm:min-w-[180px]")} style={pillStyle(pal)}>
                    {status === "loading" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Gift className="h-4 w-4" aria-hidden />}
                    <InlineText as="span" value={props.submitText || "Send my gift"} onUpdate={field("submitText")} />
                  </button>
                </div>
              )}

              {(props.consentText || isEditor) && (
                <p className="text-[11px] leading-relaxed" style={{ color: pal.creamMuted }}>
                  <InlineText as="span" value={props.consentText ?? ""} onUpdate={field("consentText")} multiline />
                </p>
              )}
            </form>
          )}
        </motion.div>
      </div>
    </section>
  );
}

interface GiftInputProps {
  id: string;
  label: string;
  type?: string;
  autoComplete?: string;
  placeholder?: string;
  required?: boolean;
  values: Values;
  errors: Record<string, string>;
  set: (key: string, v: string) => void;
  pal: GiftPalette;
  status: Status;
}

/** Module-level so React keeps the <input> mounted (and focused) across keystrokes. */
function GiftInput({ id, label, type = "text", autoComplete, placeholder, required, values, errors, set, pal, status }: GiftInputProps) {
  const inputStyle: React.CSSProperties = { background: "#FFFFFF", border: `1px solid ${pal.creamLine}`, color: pal.creamInk, fontFamily: INVITE_BODY };
  return (
    <div>
      <label htmlFor={`gift-${id}`} className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.22em]" style={{ color: pal.creamMuted }}>
        {label}{required && <span aria-hidden="true" style={{ color: pal.gold }}> *</span>}
      </label>
      <input
        id={`gift-${id}`}
        name={id}
        type={type}
        autoComplete={autoComplete}
        placeholder={placeholder}
        required={required}
        disabled={status === "loading"}
        value={values[id] ?? ""}
        onChange={(e) => set(id, e.target.value)}
        className="gift-field w-full rounded-xl px-4 py-3 text-[15px] outline-none transition-shadow"
        style={{ ...inputStyle, ...(errors[id] ? { boxShadow: "0 0 0 2px #D64545" } : null) }}
        aria-invalid={!!errors[id]}
      />
      {errors[id] && <span className="mt-1 block text-[12px]" style={{ color: "#B23B3B" }}>{errors[id]}</span>}
    </div>
  );
}

function SuccessState({ palette, headline, message, gift, reduced }: { palette: GiftPalette; headline: string; message: string; gift: string; reduced: boolean }) {
  return (
    <div className="relative flex flex-col items-center gap-4 py-8 text-center" role="status" data-gift-success="true">
      {!reduced && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          {Array.from({ length: 8 }, (_, i) => (
            <Sparkles key={i} className="gift-sparkle absolute" strokeWidth={1.5} style={{ left: `${(i * 37 + 8) % 92}%`, top: `${(i * 29 + 6) % 80}%`, width: 12 + (i % 3) * 5, height: 12 + (i % 3) * 5, color: palette.gold, animationDelay: `${(i * 0.4) % 2.4}s` }} />
          ))}
        </div>
      )}
      <span className="inline-flex h-16 w-16 items-center justify-center rounded-full" style={{ background: palette.accent, color: palette.onAccent, boxShadow: `0 20px 40px -20px ${palette.accent}` }}>
        <Check className="h-7 w-7" strokeWidth={3} aria-hidden />
      </span>
      <p className="whitespace-pre-line" style={displayStyle("clamp(1.8rem, 3.4vw, 2.6rem)", { color: palette.creamInk })}>{headline}</p>
      {gift && (
        <p className="inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-[13px] font-semibold" style={{ background: palette.bg, color: palette.gold }}>
          <Gift className="h-3.5 w-3.5" aria-hidden /> {gift}
        </p>
      )}
      {message && <p className="max-w-[40ch] text-[15px] leading-relaxed" style={{ color: palette.creamMuted }}>{message}</p>}
    </div>
  );
}
