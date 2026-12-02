import { useQuery } from "@tanstack/react-query";
import { API_BASE, type CreatePageData, type Page, type Test } from "./types";

export async function fetchPages(): Promise<Page[]> {
  const res = await fetch(`${API_BASE}/lp/pages`);
  if (!res.ok) throw new Error("Failed to fetch pages");
  return res.json() as Promise<Page[]>;
}

export function useRunningTests() {
  return useQuery<Test[]>({
    queryKey: ["lp-tests-running"],
    queryFn: async () => {
      const res = await fetch(`${API_BASE}/lp/tests`);
      if (!res.ok) throw new Error("Failed to fetch tests");
      const all: Test[] = await res.json();
      return all.filter(t => t.status === "running");
    },
  });
}

export function useCommentSummary() {
  return useQuery<{ pageId: number; unresolvedCount: number }[]>({
    queryKey: ["lp-comment-summary"],
    queryFn: async () => {
      const res = await fetch(`${API_BASE}/lp/comments/summary`);
      if (!res.ok) return [];
      return res.json();
    },
    refetchInterval: 30_000,
    staleTime: 10_000,
  });
}

export async function createPage(data: CreatePageData) {
  const res = await fetch(`${API_BASE}/lp/pages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "Failed to create page" }));
    throw new Error(err.error ?? "Failed to create page");
  }
  return res.json();
}

// Clone an existing page/template (including any cross-tenant global template)
// into the caller's tenant. Used by the marketing homepage handoff when a
// featured card points at a DB-backed global template (`global:<id>`).
export async function clonePage(pageId: number): Promise<{ id: number }> {
  const res = await fetch(`${API_BASE}/lp/pages/${pageId}/clone`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "Failed to clone page" }));
    throw new Error(err.error ?? "Failed to clone page");
  }
  return res.json();
}

/**
 * Mark pages private (admins only see them) or visible again, in one request.
 * Admin-only on the server. Resolves with the ids that were actually changed.
 */
export async function setPagesPrivate(pageIds: number[], isPrivate: boolean): Promise<number[]> {
  const res = await fetch(`${API_BASE}/lp/pages/privacy`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pageIds, isPrivate }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "Couldn't update those pages" }));
    throw new Error((err as { error?: string }).error ?? "Couldn't update those pages");
  }
  const data = await res.json() as { updated?: number[] };
  return Array.isArray(data.updated) ? data.updated : [];
}

export async function deletePage(id: number) {
  await fetch(`${API_BASE}/lp/pages/${id}`, { method: "DELETE" });
}
