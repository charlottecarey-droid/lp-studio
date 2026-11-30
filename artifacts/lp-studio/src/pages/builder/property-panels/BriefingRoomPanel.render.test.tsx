import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/**
 * SSR smoke test for the Briefing Room panel: items are hub-style ROWS with a
 * top-level thumbnail button (details collapsed), the featured section explains
 * the ?featured= URL override, and the JSON editor survives under "Advanced".
 */
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/components/VideoPicker", () => ({ VideoPicker: ({ value }: { value: string }) => createElement("input", { defaultValue: value, "data-video-picker": "" }) }));

import { BRIEFING_ROOM_DEFAULT_PROPS } from "@/lib/briefing-room";
import { BriefingRoomPanel } from "./BriefingRoomPanel";

const render = () => renderToStaticMarkup(createElement(BriefingRoomPanel, { props: BRIEFING_ROOM_DEFAULT_PROPS, onChange: () => {} }));

describe("BriefingRoomPanel", () => {
  it("one row per item with a top-level thumbnail button; details collapsed", () => {
    const html = render();
    expect((html.match(/data-briefing-row/g) ?? []).length).toBe(BRIEFING_ROOM_DEFAULT_PROPS.items.length);
    expect((html.match(/data-thumb-button="add"/g) ?? []).length).toBe(BRIEFING_ROOM_DEFAULT_PROPS.items.length);
    expect(html).not.toContain("data-video-picker");
    expect(html).toContain("Type, files, links &amp; story");
  });

  it("explains the featured URL override and lists collections", () => {
    const html = render();
    expect(html).toContain("?featured=2");
    expect(html).toContain("Customer stories");
    expect(html).toContain("Add collection");
    expect(html).toContain("Advanced: edit as JSON");
  });
});
