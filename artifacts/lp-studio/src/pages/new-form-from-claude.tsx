/**
 * New form from Claude — /forms/new-from-claude.
 *
 * A plain screen so someone's Claude, driving a browser the person is signed
 * in to, can build a lead form: paste a draft (JSON), Check form shows how
 * every field maps to Marketo (checked against Marketo's real fields on the
 * server, lib/formDraft.ts), Create form saves it. Same as the connector's
 * check_form_draft / create_form. Needs Forms & Leads access.
 */
import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Loader2 } from "lucide-react";
import { AppLayout } from "@/components/layout/app-layout";
import { FORM_BUILD_STEPS, FORM_DRAFT_EXAMPLE, parseDraftText, type DraftReport, type SheetReport } from "@/lib/claude-forms";

interface CheckResult {
  report: DraftReport;
  marketoList: { id: string; name: string | null; type?: string; note?: string } | null;
  sheet?: SheetReport;
  baseForm: { id: number; name: string } | null;
}

export default function NewFormFromClaude() {
  const [text, setText] = useState("");
  const [checked, setChecked] = useState<{ text: string; result: CheckResult } | null>(null);
  const [created, setCreated] = useState<{ id: number; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"check" | "create" | null>(null);

  async function send(path: string, kind: "check" | "create") {
    setError(null);
    const parsed = parseDraftText(text);
    if ("error" in parsed) return setError(parsed.error);
    setBusy(kind);
    try {
      const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(parsed.draft) });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        const msg = typeof body.error === "string" ? body.error : res.status === 403 ? "You need Forms & Leads access to build forms." : res.status === 402 ? "This workspace has reached its form limit." : "That didn't work. Try again.";
        return setError(msg);
      }
      if (kind === "check") setChecked({ text, result: body as unknown as CheckResult });
      else setCreated(body.form as { id: number; name: string });
    } catch {
      setError("Couldn't reach LP Studio. Try again.");
    } finally {
      setBusy(null);
    }
  }

  const upToDate = checked?.text === text;
  const r = checked?.result;

  return (
    <AppLayout>
    <div className="max-w-4xl mx-auto px-6 py-8 space-y-6" data-testid="form-builder-screen">
      <div>
        <h1 className="text-2xl font-semibold">New form from Claude</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Paste a form draft, check how its fields map to Marketo, then create it. Fields Marketo doesn't have are kept in LP Studio only, so they can't stop leads reaching Marketo.
        </p>
      </div>

      {created ? (
        <Card className="p-4 space-y-2" data-testid="form-builder-created">
          <p className="text-sm font-medium text-green-700" role="status">Form created.</p>
          <dl className="grid grid-cols-[8rem_1fr] gap-y-1 text-sm">
            <dt className="text-muted-foreground">Form</dt><dd data-testid="form-builder-created-name">{created.name}</dd>
            <dt className="text-muted-foreground">Form ID</dt><dd data-testid="form-builder-created-id">{created.id}</dd>
          </dl>
          <p className="text-sm text-muted-foreground">Use this ID as formId in HTML pages. Alerts, Sheets and other routing can be changed under Forms &amp; Leads.</p>
        </Card>
      ) : (
        <Card className="p-4 space-y-4">
          <div>
            <Label htmlFor="form-draft">Form draft (JSON)</Label>
            <Textarea
              id="form-draft"
              aria-label="Form draft JSON"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={JSON.stringify(FORM_DRAFT_EXAMPLE, null, 2)}
              rows={16}
              className="mt-1 font-mono text-xs"
              data-testid="form-builder-draft"
            />
          </div>
          {error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert" data-testid="form-builder-error">{error}</div>}
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" onClick={() => send("/api/lp/forms/draft-check", "check")} disabled={!!busy} data-testid="form-builder-check">
              {busy === "check" && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Check form
            </Button>
            <Button onClick={() => send("/api/lp/forms/from-draft", "create")} disabled={!!busy || !upToDate} data-testid="form-builder-create">
              {busy === "create" && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Create form
            </Button>
            {!upToDate && <span className="text-sm text-muted-foreground">{checked ? "The draft changed: check it again before creating." : "Check the form first."}</span>}
          </div>
        </Card>
      )}

      {r && !created && (
        <Card className="p-4 space-y-3" data-testid="form-builder-report">
          <h2 className="text-sm font-semibold">Check result</h2>
          <p className="text-sm text-muted-foreground">
            {r.baseForm ? `Starting from "${r.baseForm.name}" (ID ${r.baseForm.id}). ` : "No base form. "}
            {r.report.marketoChecked ? "Checked against Marketo's fields." : "Marketo's fields couldn't be checked."}
          </p>
          <table className="w-full text-sm" data-testid="form-builder-fields">
            <thead><tr className="text-left text-muted-foreground"><th className="py-1 pr-3 font-normal">Field</th><th className="py-1 pr-3 font-normal">Goes to Marketo as</th><th className="py-1 font-normal">How</th></tr></thead>
            <tbody>
              {r.report.fields.map((f) => (
                <tr key={f.label} className="border-t align-top">
                  <td className="py-1 pr-3">{f.label} <span className="text-muted-foreground">({f.type})</span></td>
                  <td className="py-1 pr-3">{f.marketoField ?? <span className="text-amber-700">CRM sync off</span>}</td>
                  <td className="py-1">{f.how}{f.note ? <div className="text-muted-foreground">{f.note}</div> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {r.report.hiddenFromBase.length > 0 && (
            <p className="text-sm text-muted-foreground" data-testid="form-builder-hidden">
              Hidden tracking fields from the base form: {r.report.hiddenFromBase.map((h) => `${h.label} → ${h.marketoField ?? "sync off"}`).join(", ")}
            </p>
          )}
          <p className="text-sm" data-testid="form-builder-list">
            Marketo list: {r.marketoList ? `${r.marketoList.id}${r.marketoList.name ? ` (${r.marketoList.name})` : ""}` : "none"}
            {r.marketoList?.note ? <span className="block text-amber-700">{r.marketoList.note}</span> : null}
          </p>
          {r.sheet && (
            <p className="text-sm" data-testid="form-builder-sheet">
              Google Sheet: {r.sheet.destination === "this form's sheet" ? (r.sheet.ok ? `"${r.sheet.title ?? "sheet"}", tab ${r.sheet.tabName}` : "can't write to it yet") : r.sheet.destination}
              {r.sheet.note ? <span className={`block ${r.sheet.ok === false ? "text-amber-700" : "text-muted-foreground"}`}>{r.sheet.note}</span> : null}
            </p>
          )}
          {r.report.warnings.length > 0 && (
            <ul className="list-disc pl-5 text-sm text-amber-800" data-testid="form-builder-warnings">
              {r.report.warnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          )}
        </Card>
      )}

      <Card className="p-4">
        <h2 className="text-sm font-semibold">How Claude should build a form</h2>
        <ol className="mt-2 space-y-1.5 text-sm text-muted-foreground list-decimal pl-5" data-testid="form-builder-steps">
          {FORM_BUILD_STEPS.map((s) => <li key={s}>{s}</li>)}
        </ol>
      </Card>
    </div>
    </AppLayout>
  );
}
