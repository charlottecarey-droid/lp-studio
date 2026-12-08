import { describe, expect, it } from "vitest";
import { fixCountCopy, heroPhotoForGifts, recountGiftBlocks, setGiftOptionsOnPage, SINGLE_GIFT_PICKER_COPY, giftGridCols } from "./gift-copy";

const page = (names: string[]) => [
  { id: "h", type: "gift-hero", props: { headline: "Wishing you a\nwonderful new year.", subheadline: "Choose one of three, tell us where to send it.", ctaText: "See the three gifts", chooseGiftText: "Choose your gift", facts: [{ label: "Three to choose from" }, { label: "No strings attached" }] } },
  { id: "p", type: "gift-picker", props: { kicker: "Choose one", headline: "Three gifts.\nOne is yours.", subheadline: "Pick your favorite.", chooseText: "Choose this one", options: names.map((name) => ({ name })) } },
  { id: "f", type: "gift-form", props: { subheadline: "Three quick steps. We'll confirm once it ships.", giftLabel: "Which gift would you like?", stepOneTitle: "Your pick", nextSteps: ["Pick your gift", "Tell us who you are"], sizeOptions: [] } },
  { id: "n", type: "gift-note", props: { headline: "Three gifts would be too many." } },
];
const props = (blocks: Array<{ id: string; props: Record<string, unknown> }>, id: string) => blocks.find((b) => b.id === id)!.props;
const opts = (names: string[]) => names.map((name) => ({ name }));

describe("fixCountCopy", () => {
  it("re-counts from whatever number the text says now, keeping a leading capital", () => {
    expect(fixCountCopy("Three gifts.\nOne is yours.", 2)).toBe("Two gifts.\nOne is yours.");
    expect(fixCountCopy("Two gifts.\nOne is yours.", 4)).toBe("Four gifts.\nOne is yours.");
    expect(fixCountCopy("Choose one of two", 3)).toBe("Choose one of three");
    expect(fixCountCopy("Four to choose from", 2)).toBe("Two to choose from");
    expect(fixCountCopy("Three quick steps.", 2)).toBe("Three quick steps.");
    expect(fixCountCopy("See the three gifts", 1)).toBe("See your gift");
    expect(fixCountCopy(42, 2)).toBe(42);
  });
});

describe("removing and adding gifts in the builder", () => {
  it("three to two: hero, picker and form say two; the note and step count are left alone", () => {
    const out = setGiftOptionsOnPage(page(["A", "B", "C"]), "p", opts(["A", "B"]));
    expect(props(out, "h")).toMatchObject({ subheadline: "Choose one of two, tell us where to send it.", ctaText: "See the two gifts", facts: [{ label: "Two to choose from" }, { label: "No strings attached" }], headline: "Wishing you a\nwonderful new year." });
    expect(props(out, "p")).toMatchObject({ headline: "Two gifts.\nOne is yours.", kicker: "Choose one" });
    expect(props(out, "f").subheadline).toBe("Three quick steps. We'll confirm once it ships.");
    expect(props(out, "n").headline).toBe("Three gifts would be too many.");
  });
  it("down to one gift features it; back up to two restores the choice wording", () => {
    const one = setGiftOptionsOnPage(page(["A", "B", "C"]), "p", opts(["A"]));
    expect(props(one, "p")).toMatchObject(SINGLE_GIFT_PICKER_COPY);
    expect(props(one, "h")).toMatchObject({ ctaText: "See your gift", chooseGiftText: "See your gift", subheadline: "Choose your gift, tell us where to send it." });
    expect(props(one, "f")).toMatchObject({ giftLabel: "Your gift", stepOneTitle: "Your gift", nextSteps: ["Confirm your gift", "Tell us who you are"] });
    const two = setGiftOptionsOnPage(one, "p", opts(["A", "D"]));
    expect(props(two, "p")).toMatchObject({ kicker: "Choose one", headline: "Two gifts.\nOne is yours.", chooseText: "Choose this one" });
    expect(props(two, "h")).toMatchObject({ ctaText: "See the two gifts", chooseGiftText: "Choose your gift" });
    expect(props(two, "f")).toMatchObject({ giftLabel: "Which gift would you like?", stepOneTitle: "Your pick", nextSteps: ["Pick your gift", "Tell us who you are"] });
  });
  it("same number of gifts (a rename or reorder) changes no wording", () => {
    const before = page(["A", "B", "C"]);
    const out = setGiftOptionsOnPage(before, "p", opts(["A", "B", "Z"]));
    expect(out[0]).toBe(before[0]);
    expect((props(out, "p").options as Array<{ name: string }>).map((o) => o.name)).toEqual(["A", "B", "Z"]);
  });
  it("a library swag gift brings the size picker, without replacing one the form already has", () => {
    const out = setGiftOptionsOnPage(page(["A", "B"]), "p", opts(["A", "B", "Hoodie"]), { sizeOptions: ["S", "M"], sizeLabel: "" });
    expect(props(out, "f")).toMatchObject({ sizeOptions: ["S", "M"], sizeLabel: "Size (if it applies)" });
    const kept = setGiftOptionsOnPage(out, "p", opts(["A", "B", "Hoodie", "Cap"]), { sizeOptions: ["XL"] });
    expect(props(kept, "f").sizeOptions).toEqual(["S", "M"]);
  });
  it("custom wording with no count in it is never touched", () => {
    const custom = [{ id: "p", type: "gift-picker", props: { headline: "Our favourites this year", options: opts(["A", "B", "C"]) } }];
    expect(props(setGiftOptionsOnPage(custom, "p", opts(["A", "B"])), "p").headline).toBe("Our favourites this year");
    expect(recountGiftBlocks(custom, 0)).toBe(custom);
  });
});

describe("the hero's big photo is a gift the page offers", () => {
  const gifts = [{ name: "Windbreaker", imageUrl: "/wind.webp" }, { name: "Hoodie", imageUrl: "/hoodie.webp", imageAlt: "Zip hoodie", fit: "cover" }];
  it("keeps a photo that is one of the gifts, replaces one that is not", () => {
    expect(heroPhotoForGifts(gifts, "/wind.webp")).toBeNull();
    expect(heroPhotoForGifts([gifts[1]], "/wind.webp")).toEqual({ heroImageUrl: "/hoodie.webp", heroImageAlt: "Zip hoodie", heroImageFit: "cover" });
    expect(heroPhotoForGifts([{ name: "No photo" }], "/wind.webp")).toBeNull();
  });
  it("builder: removing the gift in the hero photo swaps the photo; a custom hero photo is left alone", () => {
    const pageWith = (hero: string) => [
      { id: "h", type: "gift-hero", props: { heroImageUrl: hero } },
      { id: "p", type: "gift-picker", props: { options: gifts } },
    ];
    const swapped = setGiftOptionsOnPage(pageWith("/wind.webp"), "p", [gifts[1]]);
    expect(props(swapped, "h")).toMatchObject({ heroImageUrl: "/hoodie.webp", heroImageAlt: "Zip hoodie" });
    const custom = setGiftOptionsOnPage(pageWith("/my-own-photo.webp"), "p", [gifts[1]]);
    expect(props(custom, "h").heroImageUrl).toBe("/my-own-photo.webp");
  });
});

describe("up to eight gifts", () => {
  it("rewrites counts past four", () => {
    expect(fixCountCopy("Pick one of four gifts", 7)).toBe("Pick one of seven gifts");
    expect(fixCountCopy("Eight gifts to choose from", 5)).toBe("Five gifts to choose from");
    expect(fixCountCopy("Choose one of six", 1)).toBe("Choose your gift");
  });
  it("never leaves a lone card on the last row", () => {
    expect(giftGridCols(5)).toContain("lg:grid-cols-3");
    expect(giftGridCols(6)).toContain("lg:grid-cols-3");
    expect(giftGridCols(7)).toContain("lg:grid-cols-4");
    expect(giftGridCols(8)).toContain("lg:grid-cols-4");
  });
});
