import { useEffect, useRef, useState } from "react";
import {
  Code2,
  DoorOpen,
  Copy,
  Eye,
  FlaskConical,
  Link2,
  Lock,
  MoreHorizontal,
  Share2,
  Sparkles,
  Star,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { pageKind } from "./page-kind";
import { API_BASE, type Page } from "./types";
import { EmbedDialog } from "./embed-dialog";
import { SaveTemplateDialog } from "./save-template-dialog";

export function PageActionsMenu({
  page,
  cloningPageId,
  onClone,
  onRewriteCopy,
  onAbTest,
  onLinks,
  onShare,
  onDelete,
  onTemplateSaved,
  onSetPrivate,
}: {
  page: Page;
  cloningPageId: number | null;
  onClone: () => void;
  onRewriteCopy: () => void;
  onAbTest: () => void;
  onLinks: () => void;
  onShare: () => void;
  onDelete: () => void;
  onTemplateSaved: (updated: Page) => void;
  /** Admin-only: when given, the menu offers "Make private" / "Make visible". */
  onSetPrivate?: (isPrivate: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  // A Partner Workspace is run from its own page: the practices, the people, the files and every setting.
  const isHub = !page.isTemplate && pageKind(page.blocks) === "hub";
  const [showTemplateDialog, setShowTemplateDialog] = useState(false);
  const [showEmbedDialog, setShowEmbedDialog] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const handleRemoveTemplate = async () => {
    setOpen(false);
    try {
      const res = await fetch(`${API_BASE}/lp/pages/${page.id}/mark-template`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isTemplate: false, templateLabel: null, templateDescription: null }),
      });
      if (res.ok) {
        const updated: Page = await res.json();
        onTemplateSaved(updated);
      }
    } catch {
      alert("Failed to remove template. Please try again.");
    }
  };

  const items = [
    ...(isHub ? [{ icon: <DoorOpen className="w-3.5 h-3.5" />, label: "Manage workspace", onClick: () => { setOpen(false); window.location.assign(`/sales/partnerships/${page.id}`); }, disabled: false }] : []),
    {
      icon: <Copy className="w-3.5 h-3.5" />,
      label: cloningPageId === page.id ? "Duplicating…" : "Duplicate",
      onClick: () => { setOpen(false); onClone(); },
      disabled: cloningPageId === page.id,
    },
    {
      icon: <Sparkles className="w-3.5 h-3.5" />,
      label: "Rewrite copy with AI",
      onClick: () => { setOpen(false); onRewriteCopy(); },
    },
    {
      icon: <FlaskConical className="w-3.5 h-3.5" />,
      label: "A/B Test",
      onClick: () => { setOpen(false); onAbTest(); },
    },
    {
      icon: <Link2 className="w-3.5 h-3.5" />,
      label: "Personalized Links",
      onClick: () => { setOpen(false); onLinks(); },
    },
    {
      icon: <Code2 className="w-3.5 h-3.5" />,
      label: "Embed on a Website",
      onClick: () => { setOpen(false); setShowEmbedDialog(true); },
    },
    {
      icon: <Share2 className="w-3.5 h-3.5" />,
      label: "Share for Review",
      onClick: () => { setOpen(false); onShare(); },
    },
  ];

  return (
    <>
      <div className="relative" ref={ref}>
        <Button
          variant="ghost"
          size="sm"
          className="px-2"
          title="More actions"
          onClick={() => setOpen(v => !v)}
        >
          <MoreHorizontal className="w-4 h-4" />
        </Button>

        {open && (
          <div className="absolute bottom-full right-0 mb-1 z-50 min-w-[200px] bg-popover border border-border rounded-lg shadow-xl overflow-hidden">
            {items.map(item => (
              <button
                key={item.label}
                type="button"
                disabled={item.disabled}
                onClick={item.onClick}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-left hover:bg-muted/60 transition-colors disabled:opacity-50 disabled:pointer-events-none"
              >
                <span className="text-muted-foreground">{item.icon}</span>
                {item.label}
              </button>
            ))}
            {onSetPrivate && (
              <button
                type="button"
                onClick={() => { setOpen(false); onSetPrivate(!page.isPrivate); }}
                title={page.isPrivate ? "Everyone in the workspace will see this page again" : "Only workspace admins will see this page in the app"}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-left hover:bg-muted/60 transition-colors"
              >
                <span className="text-muted-foreground">
                  {page.isPrivate ? <Eye className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                </span>
                {page.isPrivate ? "Make visible" : "Make private"}
              </button>
            )}
            <div className="h-px bg-border mx-2 my-1" />
            {page.isTemplate ? (
              <button
                type="button"
                onClick={handleRemoveTemplate}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-left text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/30 transition-colors"
              >
                <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />
                Remove from Templates
              </button>
            ) : (
              <button
                type="button"
                onClick={() => { setOpen(false); setShowTemplateDialog(true); }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-left text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/30 transition-colors"
              >
                <Star className="w-3.5 h-3.5" />
                Save as Template
              </button>
            )}
            <div className="h-px bg-border mx-2 my-1" />
            <button
              type="button"
              onClick={() => { setOpen(false); onDelete(); }}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-left text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete
            </button>
          </div>
        )}
      </div>

      {showTemplateDialog && (
        <SaveTemplateDialog
          page={page}
          onClose={() => setShowTemplateDialog(false)}
          onSaved={onTemplateSaved}
        />
      )}

      {showEmbedDialog && (
        <EmbedDialog page={page} onClose={() => setShowEmbedDialog(false)} />
      )}
    </>
  );
}
