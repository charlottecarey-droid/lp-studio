import { describe, expect, it } from "vitest";
import { giftActivityQuery } from "./gift-exchange";

describe("giftActivityQuery", () => {
  it("matches each claim to its page by the page's own id, not the lead's", () => {
    const text = giftActivityQuery(7, 4165).toSQL().sql;
    expect(text).toContain(`l.page_id = "lp_pages"."id"`);
    expect(text).not.toMatch(/l\.page_id = "id"/);
  });
});
