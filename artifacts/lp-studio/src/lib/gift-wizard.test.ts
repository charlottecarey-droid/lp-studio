import { describe, expect, it } from "vitest";
import { photoOnPage, setPhotoOnPage, buildLinksCsv, giftEmailTemplate, fillFirstName, FIRST_NAME_TOKEN, LINK_EXPORT_HEADER, planRepSave, allGifts, applyWizardDefaults, changeGiftsOnPage, pickedKeysOnPage, noteOnPage, setNoteOnPage, emailDraftForPage, buildGiftProps, composeSource, fixCountCopy, majorityTier, giftNames, giftSourceLabel, manualRow, parseWizardCsv, wizardCsvTemplate, giftBrandOf, giftTiersFor, GIFT_TIERS } from "./gift-wizard";

const source = {
  "gift-hero": { headline: "Pick the gift", envelopeIntro: false, kicker: "Happy holidays from Dandy", tagFrom: "From your Dandy team" },
  "gift-picker": { options: [{ name: "A" }, { name: "B" }] },
  "gift-form": { source: "holiday-gift", submitText: "Send my gift" },
  "gift-note": { headline: "Thank you for a great year.", signature: "Amanda Seek", repTitle: "Inside AE" },
};

describe("buildGiftProps", () => {
  it("customer + classic keeps the source copy and adds personalisation tokens", () => {
    const out = buildGiftProps(source, { tier: "premium", audience: "customer", layout: "classic", envelope: false });
    expect(out["gift-hero"].headline).toBe("Wishing you a\nwonderful new year.");
    expect(out["gift-hero"].envelopeIntro).toBe(false);
    expect(out["gift-hero"].tagFrom).toBe("From {{rep_first_name|Dandy}}");
    expect(out["gift-note"].signature).toBe("{{rep_name|Your Dandy rep}}");
    expect(out["gift-note"].personalNote).toBe("{{personal_note}}");
    expect(buildGiftProps({ ...source, "gift-hero": { ...source["gift-hero"], secondaryImageUrl: "/a-gift-not-picked.webp", secondaryImageFit: "contain" } }, { tier: "custom", audience: "customer", layout: "classic", envelope: false })["gift-hero"]).toMatchObject({ secondaryImageUrl: "/images/kit/lab-tour-box.webp", secondaryImageFit: "cover" });
    expect(buildGiftProps({ ...source, "gift-note": { ...source["gift-note"], imageUrl: "/someone-else.jpg", imageAlt: "Someone" } }, { tier: "premium", audience: "customer", layout: "classic", envelope: false })["gift-note"]).toMatchObject({ imageUrl: "", imageAlt: "" });
    expect(out["gift-form"].repEmail).toBe("{{rep_email}}");
    expect(out["gift-form"].source).toBe("holiday-gift-customer");
    expect(out["gift-picker"].options).toEqual(source["gift-picker"].options);
    expect(source["gift-note"].signature).toBe("Amanda Seek"); // source untouched
  });
  it("prospect + atelier + envelope", () => {
    const out = buildGiftProps(source, { tier: "swag", audience: "prospect", layout: "atelier", envelope: true });
    expect(out["gift-hero"].headline).toBe("Wishing you a\nwonderful new year.");
    expect(out["gift-hero"].envelopeIntro).toBe(true);
    expect(out["gift-hero"].kicker).toBe("The 2026 holiday collection");
    for (const t of Object.keys(out)) expect(out[t].layout).toBe("atelier");
    expect(out["gift-form"].submitText).toBe("Accept my gift");
    expect(out["gift-form"].source).toBe("holiday-swag-prospect");
    expect(out["gift-note"].headline).toBe("Wishing you a\nwonderful new year.");
  });
  it("every page opens on the same headline: the hero's, and the envelope card's (the note) when there is an envelope", () => {
    const H = "Wishing you a\nwonderful new year.";
    for (const audience of ["customer", "prospect"] as const) for (const layout of ["classic", "atelier"] as const) for (const envelope of [false, true]) {
      const out = buildGiftProps(source, { tier: "mid", audience, layout, envelope });
      expect(out["gift-hero"].headline).toBe(H);
      if (envelope) expect(out["gift-note"].headline).toBe(H);
    }
    expect(buildGiftProps(source, { tier: "mid", audience: "customer", layout: "classic", envelope: false })["gift-note"].headline).toBe("Thank you for a great year.");
    expect(buildGiftProps(source, { tier: "mid", audience: "customer", layout: "atelier", envelope: false })["gift-note"].headline).toBe("Thank you for\na wonderful year.");
  });
  it("labels sources and lists gift names", () => {
    expect(giftSourceLabel("mid", "prospect")).toBe("holiday-gift-mid-prospect");
    expect(giftNames(source)).toEqual(["A", "B"]);
    expect(giftNames(undefined)).toEqual([]);
  });
});

describe("recipient list", () => {
  it("round-trips its own CSV template", () => {
    const { rows, problems } = parseWizardCsv(wizardCsvTemplate());
    expect(problems).toEqual([]);
    expect(rows[0].variables.first_name).toBe("Jordan");
  });
  it("flags rows missing required fields", () => {
    const { rows, problems } = parseWizardCsv("first_name,company\nAda,\nBo,Acme\n");
    expect(rows).toHaveLength(1);
    expect(problems).toEqual(["Row 2: missing company"]);
  });
  it("fills blank rep and note, keeps row overrides", () => {
    const out = applyWizardDefaults(
      [{ slug: "a", variables: { first_name: "A" } }, { slug: "b", variables: { rep_email: "x@y.com", personal_note: "hi" } }],
      "me@y.com", "Thanks!",
    );
    expect(out[0].variables).toMatchObject({ rep_email: "me@y.com", personal_note: "Thanks!" });
    expect(out[1].variables).toMatchObject({ rep_email: "x@y.com", personal_note: "hi" });
  });
  it("builds a manual row slug", () => {
    expect(manualRow({ first_name: "Ada", last_name: "Lovelace", company: "Acme Dental" })?.slug).toBe("ada-lovelace-acme-dental");
    expect(manualRow({ first_name: "Ada" })).toBeNull();
  });
});

describe("pick-your-own gifts", () => {
  const sources = {
    premium: { pageId: 1, title: "P", blocks: { "gift-hero": { subheadline: "Choose your gift", ctaText: "See the options" }, "gift-picker": { headline: "x", options: [{ name: "AirPods" }, { name: "Ray-Bans" }] }, "gift-form": { sizeOptions: [], sizeLabel: "", subheadline: "Three quick steps." } } },
    mid: { pageId: 2, title: "M", blocks: { "gift-hero": { subheadline: "Choose one of three, tell us where to send it", ctaText: "See the three gifts" }, "gift-picker": { headline: "x", options: [{ name: "Yeti" }, { name: "Candy" }, { name: "Bears" }] }, "gift-form": { sizeOptions: [], sizeLabel: "" } } },
    swag: { pageId: 3, title: "S", blocks: { "gift-picker": { options: [{ name: "Jacket" }] }, "gift-form": { sizeOptions: ["S", "M"], sizeLabel: "Size (if it applies)" } } },
  };
  it("lists every gift with a tier key", () => {
    expect(allGifts(sources).map((g) => g.key)).toEqual(["premium::AirPods", "premium::Ray-Bans", "mid::Yeti", "mid::Candy", "mid::Bears", "swag::Jacket"]);
  });
  it("composes the picked gifts onto the base page and fixes count copy", () => {
    const all = allGifts(sources);
    const picked = [all[0], all[2]]; // AirPods + Yeti
    const out = composeSource(sources, picked, "mid");
    expect((out["gift-picker"].options as Array<{ name: string }>).map((o) => o.name)).toEqual(["AirPods", "Yeti"]);
    expect(out["gift-hero"].subheadline).toBe("Choose one of two, tell us where to send it");
    expect(out["gift-hero"].ctaText).toBe("See the two gifts");
    expect(out["gift-form"].sizeOptions).toEqual([]);
    expect(sources.mid.blocks["gift-picker"].options).toHaveLength(3); // source untouched
  });
  it("adds the size select only when a swag gift is picked", () => {
    const all = allGifts(sources);
    const out = composeSource(sources, [all[0], all[5]], "premium");
    expect(out["gift-form"].sizeOptions).toEqual(["S", "M"]);
    expect(out["gift-form"].sizeLabel).toBe("Size (if it applies)");
  });
  it("picks the majority tier as the base and rewrites counts", () => {
    const all = allGifts(sources);
    expect(majorityTier([all[2], all[3], all[0]])).toBe("mid");
    expect(majorityTier([all[0], all[2]])).toBe("premium");
    expect(fixCountCopy("Choose one of three", 1)).toBe("Choose your gift");
    expect(fixCountCopy("Choose one of three", 3)).toBe("Choose one of three");
  });
});

describe("planRepSave", () => {
  const form = { name: "", role: "", email: "Bo@x.com", phone: "", calendar: "", photo: "" };
  const rows = [
    { id: 1, name: "Bo Lee", content: { name: "Bo Lee", email: "bo@x.com", role: "AE", calendlyUrl: "https://cal/bo" } },
    { id: 2, name: "Bo Lee", content: { name: "Bo Lee", email: "BO@x.com ", photo: "/old.jpg" } },
    { id: 3, name: "Other", content: { name: "Other", email: "o@x.com" } },
  ];
  it("updates every record for the email with only the filled fields", () => {
    const plan = planRepSave(rows, { ...form, photo: "/new.jpg" }) as { updates: Array<{ id: number; content: Record<string, unknown> }> };
    expect(plan.updates.map((u) => u.id)).toEqual([1, 2]);
    expect(plan.updates[0].content).toMatchObject({ photo: "/new.jpg", role: "AE", calendlyUrl: "https://cal/bo" });
    expect(plan.updates[1].content.photo).toBe("/new.jpg");
  });
  it("creates a record for a new rep, requiring a name", () => {
    expect(planRepSave(rows, { ...form, email: "new@x.com" })).toEqual({ error: "Enter your name." });
    const plan = planRepSave(rows, { ...form, email: "new@x.com", name: "New Rep", role: "AE", calendar: "https://cp/new" }) as { create: { name: string; content: Record<string, unknown> } };
    expect(plan.create.content).toEqual({ name: "New Rep", role: "AE", chilipiperUrl: "https://cp/new", email: "new@x.com" });
  });
  it("rejects a bad email or an empty update", () => {
    expect(planRepSave(rows, { ...form, email: "nope" })).toEqual({ error: "Enter your work email." });
    expect(planRepSave(rows, form)).toEqual({ error: "Add a headshot or some details to save." });
  });
  it("saves the photo's shape and framing", () => {
    const plan = planRepSave(rows, { ...form, photoShape: "landscape", photoFocus: "40% 20%" }) as { updates: Array<{ content: Record<string, unknown> }> };
    expect(plan.updates[1].content).toMatchObject({ photo: "/old.jpg", photoShape: "landscape", photoFocus: "40% 20%" });
  });
});

describe("photoOnPage / setPhotoOnPage", () => {
  const blocks = [{ type: "gift-hero", props: {} }, { type: "gift-note", props: { repPhotoUrl: "/head.jpg", signature: "Bo", imageUrl: "/x.jpg" } }];
  it("reads the card photo with default framing", () => {
    expect(photoOnPage(blocks)).toEqual({ src: "/head.jpg", alt: "Bo", shape: "portrait", focus: "50% 50%" });
    expect(photoOnPage([{ type: "hero" }])).toBeNull();
  });
  it("keeps the headshot when only the framing changes", () => {
    const out = setPhotoOnPage(blocks, { src: "/head.jpg", shape: "square", focus: "20% 80%" }) as Array<{ props: Record<string, unknown> }>;
    expect(out[1].props).toMatchObject({ repPhotoUrl: "/head.jpg", imageShape: "square", imageFocus: "20% 80%" });
    expect(out[0]).toBe(blocks[0]);
  });
  it("a new picture replaces the headshot", () => {
    const out = setPhotoOnPage(blocks, { src: "/family.jpg", shape: "landscape", focus: "50% 30%" }) as Array<{ props: Record<string, unknown> }>;
    expect(out[1].props).toMatchObject({ repPhotoUrl: "", imageUrl: "/family.jpg", imageShape: "landscape" });
    expect(setPhotoOnPage([{ type: "hero" }], { src: "", shape: "portrait", focus: "" })).toBeNull();
  });
});

describe("a single picked gift", () => {
  const sources = { mid: { pageId: 2, title: "M", blocks: {
    "gift-hero": { headline: "Pick the gift that suits you", subheadline: "Choose one of three, tell us where to send it", ctaText: "See the three gifts" },
    "gift-picker": { headline: "Three gifts.\nOne is yours.", subheadline: "x", options: [{ name: "Yeti" }, { name: "Candy" }, { name: "Bears" }] },
    "gift-form": { subheadline: "y", giftLabel: "Which gift would you like?" },
  } } };
  it("is featured, with no choose-one or 'your gift.' phrasing", () => {
    const picked = allGifts(sources).slice(0, 1);
    const composed = composeSource(sources, picked, "mid");
    for (const audience of ["customer", "prospect"] as const) {
      const out = buildGiftProps(composed, { tier: "custom", audience, layout: "atelier", envelope: false });
      const text = JSON.stringify({ picker: out["gift-picker"], hero: out["gift-hero"] }).toLowerCase();
      expect(text).not.toContain("one is yours");
      expect(text).not.toContain("choose one");
      expect(text).not.toContain("your gift.");
      expect(out["gift-picker"].headline).toBe("A gift,\njust for you.");
      expect(out["gift-picker"].chooseText).toBe("Claim this gift");
      expect(String(out["gift-hero"].subheadline)).not.toMatch(/choose|pick/i);
    }
  });
});

describe("gift email templates", () => {
  it("has different wording for customers and prospects", () => {
    const customer = giftEmailTemplate("customer", { firstName: "Ada", giftCount: 3 });
    const prospect = giftEmailTemplate("prospect", { firstName: "Ada", giftCount: 3 });
    expect(customer.subject).not.toBe(prospect.subject);
    expect(customer.message).toContain("partner this year");
    expect(prospect.message).toContain("no follow-up required");
    for (const t of [customer, prospect]) {
      expect(t.message.startsWith("Hi Ada,\n\n")).toBe(true);
      expect(t.message.endsWith(":")).toBe(true);
      expect(t.message).toContain("Pick the one");
      expect(t.subject + t.message).not.toMatch(/\{\{|—/);
    }
  });
  it("doesn't ask them to pick when there is one gift, and greets a missing name plainly", () => {
    const t = giftEmailTemplate("prospect", { firstName: "", giftCount: 1 });
    expect(t.message.startsWith("Hi there,")).toBe(true);
    expect(t.message).not.toContain("Pick the one");
    expect(giftEmailTemplate("customer", { firstName: "ada@example.com", giftCount: 1 }).message.startsWith("Hi there,")).toBe(true);
  });
});

describe("one message for many recipients", () => {
  it("writes the template with a name token, then fills it per person", () => {
    const t = giftEmailTemplate("customer", { firstName: FIRST_NAME_TOKEN, giftCount: 2 });
    expect(t.message.startsWith("Hi {{first_name}},")).toBe(true);
    expect(fillFirstName(t.message, "Ada Lovelace").startsWith("Hi Ada,")).toBe(true);
    expect(fillFirstName(t.message, "").startsWith("Hi there,")).toBe(true);
    expect(fillFirstName("Hey {{ First_Name }}!", "Sam")).toBe("Hey Sam!");
  });
});

describe("links export", () => {
  const item = { variables: { first_name: "Ada", company: "Acme" }, status: "published", link: "https://x.com/p/abc123", previewImage: "https://x.com/api/storage/objects/uploads/card", linkLabel: "" };
  it("adds the preview image and a pasteable linked-image snippet", () => {
    const csv = buildLinksCsv([item]);
    expect(csv.split("\n")[0]).toBe(LINK_EXPORT_HEADER.join(","));
    expect(csv).toContain("https://x.com/api/storage/objects/uploads/card");
    expect(csv).toContain('<a href=""https://x.com/p/abc123""'); // CSV-escaped quotes
    expect(csv).toContain("Visit your personalized page");
  });
  it("leaves both preview columns blank until the card is ready", () => {
    const csv = buildLinksCsv([{ ...item, previewImage: "" }]);
    expect(csv).not.toContain("<img");
    expect(csv.trim().endsWith("https://x.com/p/abc123,,")).toBe(true);
  });
  it("drops both preview columns when the rep hasn't opted in to the Outreach fields", () => {
    const csv = buildLinksCsv([item], { outreachFields: false });
    expect(csv.split("\n")[0]).toBe("first_name,last_name,company,email,rep_email,status,link");
    expect(csv).not.toContain("<img");
    expect(csv.trim().endsWith("https://x.com/p/abc123")).toBe(true);
  });
});

describe("change gifts on an existing page", () => {
  const tierBlocks = (names: string[], heroImage: string) => ({
    "gift-hero": { headline: "Pick the gift", imageUrl: heroImage },
    "gift-picker": { headline: "Choose one of three.", options: names.map((name) => ({ name })) },
    "gift-form": { submitText: "Send my gift", formId: 4165, sizeOptions: ["S", "M"] },
    "gift-note": { body: "Template note" },
  });
  const sources = { premium: { blocks: tierBlocks(["AirPods", "Ray-Bans"], "/premium.jpg") }, swag: { blocks: tierBlocks(["Hoodie", "Cap"], "/swag.jpg") } };
  const gifts = allGifts(sources);
  // A prospect Atelier page the wizard made for the whole premium set, then personalised for a rep.
  const made = buildGiftProps(composeSource(sources, gifts.filter((g) => g.tier === "premium"), "premium"), { tier: "premium", audience: "prospect", layout: "atelier", envelope: true });
  const page = [
    { id: "h", type: "gift-hero", props: made["gift-hero"] },
    { id: "p", type: "gift-picker", props: made["gift-picker"] },
    { id: "f", type: "gift-form", props: { ...made["gift-form"], sentBy: "Dan MacAdam", repEmail: "dan@dandy.com" } },
    { id: "n", type: "gift-note", props: { ...made["gift-note"], body: "My own words", imageUrl: "/dan.jpg" } },
    { id: "x", type: "dandy-site-footer", props: { a: 1 } },
  ];
  const props = (blocks: unknown[], type: string) => (blocks as Array<{ type: string; props: Record<string, unknown> }>).find((b) => b.type === type)!.props;

  it("reads what the page offers now", () => {
    expect(pickedKeysOnPage(page, gifts)).toEqual(["premium::AirPods", "premium::Ray-Bans"]);
    expect(pickedKeysOnPage([], gifts)).toEqual([]);
  });
  it("swaps the gifts, keeps audience, layout, envelope, rep and note", () => {
    const out = changeGiftsOnPage(page, sources, gifts.filter((g) => g.tier === "swag"), "swag")!;
    expect((props(out, "gift-picker").options as Array<{ name: string }>).map((o) => o.name)).toEqual(["Hoodie", "Cap"]);
    expect(props(out, "gift-hero")).toMatchObject({ imageUrl: "/swag.jpg", layout: "atelier", envelopeIntro: true, headline: "Wishing you a\nwonderful new year." });
    expect(props(out, "gift-form")).toMatchObject({ source: "holiday-swag-prospect", sentBy: "Dan MacAdam", repEmail: "dan@dandy.com", formId: 4165, sizeOptions: ["S", "M"], layout: "atelier" });
    expect(out[3]).toBe(page[3]); // the note is untouched
    expect(out[4]).toBe(page[4]);
    expect(out.map((b) => (b as { id: string }).id)).toEqual(["h", "p", "f", "n", "x"]);
  });
  it("a mixed pick is labelled custom and drops sizes without swag", () => {
    const mixed = changeGiftsOnPage(page, sources, gifts.filter((g) => ["AirPods", "Cap"].includes(g.name)), "premium")!;
    expect(props(mixed, "gift-form").source).toBe("holiday-gift-custom-prospect");
    const one = changeGiftsOnPage(page, sources, gifts.filter((g) => g.name === "AirPods"), "premium")!;
    expect(props(one, "gift-form").sizeOptions).toEqual([]);
    expect(props(one, "gift-picker").chooseText).toBe("Claim this gift");
  });
  it("edit note: a wizard-made page keeps the words in the page's personal_note detail", () => {
    const vars = { first_name: "Gil", personal_note: " Great seeing you in Austin. " };
    expect(noteOnPage(page, vars)).toEqual({ note: "Great seeing you in Austin.", fromVariable: true });
    expect(noteOnPage(page, null)).toEqual({ note: "", fromVariable: true });
    const out = setNoteOnPage(page, vars, "  See you in January.  ")!;
    expect(out).toEqual({ pageVariables: { first_name: "Gil", personal_note: "See you in January." } });
    expect(setNoteOnPage(page, vars, "")!.pageVariables).toEqual({ first_name: "Gil", personal_note: "" });
  });
  it("edit note: a note typed on the card in the builder is changed on the card", () => {
    const typed = page.map((b) => (b.type === "gift-note" ? { ...b, props: { ...b.props, personalNote: "Typed in the builder" } } : b));
    expect(noteOnPage(typed, { personal_note: "ignored" })).toEqual({ note: "Typed in the builder", fromVariable: false });
    const out = setNoteOnPage(typed, {}, "New words")!;
    expect(out.pageVariables).toBeUndefined();
    expect(props(out.blocks!, "gift-note")).toMatchObject({ personalNote: "New words", body: "My own words", imageUrl: "/dan.jpg" });
    expect(out.blocks![0]).toBe(typed[0]);
    expect(setNoteOnPage(typed, {}, "x".repeat(700))!.blocks!.map((b) => (b as { props: { personalNote?: string } }).props.personalNote?.length).filter(Boolean)).toEqual([600]);
  });
  it("send from My gift pages: the email is worded for the page's audience and gift count", () => {
    expect(emailDraftForPage(page, "Gil Smith")).toEqual(giftEmailTemplate("prospect", { firstName: "Gil", giftCount: 2 }));
    const oneGift = changeGiftsOnPage(page, sources, gifts.filter((g) => g.name === "AirPods"), "premium")!;
    expect(emailDraftForPage(oneGift, "").message).toContain("Hi there,");
    expect(emailDraftForPage(oneGift, "").message).toContain("Just tell us where to send it.");
    expect(emailDraftForPage([], "Ana").subject).toBe(giftEmailTemplate("customer", { firstName: "Ana", giftCount: 2 }).subject);
  });
  it("edit note: no note card, nothing to edit", () => {
    expect(noteOnPage([page[4]], {})).toBeNull();
    expect(setNoteOnPage([page[4]], {}, "Hi")).toBeNull();
  });
  it("refuses when nothing is picked or the page has no picker", () => {
    expect(changeGiftsOnPage(page, sources, [], "premium")).toBeNull();
    expect(changeGiftsOnPage([page[4]], sources, gifts, "premium")).toBeNull();
  });
});

describe("wizard: the hero's big photo is one of the picked gifts", () => {
  const tier = (names: string[], hero: string) => ({
    "gift-hero": { headline: "Pick the gift", heroImageUrl: hero },
    "gift-picker": { options: names.map((name) => ({ name, imageUrl: `/${name}.webp` })) },
    "gift-form": {},
  });
  const sources = { swag: { blocks: tier(["Sweater", "Windbreaker", "Hoodie"], "/Windbreaker.webp") }, mid: { blocks: tier(["Trio"], "/Trio.webp") } };
  const gifts = allGifts(sources);
  const pick = (...names: string[]) => gifts.filter((g) => names.includes(g.name));
  it("a single swag gift shows that gift, not the swag page's own hero photo", () => {
    expect(composeSource(sources, pick("Hoodie"), "swag")["gift-hero"]).toMatchObject({ heroImageUrl: "/Hoodie.webp", heroImageAlt: "Hoodie", heroImageFit: "contain" });
  });
  it("keeps the base page's photo when that gift is offered; prefers a base-tier gift otherwise", () => {
    expect(composeSource(sources, pick("Windbreaker", "Hoodie"), "swag")["gift-hero"].heroImageUrl).toBe("/Windbreaker.webp");
    expect(composeSource(sources, pick("Trio", "Hoodie"), "swag")["gift-hero"].heroImageUrl).toBe("/Hoodie.webp");
  });
});

describe("non-Dandy tenants", () => {
  const procore = giftBrandOf({ brandName: "Procore", isDandy: false });
  const dandyish = /dandy|dental|DSO|practice/i;
  const neutralSource = {
    "gift-hero": { headline: "Pick", secondaryImageUrl: "/their-box.webp" },
    "gift-picker": { options: [{ name: "A" }] },
    "gift-form": { source: "holiday-gift" },
    "gift-note": { headline: "Thanks" },
  };

  it("names the tenant, never Dandy, in every audience and layout", () => {
    for (const audience of ["prospect", "customer"] as const) {
      for (const layout of ["classic", "atelier"] as const) {
        const composed = composeSource({ premium: { blocks: neutralSource } }, [{ key: "premium::A", tier: "premium", name: "A", caption: "", imageUrl: "", option: { name: "A" } }], "premium", procore);
        const out = buildGiftProps(composed, { tier: "premium", audience, layout, envelope: true, brand: procore });
        expect(JSON.stringify(out)).not.toMatch(dandyish);
        expect(out["gift-hero"].tagFrom).toBe("From {{rep_first_name|Procore}}");
        expect(out["gift-note"].signature).toBe("{{rep_name|Your Procore rep}}");
        expect(out["gift-hero"].secondaryImageUrl).toBe("/their-box.webp");
        if (layout === "atelier") expect(out["gift-hero"].logoUrlLight).toBe("");
      }
    }
  });

  it("falls back to neutral wording with no brand name, and ignores a brand renamed to Dandy", () => {
    for (const b of [giftBrandOf({ brandName: "", isDandy: false }), giftBrandOf({ brandName: "Dandy", isDandy: false })]) {
      const out = buildGiftProps(neutralSource, { tier: "premium", audience: "prospect", layout: "classic", envelope: false, brand: b });
      expect(JSON.stringify(out)).not.toMatch(dandyish);
      expect(out["gift-hero"].kicker).toBe("A holiday thank-you");
      expect(out["gift-hero"].tagFrom).toBe("From {{rep_first_name|us}}");
    }
  });

  it("tier cards and the upload template carry no Dandy or dental wording", () => {
    expect(JSON.stringify(giftTiersFor(procore))).not.toMatch(dandyish);
    expect(giftTiersFor(giftBrandOf({ isDandy: true }))).toBe(GIFT_TIERS);
    expect(wizardCsvTemplate()).not.toMatch(dandyish);
  });
});
