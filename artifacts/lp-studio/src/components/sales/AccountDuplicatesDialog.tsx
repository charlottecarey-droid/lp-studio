import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AccountMergeDialog, type MergeCandidate } from "./AccountMergeDialog";

export interface DuplicateGroup {
  key: string;
  reasons: ("salesforce" | "name" | "website")[];
  suggestedPrimaryId: number;
  accountIds: number[];
  accounts: MergeCandidate[];
}

const REASON_LABEL: Record<DuplicateGroup["reasons"][number], string> = {
  salesforce: "Same Salesforce ID",
  name: "Same name",
  website: "Same website",
};

/** Review likely-duplicate accounts: merge each group, or say they're different. */
export function AccountDuplicatesDialog({
  open, onOpenChange, groups, loading, onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: DuplicateGroup[];
  loading: boolean;
  /** Called after a merge or a dismissal so the caller can reload. */
  onChanged: (message: string) => void;
}) {
  const [merging, setMerging] = useState<DuplicateGroup | null>(null);
  const [dismissing, setDismissing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function dismiss(group: DuplicateGroup) {
    setDismissing(group.key); setError(null);
    try {
      const res = await fetch(`/api/sales/accounts/duplicates/dismiss`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: group.accountIds }),
      });
      if (!res.ok) { setError("Couldn't save that. Try again."); return; }
      onChanged("Got it. Those won't be suggested again.");
    } catch {
      setError("Couldn't save that. Check your connection and try again.");
    } finally {
      setDismissing(null);
    }
  }

  return (
    <>
      <Dialog open={open && merging === null} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Possible duplicates</DialogTitle>
            <DialogDescription>
              Accounts that look like the same company. Merge them, or mark them as different so they stop appearing here.
            </DialogDescription>
          </DialogHeader>

          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}

          {loading && groups.length === 0 ? (
            <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Looking for duplicates…
            </div>
          ) : groups.length === 0 ? (
            <p className="py-6 text-sm text-muted-foreground">No duplicates found.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {groups.map((g) => (
                <li key={g.key} className="rounded-xl border border-border/60 p-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
                        {g.reasons.map((r) => REASON_LABEL[r]).join(" · ")}
                      </p>
                      <ul className="flex flex-col gap-1">
                        {g.accounts.map((a) => (
                          <li key={a.id} className="text-sm text-foreground truncate">
                            <span className="font-medium">{a.displayName ?? a.name}</span>
                            <span className="text-xs text-muted-foreground">
                              {" · "}
                              {[
                                a.domain,
                                a.owner,
                                `${a.contactCount ?? 0} contact${(a.contactCount ?? 0) === 1 ? "" : "s"}`,
                                a.salesforceId ? "In Salesforce" : null,
                              ].filter(Boolean).join(" · ")}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button size="sm" variant="ghost" disabled={dismissing !== null} onClick={() => void dismiss(g)}>
                        {dismissing === g.key && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Not duplicates
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setMerging(g)}>Merge…</Button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>

      <AccountMergeDialog
        open={merging !== null}
        onOpenChange={(o) => { if (!o) setMerging(null); }}
        accounts={merging?.accounts ?? []}
        suggestedPrimaryId={merging?.suggestedPrimaryId}
        onMerged={(r) => {
          setMerging(null);
          onChanged(`Merged into ${r.account.displayName ?? r.account.name}`);
        }}
      />
    </>
  );
}
