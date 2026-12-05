// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("wouter", () => ({ useRoute: () => [true, { pageId: "101" }] }));
vi.mock("@/lib/room-saved-notes", () => ({ useSavedRoomNotes: () => [], saveRoomNote: vi.fn(), extraFromSaved: vi.fn() }));

import { RoomWorkspacePanel } from "./RoomWorkspacePanel";
import type { RoomWorkspaceBlockProps } from "@/blocks/BlockRoomWorkspace";

const props = { partnerName: "Sample Dental Group", stage: "rollout", onboarding: { steps: [{ key: "s1", title: "Upload your logo", action: "upload" }] } } as unknown as RoomWorkspaceBlockProps;

afterEach(cleanup);

describe("the builder's hub panel", () => {
  it("sends everything about running the hub to the hub's page, and keeps only the kit's files here", () => {
    const { container } = render(<RoomWorkspacePanel props={props} onChange={() => {}} />);
    const link = container.querySelector('[data-room-manage="page"]');
    expect(link?.getAttribute("href")).toBe("/sales/partnerships/101");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect([...container.querySelectorAll("[data-room-manage]")].map((e) => e.getAttribute("data-room-manage"))).toEqual(["page", "kit"]);
  });

  it("shows one part by itself on the hub's page, with a name above each field", () => {
    const onChange = vi.fn();
    const { container } = render(<RoomWorkspacePanel props={props} onChange={onChange} part="checklist" />);
    expect(screen.queryByText("All modules")).toBeNull();
    expect(container.querySelector("[data-room-manage]")).toBeNull();
    fireEvent.click(screen.getByLabelText("Open"));
    for (const label of ["Step", "Why it is needed", "What the customer does", "Button label"]) expect(screen.getByText(label)).toBeTruthy();
    expect(container.querySelectorAll("input[placeholder]:not([placeholder=''])").length).toBe(0);
    fireEvent.change(screen.getByDisplayValue("Upload your logo"), { target: { value: "Upload the logo" } });
    expect(onChange.mock.calls[0][0].onboarding.steps[0].title).toBe("Upload the logo");
  });
});
