import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { tierOptions } from "@/lib/sales-tier";

/** The account fields this form edits. */
export interface EditableAccount {
  id: number;
  name: string;
  displayName: string | null;
  salesforceId: string | null;
  domain: string | null;
  industry: string | null;
  segment: string | null;
  status: string;
  owner: string | null;
  notes: string | null;
  abmTier: string | null;
  abmStage: string | null;
  numLocations: number | null;
  city: string | null;
  state: string | null;
}

const STATUSES = [
  { value: "prospect", label: "Prospect" },
  { value: "qualified", label: "Qualified" },
  { value: "active", label: "Active" },
  { value: "customer", label: "Customer" },
  { value: "churned", label: "Churned" },
];
const NONE = "__none__";

type Draft = Record<
  "name" | "displayName" | "domain" | "owner" | "industry" | "segment" | "status" |
  "abmTier" | "abmStage" | "numLocations" | "city" | "state" | "salesforceId" | "notes",
  string
>;

function toDraft(a: EditableAccount): Draft {
  return {
    name: a.name, displayName: a.displayName ?? "", domain: a.domain ?? "", owner: a.owner ?? "",
    industry: a.industry ?? "", segment: a.segment ?? "", status: a.status, abmTier: a.abmTier ?? "",
    abmStage: a.abmStage ?? "", numLocations: a.numLocations == null ? "" : String(a.numLocations),
    city: a.city ?? "", state: a.state ?? "", salesforceId: a.salesforceId ?? "", notes: a.notes ?? "",
  };
}

/**
 * Edit an account's details in one form. Only fields that changed are sent, so
 * saving never overwrites something a sync updated in the meantime.
 */
export function AccountEditDialog<T extends EditableAccount>({
  account, open, onOpenChange, onSaved, segments, owners, isDandy,
}: {
  account: T;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (account: T) => void;
  /** Audience segments from Brand Settings; free text when there are none. */
  segments: string[];
  /** Owner names already used in this workspace, offered as suggestions. */
  owners: string[];
  isDandy: boolean;
}) {
  const [draft, setDraft] = useState<Draft>(() => toDraft(account));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) { setDraft(toDraft(account)); setError(null); }
  }, [open, account]);

  // A Closed - Won account is a customer (the server holds the same rule).
  const set = (key: keyof Draft) => (value: string) => setDraft((d) => ({
    ...d, [key]: value,
    ...(key === "abmStage" && /^\s*closed\s*[-–—]?\s*won\s*$/i.test(value) ? { status: "customer" } : {}),
  }));
  const original = toDraft(account);
  const changed = (Object.keys(draft) as (keyof Draft)[]).filter((k) => draft[k].trim() !== original[k].trim());

  async function save() {
    if (!draft.name.trim()) { setError("An account needs a name."); return; }
    if (changed.length === 0) { onOpenChange(false); return; }
    setSaving(true); setError(null);
    try {
      const body: Record<string, string> = {};
      for (const k of changed) body[k] = draft[k].trim();
      const res = await fetch(`/api/sales/accounts/${account.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error ?? "Couldn't save. Try again."); return; }
      onSaved({ ...account, ...(data as Partial<T>) });
      onOpenChange(false);
    } catch {
      setError("Couldn't save. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  const tiers = tierOptions(isDandy);
  // Keep a tier or segment that isn't in the standard list selectable, so
  // opening the form never silently changes it.
  const tierChoices = draft.abmTier && !tiers.some((t) => t.value === draft.abmTier)
    ? [...tiers, { value: draft.abmTier, label: draft.abmTier }]
    : tiers;
  const segmentChoices = draft.segment && !segments.includes(draft.segment) ? [...segments, draft.segment] : segments;

  const field = (key: keyof Draft, label: string, props: { placeholder?: string; hint?: string; type?: string; list?: string } = {}) => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={`acct-${key}`} className="text-xs">{label}</Label>
      <Input
        id={`acct-${key}`}
        value={draft[key]}
        onChange={(e) => set(key)(e.target.value)}
        placeholder={props.placeholder}
        type={props.type}
        list={props.list}
        min={props.type === "number" ? 0 : undefined}
        className="h-9"
      />
      {props.hint && <p className="text-[11px] text-muted-foreground">{props.hint}</p>}
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!saving) onOpenChange(o); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit account details</DialogTitle>
        </DialogHeader>

        <form
          className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3.5"
          onSubmit={(e) => { e.preventDefault(); void save(); }}
        >
          {field("name", "Account name")}
          {field("displayName", "Display name", { placeholder: draft.name, hint: "Shown on pages and in emails instead of the account name." })}
          {field("domain", "Website", { placeholder: "company.com" })}
          {field("owner", "Owner", { placeholder: "Rep's name", list: "acct-owner-options" })}
          <datalist id="acct-owner-options">
            {owners.map((o) => <option key={o} value={o} />)}
          </datalist>

          <div className="flex flex-col gap-1.5">
            <Label className="text-xs">Status</Label>
            <Select value={draft.status} onValueChange={set("status")}>
              <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                {STATUSES.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label className="text-xs">Segment</Label>
            {segmentChoices.length > 0 ? (
              <Select value={draft.segment || NONE} onValueChange={(v) => set("segment")(v === NONE ? "" : v)}>
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>No segment</SelectItem>
                  {segmentChoices.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            ) : (
              <Input value={draft.segment} onChange={(e) => set("segment")(e.target.value)} className="h-9" />
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label className="text-xs">Tier</Label>
            <Select value={draft.abmTier || NONE} onValueChange={(v) => set("abmTier")(v === NONE ? "" : v)}>
              <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>No tier</SelectItem>
                {tierChoices.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {field("abmStage", "Stage", { placeholder: "Engaged, Target, Opportunity…" })}

          {field("industry", "Industry")}
          {field("numLocations", "Locations", { type: "number" })}
          {field("city", "City")}
          {field("state", "State")}

          <div className="sm:col-span-2">
            {field("salesforceId", "Salesforce account ID", {
              placeholder: "001…",
              hint: "Links this account to Salesforce so syncs and imports update it instead of creating a second one.",
            })}
          </div>

          <div className="sm:col-span-2 flex flex-col gap-1.5">
            <Label htmlFor="acct-notes" className="text-xs">Notes</Label>
            <Textarea id="acct-notes" value={draft.notes} onChange={(e) => set("notes")(e.target.value)} rows={3} />
          </div>

          {error && <p className="sm:col-span-2 text-sm text-destructive" role="alert">{error}</p>}

          <DialogFooter className="sm:col-span-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
            <Button type="submit" variant="brand" disabled={saving}>
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              Save changes
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
