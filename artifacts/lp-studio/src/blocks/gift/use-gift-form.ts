import { useEffect, useState } from "react";
import { usePageContext } from "@/lib/page-context";
import { buildAttributionBody, resolveHiddenValue } from "@/lib/global-form-submission";
import { safeNavigate } from "@/lib/safe-url";
import { fetchGlobalForm, mapToGlobalForm, type PublicGlobalForm } from "./global-form-map";
import type { GiftFormBlockProps } from "../BlockGiftForm";
import { getGiftSelection, isGiftSoldOut, liveFallbackOptions, readGiftFromSearch, selectGift, setGiftFallback, setSoldOut, useGiftSelection, type GiftDetail } from "./gift-selection";

export type GiftFormValues = Record<string, string>;

/** A prefill value, or "" when blank or still an unresolved {{token}} (the builder). */
export function cleanPrefill(v: string | undefined): string {
  const s = (v ?? "").trim();
  return s && !s.includes("{{") ? s : "";
}

export function prefillValues(props: Pick<GiftFormBlockProps, "prefillFirstName" | "prefillLastName" | "prefillEmail" | "prefillCompany">): GiftFormValues {
  const out: GiftFormValues = {};
  const pairs: Array<[string, string | undefined]> = [
    ["firstName", props.prefillFirstName],
    ["lastName", props.prefillLastName],
    ["email", props.prefillEmail],
    ["company", props.prefillCompany],
  ];
  for (const [k, v] of pairs) { const c = cleanPrefill(v); if (c) out[k] = c; }
  return out;
}
export type GiftFormStatus = "idle" | "loading" | "success" | "error";

const REQUIRED = ["gift", "firstName", "lastName", "email", "address", "city", "state", "zip"];

/** Older pages still say "Three quick steps." in the form's intro; the form is two short steps now. */
export function shortFormCopy(s: string | undefined): string {
  return (s ?? "").replace(/\s*three quick steps\.\s*/i, " ").trim();
}

/**
 * State, validation and submission for the gift form (pick the gift, then
 * say where to send it), shared by
 * both layouts (Classic and Atelier) so they capture leads identically:
 * label-keyed fields + UTM attribution POSTed to /api/lp/leads.
 */
export function useGiftForm(props: GiftFormBlockProps, opts: { pageId?: number; variantId?: number; isEditor: boolean }) {
  const ctx = usePageContext();
  const selection = useGiftSelection();
  const { isEditor } = opts;

  const ownOptions = (props.options ?? []).map((o) => o.trim()).filter(Boolean);
  // Gifts the vendor sheet marks sold out can't be picked, so they leave the options.
  const allOptions = ownOptions.length > 0 ? ownOptions : selection.options;
  const ownOptions2 = allOptions.filter((o) => !isGiftSoldOut(selection.soldOut, o));
  const ownAllSoldOut = !isEditor && allOptions.length > 0 && ownOptions2.length === 0;
  // Every gift on the page is gone: offer the server's fallback (same tier, then swag) if there is one.
  const fallbackCards = ownAllSoldOut ? liveFallbackOptions(selection) : [];
  const fallback = fallbackCards.length ? selection.fallback : null;
  const options = fallback ? fallbackCards.map((o) => o.name) : ownOptions2;
  const allSoldOut = ownAllSoldOut && !fallback;
  const details: Record<string, GiftDetail> = fallback
    ? { ...selection.details, ...Object.fromEntries(fallbackCards.map((o) => [o.name, { imageUrl: o.imageUrl, imageAlt: o.imageAlt, caption: o.caption, fit: o.fit }])) }
    : selection.details;
  const sizes = (fallback ? (fallback.kind === "swag" ? fallback.sizeOptions : []) : (props.sizeOptions ?? [])).map((s) => s.trim()).filter(Boolean);
  const askSize = sizes.length > 0;

  const [values, setValues] = useState<GiftFormValues>(() => prefillValues(props));
  // Prefill can arrive after mount (builder edits, hydration): fill only the
  // fields the visitor hasn't typed into.
  const prefillKey = JSON.stringify(prefillValues(props));
  useEffect(() => {
    const pre = JSON.parse(prefillKey) as GiftFormValues;
    setValues((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [k, v] of Object.entries(pre)) if (!next[k]) { next[k] = v; changed = true; }
      return changed ? next : prev;
    });
  }, [prefillKey]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<GiftFormStatus>("idle");

  // Linked global form: load its definition once so the submission can be
  // filed under that form's field labels (see global-form-map.ts).
  const [globalForm, setGlobalForm] = useState<PublicGlobalForm | null>(null);
  useEffect(() => {
    let alive = true;
    if (!props.formId) { setGlobalForm(null); return; }
    fetchGlobalForm(props.formId).then((f) => { if (alive) setGlobalForm(f); });
    return () => { alive = false; };
  }, [props.formId]);

  // Live page + linked form: pull stock (which gifts are sold out) and this
  // page's order status (shipped?) from the vendor sheet. Both fail open.
  const pageIdForStatus = opts.pageId ?? ctx.pageId;
  const [shipped, setShipped] = useState<{ date: string; gift: string } | null>(null);
  // This page already has an order that hasn't shipped yet.
  const [ordered, setOrdered] = useState<{ gift: string } | null>(null);
  useEffect(() => {
    if (isEditor || !props.formId) return;
    let alive = true;
    fetch(`/api/lp/gifts/availability?formId=${props.formId}`)
      .then((r) => (r.ok ? r.json() : { soldOut: [] }))
      .then((d: { soldOut?: string[] }) => { if (alive && Array.isArray(d.soldOut)) setSoldOut(d.soldOut); })
      .catch(() => {});
    if (pageIdForStatus) {
      fetch(`/api/lp/gifts/order-status?formId=${props.formId}&pageId=${pageIdForStatus}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { ordered?: boolean; shipped?: boolean; shipDate?: string; gift?: string } | null) => {
          if (!alive || !d) return;
          if (d.shipped) setShipped({ date: d.shipDate ?? "", gift: d.gift ?? "" });
          else if (d.ordered) setOrdered({ gift: d.gift ?? "" });
        })
        .catch(() => {});
    }
    return () => { alive = false; };
  }, [isEditor, props.formId, pageIdForStatus]);

  // All of the page's gifts are gone: ask the server what else it can offer.
  useEffect(() => {
    if (!ownAllSoldOut || !props.formId || !pageIdForStatus) return;
    let alive = true;
    fetch(`/api/lp/gifts/fallback?formId=${props.formId}&pageId=${pageIdForStatus}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { kind?: "tier" | "swag" | null; note?: string; options?: Array<{ name: string }>; sizeOptions?: string[] } | null) => {
        if (!alive) return;
        setGiftFallback(d?.kind && Array.isArray(d.options) && d.options.length ? { kind: d.kind, note: d.note ?? "", options: d.options, sizeOptions: d.sizeOptions ?? [] } : null);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [ownAllSoldOut, props.formId, pageIdForStatus]);

  // The picker's choice (or a ?gift= deep link) fills the gift; a page with one gift needs no choosing.
  const gift = selection.selected || values.gift || (options.length === 1 ? options[0] : "");
  useEffect(() => {
    if (typeof window === "undefined" || selection.selected || options.length === 0) return;
    const fromUrl = readGiftFromSearch(window.location.search, options);
    if (fromUrl) selectGift(fromUrl);
  }, [options, selection.selected]);

  const set = (key: string, v: string) => {
    setValues((prev) => ({ ...prev, [key]: v }));
    setErrors((prev) => (prev[key] ? { ...prev, [key]: "" } : prev));
  };

  const chooseGift = (name: string) => {
    if (isEditor) return;
    selectGift(name);
    set("gift", name);
  };

  // A page made for one person already knows who they are: show one "Sending to" line
  // instead of the name and email fields, until they ask to change it.
  const pre = prefillValues(props);
  const identityKnown = !!(pre.firstName && pre.lastName && pre.email);
  const [identityOpen, setIdentityOpen] = useState(false);
  const showIdentity = !identityKnown || identityOpen;

  // Two steps: choose the gift (and size), then say where to send it. A page with a
  // single gift and no size has nothing to choose, so it opens straight on the details.
  const twoStep = options.length !== 1 || askSize;
  const [stepNo, setStepNo] = useState<1 | 2>(1);
  const step: 1 | 2 = twoStep ? stepNo : 2;
  const next = () => {
    // The builder can step through without picking, so both steps can be edited.
    if (!isEditor && !gift.trim()) { setErrors({ gift: "Pick one to continue." }); return; }
    setStepNo(2);
  };
  const back = () => setStepNo(1);

  const validate = (): boolean => {
    const found: Record<string, string> = {};
    for (const key of REQUIRED) {
      const v = key === "gift" ? gift : (values[key] ?? "");
      if (!v.trim()) found[key] = key === "gift" ? "Pick one to continue." : "Required";
    }
    if (values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim())) found.email = "Enter a valid email address.";
    if (found.firstName || found.lastName || found.email) setIdentityOpen(true);
    if (found.gift) setStepNo(1);
    setErrors(found);
    return Object.keys(found).length === 0;
  };

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isEditor) return;
    if (!validate()) return;
    setStatus("loading");
    const pid = opts.pageId ?? ctx.pageId;
    const nativeFields: Record<string, string> = {
      Gift: gift,
      ...(askSize ? { Size: values.size ?? "" } : {}),
      "First name": values.firstName ?? "",
      "Last name": values.lastName ?? "",
      Email: values.email ?? "",
      // Not asked for any more; the keys stay so the order sheet's columns keep lining up.
      [props.companyLabel || "Company"]: values.company ?? "",
      Role: "",
      Phone: values.phone ?? "",
      "Shipping address": values.address ?? "",
      "Suite / unit": values.address2 ?? "",
      City: values.city ?? "",
      State: values.state ?? "",
      ZIP: values.zip ?? "",
      "Delivery notes": values.notes ?? "",
      Campaign: resolveHiddenValue("{{utm_campaign}}"),
      Rep: resolveHiddenValue("{{utm_content}}"),
      "Sent by": cleanPrefill(props.sentBy),
      "Rep email": cleanPrefill(props.repEmail),
      Source: props.source || "holiday-gift",
      // The server re-decides this at submit; it's here so the sheet row says why the gift differs.
      ...(fallback ? { Fallback: fallback.kind } : {}),
    };
    const fields = props.formId
      ? mapToGlobalForm(globalForm?.steps, { firstName: values.firstName, lastName: values.lastName, email: values.email, company: values.company, role: values.role, phone: values.phone, address: values.address, address2: values.address2, city: values.city, state: values.state, zip: values.zip, notes: values.notes, gift, size: values.size }, nativeFields)
      : nativeFields;
    try {
      if (pid) {
        const body: Record<string, unknown> = { pageId: pid, variantId: opts.variantId ?? ctx.variantId, fields, ...buildAttributionBody() };
        if (props.formId) body.formId = props.formId;
        const resp = await fetch("/api/lp/leads", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (resp.status === 409) {
          // The server re-checked the order sheet: this page already ordered, or
          // the gift sold out since the page loaded.
          const info = (await resp.json().catch(() => ({}))) as { error?: string; gift?: string };
          if (info.error === "already_ordered") { setOrdered({ gift: info.gift ?? gift }); setStatus("idle"); return; }
          if (info.error === "gift_sold_out") {
            setSoldOut([...getGiftSelection().soldOut, info.gift ?? gift]);
            setErrors({ gift: "That gift was just claimed. Please pick another." });
            setStepNo(1);
            setStatus("idle");
            return;
          }
        }
        if (!resp.ok) throw new Error("submit failed");
      }
      setStatus("success");
      // The global form's redirect (if any) wins after a short beat on the success state.
      const redirect = globalForm?.redirectUrl?.trim();
      if (props.formId && redirect) window.setTimeout(() => safeNavigate(redirect), 1500);
    } catch {
      setStatus("error");
    }
  };

  return { options, details, sizes, askSize, values, errors, status, gift, set, chooseGift, submit, shipped, ordered, allSoldOut, identityKnown, showIdentity, editIdentity: () => setIdentityOpen(true), twoStep, step, next, back };
}
