import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, Loader2, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** What the merge screen needs to know about an account. */
export interface MergeCandidate {
  id: number;
  name: string;
  displayName: string | null;
  domain: string | null;
  owner: string | null;
  salesforceId: string | null;
  contactCount?: number;
}

const label = (a: MergeCandidate) => a.displayName ?? a.name;
const sfKey = (id: string | null) => (id ?? "").trim().slice(0, 15);

/** Same order the server uses: Salesforce-linked first, then most contacts. */
export function suggestPrimary(accounts: MergeCandidate[]): number | null {
  if (accounts.length === 0) return null;
  return [...accounts].sort((a, b) =>
    Number(Boolean(b.salesforceId)) - Number(Boolean(a.salesforceId)) ||
    (b.contactCount ?? 0) - (a.contactCount ?? 0) ||
    a.id - b.id,
  )[0].id;
}

/**
 * Merge two or more accounts into one.
 *
 * Opened with the accounts already chosen (from the list or a duplicate
 * suggestion), or with one account and `pickFrom` set, in which case the rep
 * searches for the others here.
 */
export function AccountMergeDialog({
  open, onOpenChange, accounts: initial, pickFrom, suggestedPrimaryId, onMerged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accounts: MergeCandidate[];
  /** When given, more accounts can be added from this list. */
  pickFrom?: MergeCandidate[];
  suggestedPrimaryId?: number | null;
  onMerged: (result: { account: MergeCandidate & Record<string, unknown>; merged: number; moved: { contacts: number; pages: number } }) => void;
}) {
  const [accounts, setAccounts] = useState<MergeCandidate[]>(initial);
  const [primaryId, setPrimaryId] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [merging, setMerging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setAccounts(initial);
    setPrimaryId(suggestedPrimaryId ?? suggestPrimary(initial));
    setQuery(""); setError(null);
    // Reset only when the dialog opens; `initial` is a fresh array each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!pickFrom || q.length < 2) return [];
    const chosen = new Set(accounts.map((a) => a.id));
    return pickFrom
      .filter((a) => !chosen.has(a.id))
      .filter((a) => `${a.name} ${a.displayName ?? ""} ${a.domain ?? ""}`.toLowerCase().includes(q))
      .slice(0, 6);
  }, [query, pickFrom, accounts]);

  const primary = accounts.find((a) => a.id === primaryId) ?? null;
  const others = accounts.filter((a) => a.id !== primaryId);
  const movingContacts = others.reduce((n, a) => n + (a.contactCount ?? 0), 0);
  const sfIds = new Set(accounts.map((a) => sfKey(a.salesforceId)).filter(Boolean));
  const ready = primary !== null && others.length > 0;

  function add(a: MergeCandidate) {
    const next = [...accounts, a];
    setAccounts(next);
    // Re-suggest only while the rep hasn't had a real choice to make yet.
    if (accounts.length < 2) setPrimaryId(suggestPrimary(next));
    setQuery("");
  }

  function remove(id: number) {
    const next = accounts.filter((a) => a.id !== id);
    setAccounts(next);
    if (id === primaryId) setPrimaryId(suggestPrimary(next));
  }

  async function merge() {
    if (!primary || others.length === 0) return;
    setMerging(true); setError(null);
    try {
      const res = await fetch(`/api/sales/accounts/merge`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ primaryId: primary.id, mergeIds: others.map((a) => a.id) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error ?? "Couldn't merge. Nothing was changed."); return; }
      onMerged(data);
      onOpenChange(false);
    } catch {
      setError("Couldn't merge. Check your connection and try again.");
    } finally {
      setMerging(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!merging) onOpenChange(o); }}>
      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Merge accounts</DialogTitle>
          <DialogDescription>
            Choose the account to keep. Contacts, pages, activity and campaigns from the others move onto it, then the others are removed.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-2" role="radiogroup" aria-label="Account to keep">
          {accounts.map((a) => {
            const kept = a.id === primaryId;
            return (
              <div
                key={a.id}
                role="radio"
                aria-checked={kept}
                tabIndex={0}
                onClick={() => setPrimaryId(a.id)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setPrimaryId(a.id); } }}
                className={`flex items-center gap-3 rounded-xl border px-3.5 py-3 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  kept ? "border-primary bg-primary/5" : "border-border/60 hover:border-border"
                }`}
              >
                <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${kept ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40"}`}>
                  {kept && <Check className="h-3 w-3" />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-foreground truncate">{label(a)}</span>
                    <span className={`text-[10px] font-bold uppercase tracking-wider ${kept ? "text-primary" : "text-muted-foreground"}`}>
                      {kept ? "Keep" : "Merge in"}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground truncate">
                    {[
                      a.displayName && a.displayName !== a.name ? a.name : null,
                      a.domain,
                      a.owner,
                      `${a.contactCount ?? 0} contact${(a.contactCount ?? 0) === 1 ? "" : "s"}`,
                      a.salesforceId ? "In Salesforce" : "Not in Salesforce",
                    ].filter(Boolean).join(" · ")}
                  </p>
                </div>
                {pickFrom && accounts.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); remove(a.id); }}
                    className="shrink-0 rounded-md p-1 text-muted-foreground hover:text-foreground hover:bg-muted"
                    aria-label={`Leave ${label(a)} out`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {pickFrom && (
          <div>
            <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={accounts.length < 2 ? "Find the account to merge with…" : "Add another account…"}
              className="pl-9 h-9"
              autoFocus={accounts.length < 2}
            />
            </div>
            {query.trim().length >= 2 && (
              <div className="mt-1.5 rounded-xl border border-border/60 bg-card overflow-hidden">
                {matches.length === 0 ? (
                  <p className="px-3.5 py-2.5 text-xs text-muted-foreground">No other accounts match "{query.trim()}".</p>
                ) : matches.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => add(a)}
                    className="flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left hover:bg-muted/60"
                  >
                    <span className="min-w-0">
                      <span className="block text-sm text-foreground truncate">{label(a)}</span>
                      <span className="block text-xs text-muted-foreground truncate">
                        {[a.domain, a.owner, `${a.contactCount ?? 0} contacts`].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span className="text-xs font-medium text-primary shrink-0">Add</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {ready && (
          <div className="rounded-xl bg-muted/40 px-3.5 py-3 text-sm text-foreground">
            <p>
              <strong>{label(primary)}</strong> keeps its own details and gains{" "}
              {movingContacts} contact{movingContacts === 1 ? "" : "s"}, plus any pages and activity, from{" "}
              {others.length === 1 ? <strong>{label(others[0])}</strong> : `${others.length} accounts`}.
              Details it's missing are filled in from {others.length === 1 ? "the other account" : "the others"}.
            </p>
            <p className="mt-1.5 text-xs text-muted-foreground">
              The same person on both accounts stays as two contacts. Merging can't be undone.
            </p>
          </div>
        )}

        {ready && sfIds.size > 1 && (
          <div className="flex gap-2.5 rounded-xl border border-amber-300/60 bg-amber-50 px-3.5 py-3 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-900/20 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <p>
              These are separate accounts in Salesforce. Only the kept account's Salesforce link survives, so the next Salesforce sync or import will bring the other one back unless they're also merged in Salesforce.
            </p>
          </div>
        )}

        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={merging}>Cancel</Button>
          <Button variant="brand" onClick={() => void merge()} disabled={!ready || merging}>
            {merging && <Loader2 className="w-4 h-4 animate-spin" />}
            {others.length > 1 ? `Merge ${accounts.length} accounts` : "Merge accounts"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
