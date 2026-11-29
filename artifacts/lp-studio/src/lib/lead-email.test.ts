import { describe, expect, it } from "vitest";
import { emailFromFields } from "./lead-email";

describe("emailFromFields", () => {
  it("prefers the email key", () => {
    expect(emailFromFields({ Email: " Pat@Example.com ", workEmail: "x@y.co" })).toBe("pat@example.com");
  });
  it("falls back to email-like keys", () => {
    expect(emailFromFields({ workEmail: "a@b.co" })).toBe("a@b.co");
  });
  it("ignores junk", () => {
    expect(emailFromFields({ email: "nope" })).toBeNull();
    expect(emailFromFields(null)).toBeNull();
  });
});
