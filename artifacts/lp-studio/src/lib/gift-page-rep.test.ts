import { describe, expect, it } from "vitest";
import { pageRepOf, repPropsFor, setGiftRepOnPage } from "./gift-page-rep";

const dan = { name: "Dan M", content: { name: "Dan Macadam", role: "Enterprise AE", email: " dan@dandy.test ", photo: "/dan.jpg", photoShape: "portrait", chilipiperUrl: "https://cal.test/dan" } };
const page = () => [
  { id: "h", type: "gift-hero", props: { headline: "Hi" } },
  { id: "n", type: "gift-note", props: { signature: "Your Dandy Team", calendarUrl: "https://cal.test/team", body: "Thanks" } },
  { id: "f", type: "gift-form", props: { formId: 4165, claims: "many" } },
];

describe("picking a rep for a gift page", () => {
  it("fills the note visitors see and the form orders are saved from", () => {
    const out = setGiftRepOnPage(page(), dan);
    expect(out[1].props).toMatchObject({ signature: "Dan Macadam", repTitle: "Enterprise AE", repPhotoUrl: "/dan.jpg", calendarUrl: "https://cal.test/dan", body: "Thanks" });
    expect(out[2].props).toEqual({ formId: 4165, claims: "many", sentBy: "Dan Macadam", repEmail: "dan@dandy.test" });
  });
  it("leaves other blocks, and who can claim, alone", () => {
    const before = page();
    const out = setGiftRepOnPage(before, dan);
    expect(out[0]).toBe(before[0]);
    expect((out[2].props as { claims: string }).claims).toBe("many");
  });
  it("a rep with no booking link keeps the note's link, and one with no photo clears the old headshot", () => {
    const patch = repPropsFor("gift-note", { name: "Extra gifts", content: { email: "extra@dandy.test" } }, { calendarUrl: "https://cal.test/team", repPhotoUrl: "/dan.jpg" });
    expect(patch).toEqual({ signature: "Extra gifts", repTitle: "", repPhotoUrl: "", calendarUrl: "https://cal.test/team" });
  });
  it("uses the older calendar field when that's where the link is", () => {
    expect(repPropsFor("gift-note", { name: "Jo", content: { calendlyUrl: " https://cal.test/jo " } }).calendarUrl).toBe("https://cal.test/jo");
  });
});

describe("who the page's rep is", () => {
  it("reads the rep from the form and the note", () => {
    expect(pageRepOf(setGiftRepOnPage(page(), dan))).toEqual({ name: "Dan Macadam", email: "dan@dandy.test", shownAs: "Dan Macadam", faceOnly: false, mismatch: false });
  });
  it("flags a face on the note with no rep on the orders", () => {
    const blocks = page();
    blocks[1].props = { ...blocks[1].props, signature: "Dan Macadam", repPhotoUrl: "/dan.jpg" };
    expect(pageRepOf(blocks)).toMatchObject({ email: "", faceOnly: true });
  });
  it("flags the note and the form naming different people, but not template tokens", () => {
    const blocks = setGiftRepOnPage(page(), dan);
    blocks[2].props = { ...blocks[2].props, sentBy: "Extra gifts", repEmail: "extra@dandy.test" };
    expect(pageRepOf(blocks).mismatch).toBe(true);
    blocks[2].props = { ...blocks[2].props, sentBy: "{{rep_name}}", repEmail: "{{rep_email}}" };
    expect(pageRepOf(blocks)).toMatchObject({ mismatch: false, faceOnly: false });
  });
  it("a plain team page has no rep and nothing to flag", () => {
    expect(pageRepOf(page())).toEqual({ name: "", email: "", shownAs: "Your Dandy Team", faceOnly: false, mismatch: false });
  });
});
