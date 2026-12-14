// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: auth.user }) }));
vi.mock("@/context/BrandConfigContext", () => ({ useBrandConfig: () => ({ brand: { brandName: "Dandy", isDandy: true } }) }));

import { GiftRequestsSheet } from "./GiftRequestsSheet";

const auth = { user: { isAdmin: true } as { isAdmin: boolean } | null };
const option = (name: string) => ({ name, caption: "", imageUrl: "" });
const source = (pageId: number, names: string[]) => ({ pageId, title: "Source", blocks: { "gift-hero": {}, "gift-picker": { options: names.map(option) }, "gift-form": {}, "gift-note": {} } });
const SOURCES = { premium: source(11, ["AirPods kit", "Meta Ray-Bans"]), mid: source(12, ["Candy Trio", "Yeti Mug"]), swag: source(13, ["Zip Sweater"]) };
const saved = (gifts: string[]) => ({ gifts, savedBy: "admin@dandy.test", savedAt: "2026-12-12T16:55:00.000Z" });
const setupOf = (over: Record<string, unknown> = {}) => ({
  enabled: true, sheetUrl: "https://docs.google.com/spreadsheets/d/abc/edit", tabs: ["Pick existing contacts", "Add new recipients"], defaultTier: "mid",
  perRun: 25, dayLimit: 300, repDayLimit: 100, sendVia: "off", sendPerRun: 25,
  marketo: { listId: "", linkField: "", repNameField: "", repEmailField: "", tierField: "", pageListId: "", claimedListId: "", shippedListId: "", deliveredListId: "", giftField: "", claimedDateField: "", shipDateField: "", deliveredDateField: "" }, marketoConnected: true, shareWith: "svc@lp.test",
  presets: { premium: saved(["AirPods kit", "Meta Ray-Bans"]), mid: saved(["Candy Trio", "Yeti Mug"]), swag: saved(["Zip Sweater"]) },
  lastRun: { at: "2026-12-12T17:49:00.000Z", created: 0, linked: 0, flagged: 0, waiting: 0, problems: [] },
  ...over,
});

let setup = setupOf();
const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];

beforeEach(() => {
  setup = setupOf();
  calls.length = 0;
  auth.user = { isAdmin: true };
  localStorage.clear();
  vi.stubGlobal("confirm", () => true);
  vi.stubGlobal("fetch", async (url: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    if (method !== "GET") calls.push({ url, method, body });
    if (url.endsWith("/gift-sources")) return { ok: true, json: async () => SOURCES };
    const tier = /\/presets\/(\w+)$/.exec(url)?.[1];
    if (tier) setup = { ...setup, presets: { ...setup.presets, [tier]: saved(body.gifts as string[]) } };
    else if (method === "PUT") setup = { ...setup, ...body };
    return { ok: true, json: async () => setup };
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const openPanel = async () => {
  render(<GiftRequestsSheet />);
  fireEvent.click(screen.getByRole("button", { name: /sheet requests/i }));
  await screen.findByText(/On: checking the sheet every 5 minutes/);
};
const tab = (name: string) => { const t = screen.getByRole("tab", { name }); fireEvent.mouseDown(t); fireEvent.click(t); };
const gift = (name: string) => screen.getByLabelText(name) as HTMLInputElement;

describe("Sheet requests panel", () => {
  it("shows nothing to people who aren't workspace admins", () => {
    auth.user = { isAdmin: false };
    const { container } = render(<GiftRequestsSheet />);
    expect(container.innerHTML).toBe("");
  });

  it("opens on a status line and three tabs, with each tier's saved gifts ticked", async () => {
    await openPanel();
    expect(screen.getByText(/Last check .*0 pages made/)).toBeDefined();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Sheet", "Gifts", "Sending"]);
    await waitFor(() => expect(gift("AirPods kit").checked).toBe(true));
    expect(["Meta Ray-Bans", "Candy Trio", "Yeti Mug", "Zip Sweater"].map((n) => gift(n).checked)).toEqual([true, true, true, true]);
    expect(screen.getByText("Everything is saved.")).toBeDefined();
    expect((screen.getByRole("button", { name: "Save gifts" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("unticking a gift saves only that tier, with only the gifts still ticked", async () => {
    await openPanel();
    await waitFor(() => expect(gift("Yeti Mug").checked).toBe(true));
    fireEvent.click(gift("Yeti Mug"));
    expect(screen.getByText("Unsaved changes")).toBeDefined();
    expect(screen.getByText("Will save Mid.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Save gifts" }));
    await screen.findByText("Everything is saved.");
    expect(calls.map((c) => [c.url.replace(/^.*gift-requests/, ""), c.body.templateId, c.body.gifts])).toEqual([["/presets/mid", 12, ["Candy Trio"]]]);
    const picker = (calls[0].body.customer as Record<string, { options?: Array<{ name: string }> }>)["gift-picker"];
    expect(picker.options?.map((o) => o.name)).toEqual(["Candy Trio"]);
    expect(Object.keys(calls[0].body.prospect as object)).toContain("gift-picker");
  });

  it("won't save a tier with no gifts ticked", async () => {
    await openPanel();
    await waitFor(() => expect(gift("Zip Sweater").checked).toBe(true));
    fireEvent.click(gift("Zip Sweater"));
    expect(screen.getByText("Tick at least one Swag gift.")).toBeDefined();
    expect((screen.getByRole("button", { name: "Save gifts" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("a tier that was never saved starts with all its gifts ticked and is offered for saving", async () => {
    setup = setupOf({ presets: { premium: null, mid: saved(["Candy Trio", "Yeti Mug"]), swag: saved(["Zip Sweater"]) } });
    await openPanel();
    await waitFor(() => expect(gift("AirPods kit").checked).toBe(true));
    expect(screen.getByText("Not saved")).toBeDefined();
    expect(screen.getByText("Will save Premium.")).toBeDefined();
  });

  it("changing the look re-saves every tier", async () => {
    await openPanel();
    await waitFor(() => expect(gift("AirPods kit").checked).toBe(true));
    fireEvent.change(screen.getByLabelText("Look"), { target: { value: "atelier" } });
    expect(screen.getByText("Will save Premium, Mid, Swag with the new look.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Save gifts" }));
    await screen.findByText("Everything is saved.");
    expect(calls.map((c) => c.url.replace(/^.*presets\//, ""))).toEqual(["premium", "mid", "swag"]);
  });

  it("the sending tab offers three choices and asks before turning one on", async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    await openPanel();
    tab("Sending");
    const email = await screen.findByRole("button", { name: /Email from LP Studio/ });
    expect(screen.getByRole("button", { name: /Don't send/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(email);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([]);
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: /Push to Marketo/ }));
    await screen.findByText("Marketo list and fields");
    expect(calls.map((c) => c.body)).toEqual([{ sendVia: "marketo" }]);
    expect(screen.getByText(/Nothing is pushed until the list ID and the gift link field are saved/)).toBeDefined();
    // Turning sending off needs no confirmation.
    confirm.mockClear();
    fireEvent.click(screen.getByRole("button", { name: /Don't send/ }));
    await waitFor(() => expect(calls.at(-1)?.body).toEqual({ sendVia: "off" }));
    expect(confirm).not.toHaveBeenCalled();
  });

  it("the sheet tab holds the link, who to share with, and the limits", async () => {
    await openPanel();
    tab("Sheet");
    expect(await screen.findByText("svc@lp.test")).toBeDefined();
    const limits = within(screen.getByText("Daily limits").closest("section")!);
    expect((limits.getByLabelText("Per rep") as HTMLInputElement).value).toBe("100");
    fireEvent.change(limits.getByLabelText("Whole workspace"), { target: { value: "500" } });
    fireEvent.click(limits.getByRole("button", { name: "Save limits" }));
    await waitFor(() => expect(calls.at(-1)?.body).toEqual({ repDayLimit: 100, dayLimit: 500 }));
  });

  it("shows what went wrong on the last check where it can't be missed", async () => {
    setup = setupOf({ lastRun: { at: "2026-12-12T17:49:00.000Z", created: 0, linked: 0, flagged: 0, waiting: 0, problems: ['"Pick existing contacts" tab: row 1 has no "Create page?" column.'] } });
    await openPanel();
    expect(screen.getByText(/row 1 has no "Create page\?" column/)).toBeDefined();
  });
});
