// @vitest-environment jsdom
/**
 * Private pages in the Pages list. The server is what keeps a private page
 * away from non-admins (pages.private.integration.test.ts); these tests pin
 * the list's side of it:
 *
 *   - the bulk bar offers "Mark private" / "Make visible" only when the
 *     gallery hands it the admin-only handler, and each sends the right flag
 *   - the row menu offers the opposite of the page's current state, again
 *     only for admins
 *   - a private page shows a "Private" badge; a visible one doesn't
 *   - the private / not private filter appears only for admins
 *   - one request carries every selected page id
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { BulkActionBar } from "./bulk-action-bar";
import { PageActionsMenu } from "./page-actions-menu";
import { FiltersBar } from "./filters-bar";
import { PageRow } from "./page-row";
import { setPagesPrivate } from "./api";
import { DEFAULT_COLUMN_VISIBILITY, type Page } from "./types";

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ domainContext: { micrositeDomain: null }, user: { tenantHost: null } }),
}));
vi.mock("wouter", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));

function makePage(overrides: Partial<Page> = {}): Page {
  return {
    id: 7,
    title: "Partner map draft",
    slug: "partner-map-draft",
    blocks: [],
    status: "draft",
    createdAt: "2026-12-01",
    updatedAt: "2026-12-01",
    ...overrides,
  } as Page;
}

const noop = () => {};
const menuProps = {
  cloningPageId: null,
  onClone: noop, onRewriteCopy: noop, onAbTest: noop, onLinks: noop, onShare: noop, onDelete: noop,
  onTemplateSaved: noop,
};

beforeEach(() => cleanup());
afterEach(() => vi.unstubAllGlobals());

describe("bulk action bar", () => {
  it("has no privacy actions for a non-admin", () => {
    render(<BulkActionBar count={3} onClear={noop} onDelete={noop} deleting={false} />);
    expect(screen.getByText("3 pages selected")).toBeTruthy();
    expect(screen.queryByText("Mark private")).toBeNull();
    expect(screen.queryByText("Make visible")).toBeNull();
  });

  it("offers Mark private and Make visible to an admin", () => {
    const onSetPrivate = vi.fn();
    render(<BulkActionBar count={2} onClear={noop} onDelete={noop} deleting={false} onSetPrivate={onSetPrivate} />);
    fireEvent.click(screen.getByText("Mark private"));
    expect(onSetPrivate).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByText("Make visible"));
    expect(onSetPrivate).toHaveBeenLastCalledWith(false);
  });

  it("locks every action while a privacy change is in flight", () => {
    render(<BulkActionBar count={2} onClear={noop} onDelete={noop} deleting={false} onSetPrivate={noop} privacyBusy="private" />);
    for (const label of ["Mark private", "Make visible", "Delete 2"]) {
      expect((screen.getByText(label).closest("button") as HTMLButtonElement).disabled).toBe(true);
    }
  });
});

describe("row menu", () => {
  const open = () => fireEvent.click(screen.getByTitle("More actions"));

  it("has no privacy item for a non-admin", () => {
    render(<PageActionsMenu page={makePage()} {...menuProps} />);
    open();
    expect(screen.getByText("Duplicate")).toBeTruthy();
    expect(screen.queryByText("Make private")).toBeNull();
    expect(screen.queryByText("Make visible")).toBeNull();
  });

  it("offers Make private on a visible page", () => {
    const onSetPrivate = vi.fn();
    render(<PageActionsMenu page={makePage()} {...menuProps} onSetPrivate={onSetPrivate} />);
    open();
    fireEvent.click(screen.getByText("Make private"));
    expect(onSetPrivate).toHaveBeenCalledWith(true);
  });

  it("offers Make visible on a private page", () => {
    const onSetPrivate = vi.fn();
    render(<PageActionsMenu page={makePage({ isPrivate: true })} {...menuProps} onSetPrivate={onSetPrivate} />);
    open();
    expect(screen.queryByText("Make private")).toBeNull();
    fireEvent.click(screen.getByText("Make visible"));
    expect(onSetPrivate).toHaveBeenCalledWith(false);
  });
});

describe("page row", () => {
  const rowProps = {
    isAdmin: true,
    columnVisibility: DEFAULT_COLUMN_VISIBILITY,
    gridTemplate: "28px 1fr 100px 80px 80px 100px 120px",
    micrositeDomain: null,
    isRunning: false,
    perf: undefined,
    commentCount: 0,
    selected: false,
    onToggleSelect: noop,
    ...menuProps,
  };

  it("shows a Private badge on a private page", () => {
    render(<PageRow page={makePage({ isPrivate: true })} {...rowProps} />);
    expect(screen.getAllByTestId("page-private-badge").length).toBeGreaterThan(0);
  });

  it("shows no badge on a visible page", () => {
    render(<PageRow page={makePage()} {...rowProps} />);
    expect(screen.queryByTestId("page-private-badge")).toBeNull();
  });
});

describe("filters bar", () => {
  const base = {
    filterStatus: "All" as const, setFilterStatus: noop,
    sortBy: "recent" as const, setSortBy: noop,
    searchQuery: "", setSearchQuery: noop,
    showMine: false, segments: [], segmentFilterId: "", setSegmentFilterId: noop,
  };

  it("hides the visibility filter from a non-admin", () => {
    render(<FiltersBar {...base} />);
    expect(screen.queryByLabelText("Visibility")).toBeNull();
  });

  it("lets an admin filter to private or not private", () => {
    const setPrivacyFilter = vi.fn();
    render(<FiltersBar {...base} privacyFilter="all" setPrivacyFilter={setPrivacyFilter} />);
    fireEvent.change(screen.getByLabelText("Visibility"), { target: { value: "private" } });
    expect(setPrivacyFilter).toHaveBeenCalledWith("private");
  });
});

describe("setPagesPrivate", () => {
  it("sends every selected page in one request and returns what changed", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ isPrivate: true, updated: [1, 2], skipped: [3] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await setPagesPrivate([1, 2, 3], true)).toEqual([1, 2]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/lp/pages/privacy");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ pageIds: [1, 2, 3], isPrivate: true });
  });

  it("surfaces the server's refusal", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Only workspace admins can make pages private." }), { status: 403 })));
    await expect(setPagesPrivate([1], true)).rejects.toThrow("Only workspace admins can make pages private.");
  });
});
