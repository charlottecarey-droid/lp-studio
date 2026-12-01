import { useEffect, useRef, useState } from "react";
import { Check, Loader2, Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface GiftAccount { id: number; name: string; domain: string | null; salesforceId: string | null }
export interface PickedAccount { company: string; accountId: string; sfAccountId: string }

/**
 * Account typeahead for the gifting wizard: type and matching accounts appear;
 * pick one so the page files under a real account and we know its Salesforce ID.
 * "Not in the list" keeps the typed name (no account link) as an explicit choice.
 */
export function GiftAccountPicker({ value, onChange }: { value: PickedAccount; onChange: (v: PickedAccount) => void }) {
  const [q, setQ] = useState(value.company);
  const [open, setOpen] = useState(false);
  const [hits, setHits] = useState<GiftAccount[]>([]);
  const [loading, setLoading] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const picked = !!value.accountId;

  useEffect(() => {
    if (picked || !open) return;
    const term = q.trim();
    const ctl = new AbortController();
    const t = setTimeout(() => {
      setLoading(true);
      fetch(`/api/lp/programmatic/gift-accounts?q=${encodeURIComponent(term)}`, { signal: ctl.signal })
        .then((r) => (r.ok ? r.json() : { accounts: [] }))
        .then((d: { accounts?: GiftAccount[] }) => setHits(d.accounts ?? []))
        .catch(() => {})
        .finally(() => setLoading(false));
    }, 220);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q, open, picked]);

  useEffect(() => {
    const close = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const pick = (a: GiftAccount) => { onChange({ company: a.name, accountId: String(a.id), sfAccountId: a.salesforceId ?? "" }); setQ(a.name); setOpen(false); };
  const clear = () => { onChange({ company: "", accountId: "", sfAccountId: "" }); setQ(""); setOpen(true); };

  return (
    <div ref={boxRef} className="relative">
      {picked ? (
        <div className="mt-1 flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
          <span className="flex min-w-0 items-center gap-2"><Check className="h-4 w-4 shrink-0 text-emerald-600" /><span className="truncate font-medium">{value.company}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{value.sfAccountId ? `Salesforce ${value.sfAccountId}` : "no Salesforce ID"}</span></span>
          <button type="button" onClick={clear} aria-label="Choose a different account" className="text-muted-foreground hover:text-foreground"><X className="h-4 w-4" /></button>
        </div>
      ) : (
        <>
          <div className="relative mt-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-9" value={q} placeholder="Search accounts" aria-label="Search accounts" autoComplete="off"
              onFocus={() => setOpen(true)}
              onChange={(e) => { setQ(e.target.value); setOpen(true); onChange({ company: e.target.value, accountId: "", sfAccountId: "" }); }} />
            {loading && <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />}
          </div>
          {open && (
            <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-md border bg-popover shadow-md" role="listbox">
              {hits.map((a) => (
                <li key={a.id}>
                  <button type="button" role="option" aria-selected={false} onClick={() => pick(a)} className={cn("flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-muted")}>
                    <span className="min-w-0"><span className="block truncate text-sm font-medium">{a.name}</span>{a.domain && <span className="block truncate text-xs text-muted-foreground">{a.domain}</span>}</span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">{a.salesforceId ? "Salesforce" : "local"}</span>
                  </button>
                </li>
              ))}
              {!loading && hits.length === 0 && <li className="px-3 py-3 text-sm text-muted-foreground">{q.trim() ? "No account by that name." : "Start typing an account name."}</li>}
              {q.trim() && (
                <li className="border-t">
                  <button type="button" onClick={() => { setOpen(false); }} className="w-full px-3 py-2 text-left text-xs text-muted-foreground hover:bg-muted">Not in the list? Use "{q.trim()}" without a Salesforce account</button>
                </li>
              )}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
