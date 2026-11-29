import { describe, expect, it } from "vitest";
import { chiliPiperLinkFromClick } from "./BlockCustomSchema";

const link = (href: string) => ({ closest: () => ({ getAttribute: () => href }) }) as unknown as EventTarget;
const click = (target: EventTarget | null, extra: Partial<Parameters<typeof chiliPiperLinkFromClick>[0]> = {}) =>
  chiliPiperLinkFromClick({ target, button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false, ...extra });

describe("custom-schema booking links", () => {
  it("opens the scheduler for a Chili Piper link", () => {
    expect(click(link("https://meetdandy.chilipiper.com/round-robin/x"))).toBe("https://meetdandy.chilipiper.com/round-robin/x");
  });
  it("leaves other links alone", () => {
    expect(click(link("https://www.meetdandy.com/"))).toBeNull();
    expect(click(link("http://meetdandy.chilipiper.com/x"))).toBeNull();
    expect(click(link("https://chilipiper.com.evil.example/x"))).toBeNull();
  });
  it("respects new-tab clicks", () => {
    expect(click(link("https://meetdandy.chilipiper.com/x"), { metaKey: true })).toBeNull();
    expect(click(link("https://meetdandy.chilipiper.com/x"), { button: 1 })).toBeNull();
  });
});
