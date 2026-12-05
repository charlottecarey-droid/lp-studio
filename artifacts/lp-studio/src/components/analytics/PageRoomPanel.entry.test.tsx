// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const auth = { perm: true, admin: false };
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ hasPerm: () => auth.perm, user: { isAdmin: auth.admin } }) }));

import { PageRoomPanel } from "./PageRoomPanel";

const detail = {
  isRoom: true,
  isWorkspace: true,
  published: false,
  setup: [{ key: "team", title: "Name your team", why: "", done: false, where: "team" }],
  settings: { allowedDomains: ["sample.example"], slackChannelId: "", sfdcAccountId: "", asanaProjectGid: "" },
  practices: { total: 42, byStage: {}, regions: [] },
  tasks: [],
  members: [{ id: 1, email: "dana@sample.example", status: "allowed", updatedAt: new Date().toISOString() }],
  requests: [],
  uploads: [],
  activity: [],
};

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><PageRoomPanel pageId={101} /></QueryClientProvider>);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => (String(url).endsWith("/partner-rooms/101") ? json(detail) : String(url).endsWith("/plays") ? json({ plays: [] }) : json({}))));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a hub on a page's analytics screen", () => {
  it("is one card that leads to the hub's own page, for people who can open it", async () => {
    auth.perm = true;
    const { container } = show();
    await waitFor(() => expect(container.querySelector("[data-room-compact]")).toBeTruthy());
    expect(screen.getByText("Draft")).toBeTruthy();
    expect(screen.getByText(/1 to do · 42 practices · 1 person has access/)).toBeTruthy();
    expect(container.querySelector("[data-room-open-page]")?.getAttribute("href")).toBe("/sales/partnerships/101");
    expect(container.querySelector('[role="tablist"]')).toBeNull();
  });

  it("stays the full panel for someone who cannot open the hub page", async () => {
    auth.perm = false;
    const { container } = show();
    await waitFor(() => expect(container.querySelector('[role="tablist"]')).toBeTruthy());
    expect(container.querySelector("[data-room-compact]")).toBeNull();
  });
});
