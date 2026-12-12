import { useState } from "react";
import { Download, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useAuth } from "@/context/AuthContext";

/**
 * "Export all gift claims" on My gift pages: every gift claim LP Studio has
 * stored (all reps, all gift pages) as a CSV laid out like the gifting
 * sheet's orders tab, to restore or fill in the sheet. Only for people with
 * the Forms & Leads permission, since claims include recipients' addresses.
 */
export function GiftClaimsExport() {
  const { hasPerm } = useAuth();
  const [since, setSince] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [synced, setSynced] = useState<string | null>(null);
  if (!hasPerm("forms_leads")) return null;

  // Add every claim the gifting sheet is missing and refresh its Gifting Landing Pages tab.
  const fillSheet = async () => {
    setSyncing(true); setError(null); setSynced(null);
    try {
      const r = await fetch("/api/lp/gifts/claims/sync-sheet", { method: "POST" });
      const body = (await r.json().catch(() => null)) as { error?: string; sheets?: Array<{ sheet: string; added: number; error?: string }>; pages?: number | null; pagesError?: string } | null;
      if (!r.ok) { setError(body?.error || "Couldn't update the gifting sheet."); return; }
      const parts = (body?.sheets ?? []).map((s) => {
        const name = s.sheet === "backup" ? "Backup sheet" : "Gifting sheet";
        return s.error ? `${name}: ${s.error}` : `${name}: added ${s.added} missing claim${s.added === 1 ? "" : "s"}.`;
      });
      if (body?.pages != null) parts.push(`Gifting Landing Pages tab updated (${body.pages} pages).`);
      else if (body?.pagesError) parts.push(`Gifting Landing Pages tab not updated: ${body.pagesError}`);
      setSynced(parts.join(" "));
    } catch {
      setError("Couldn't update the gifting sheet.");
    } finally {
      setSyncing(false);
    }
  };

  const download = async () => {
    setBusy(true); setError(null);
    try {
      const qs = since ? `?since=${encodeURIComponent(since)}` : "";
      const r = await fetch("/api/lp/gifts/claims/export" + qs);
      if (!r.ok) { setError(((await r.json().catch(() => null)) as { error?: string } | null)?.error || "Couldn't export gift claims."); return; }
      const name = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") ?? "")?.[1] ?? "gift-claims.csv";
      const url = URL.createObjectURL(await r.blob());
      const a = Object.assign(document.createElement("a"), { href: url, download: name });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError("Couldn't export gift claims.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="gap-1.5"><Download className="h-3.5 w-3.5" />All gift claims</Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-3 text-sm">
        <div>
          <div className="font-medium">Export all gift claims</div>
          <p className="mt-1 text-xs text-muted-foreground">Every claim LP Studio has saved, from every rep's gift pages, as a CSV with the same columns as the gifting sheet's claims tab. Ship and delivered dates live only on the sheet, so they aren't included.</p>
        </div>
        <label className="block space-y-1">
          <span className="text-xs text-muted-foreground">Only claims from this date on (optional)</span>
          <Input type="date" value={since} onChange={(e) => setSince(e.target.value)} className="h-8 text-xs" />
        </label>
        {error && <p className="text-xs text-red-700">{error}</p>}
        <Button size="sm" className="w-full gap-1.5" disabled={busy} onClick={() => void download()}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}Download CSV
        </Button>
        <div className="space-y-2 border-t pt-3">
          <div className="font-medium">Bring the gifting sheet up to date</div>
          <p className="text-xs text-muted-foreground">Adds every claim the sheet is missing (and to the backup sheet, if set) and refreshes the Gifting Landing Pages tab. Rows already on the sheet aren't changed, so ship dates stay. Puts the header row back if it was deleted.</p>
          {synced && <p className="text-xs text-emerald-700">{synced}</p>}
          <Button size="sm" variant="outline" className="w-full gap-1.5" disabled={syncing} onClick={() => void fillSheet()}>
            {syncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}Update gifting sheet
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
