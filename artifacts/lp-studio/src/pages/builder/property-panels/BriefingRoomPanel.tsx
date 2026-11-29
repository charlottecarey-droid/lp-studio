import { useEffect, useState } from "react";
import type { BriefingRoomBlockProps, BriefingRoomGate, CtaModalConfig } from "@/lib/block-types";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { CtaButtonModalConfigSection } from "./CtaButtonModalConfigSection";
import { clearHubUnlock, readHubUnlock } from "@/blocks/hub/hub-gate";

interface Props {
  props: BriefingRoomBlockProps;
  onChange: (props: BriefingRoomBlockProps) => void;
}

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div>
      <Label className="text-xs font-medium text-muted-foreground mb-2 block">{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground mt-2">{hint}</p>}
    </div>
  );
}

/**
 * Briefing Room settings: the masthead copy, the gate (same form options as
 * every CTA modal) and the content itself — collections and items — as JSON,
 * validated before it is applied. Items marked "free": true form the sampler.
 */
export function BriefingRoomPanel({ props, onChange }: Props) {
  const set = (patch: Partial<BriefingRoomBlockProps>) => onChange({ ...props, ...patch });
  const gate: BriefingRoomGate = props.gate ?? { enabled: false };
  const setGate = (patch: Partial<BriefingRoomGate>) => set({ gate: { ...gate, ...patch } });
  const [unlocked, setUnlocked] = useState(false);
  useEffect(() => setUnlocked(!!readHubUnlock()), []);

  const toText = () => JSON.stringify({ collections: props.collections ?? [], items: props.items ?? [] }, null, 2);
  const [content, setContent] = useState(toText);
  const [error, setError] = useState("");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setContent(toText()), [props.collections, props.items]);

  const applyContent = (text: string) => {
    setContent(text);
    try {
      const parsed = JSON.parse(text) as Partial<BriefingRoomBlockProps>;
      if (!Array.isArray(parsed.collections) || !Array.isArray(parsed.items)) throw new Error('Needs "collections" and "items" arrays.');
      for (const it of parsed.items) {
        if (!it || typeof it.title !== "string" || typeof it.format !== "string") throw new Error("Every item needs a title and a format.");
      }
      setError("");
      set({ collections: parsed.collections, items: parsed.items });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Invalid JSON");
    }
  };

  return (
    <div className="space-y-5">
      <Field label="Name line (next to the logo)">
        <Input value={props.brandLine ?? ""} onChange={(e) => set({ brandLine: e.target.value })} placeholder="The DSO Briefing Room" />
      </Field>
      <Field label="Logo URL">
        <Input value={props.logoUrl ?? ""} onChange={(e) => set({ logoUrl: e.target.value })} />
      </Field>
      <Field label="Eyebrow">
        <Input value={props.eyebrow ?? ""} onChange={(e) => set({ eyebrow: e.target.value })} />
      </Field>
      <Field label="Headline" hint="New line = new line. The last line takes the accent colour.">
        <Textarea rows={3} value={props.headline ?? ""} onChange={(e) => set({ headline: e.target.value })} />
      </Field>
      <Field label="Intro">
        <Textarea rows={3} value={props.intro ?? ""} onChange={(e) => set({ intro: e.target.value })} />
      </Field>
      <Field label="Featured item key" hint="Blank = the first report.">
        <Input value={props.featuredKey ?? ""} onChange={(e) => set({ featuredKey: e.target.value })} />
      </Field>
      <Field label="Chili Piper URL" hint="Used by the top button, the viewer and the closing button.">
        <Input value={props.chilipiperUrl ?? ""} onChange={(e) => set({ chilipiperUrl: e.target.value })} />
      </Field>
      <Field label="Top button label">
        <Input value={props.navCtaLabel ?? ""} onChange={(e) => set({ navCtaLabel: e.target.value })} />
      </Field>

      <div className="rounded-lg border border-border p-3 space-y-3">
        <div className="flex items-center justify-between">
          <Label className="text-sm font-medium">Gate</Label>
          <Switch checked={!!gate.enabled} onCheckedChange={(v) => setGate({ enabled: v })} />
        </div>
        <p className="text-xs text-muted-foreground">Items marked &quot;free&quot; open for everyone. Anything else asks for an email once; after that everything unlocks, site-wide.</p>
        {gate.enabled && (
          <>
            <div className="flex items-center justify-between">
              <Label className="text-xs text-muted-foreground">Slack alert when an identified person opens something</Label>
              <Switch checked={!!gate.alertSlack} onCheckedChange={(v) => setGate({ alertSlack: v })} />
            </div>
            <CtaButtonModalConfigSection ctaAction="modal-form" value={gate} onChange={(next: CtaModalConfig) => setGate(next)} />
            <button
              type="button"
              onClick={() => {
                clearHubUnlock();
                setUnlocked(false);
              }}
              disabled={!unlocked}
              className="w-full rounded-md border border-dashed border-border px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground disabled:opacity-50"
            >
              {unlocked ? "Reset my unlock (to preview the gate)" : "Not unlocked in this browser"}
            </button>
          </>
        )}
      </div>

      <Field
        label="Collections and items (JSON)"
        hint={
          error ? (
            <span className="text-destructive">{error}</span>
          ) : (
            'format: video | podcast | report | article | guide | event. Use videoUrl, audioUrl, fileUrl (PDF), externalUrl; articles take dek, stats, quote and sections. "free": true puts an item in the sampler.'
          )
        }
      >
        <Textarea rows={18} className="font-mono text-[11px]" value={content} onChange={(e) => applyContent(e.target.value)} />
      </Field>

      <Field label="Closing headline">
        <Input value={props.closingHeadline ?? ""} onChange={(e) => set({ closingHeadline: e.target.value })} />
      </Field>
      <Field label="Closing body">
        <Textarea rows={2} value={props.closingBody ?? ""} onChange={(e) => set({ closingBody: e.target.value })} />
      </Field>
      <Field label="Closing button label">
        <Input value={props.closingCtaLabel ?? ""} onChange={(e) => set({ closingCtaLabel: e.target.value })} />
      </Field>
    </div>
  );
}
