import { CheckSquare, Eye, Loader2, Lock, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";

interface Props {
  count: number;
  onClear: () => void;
  onDelete: () => void;
  deleting: boolean;
  /** Admin-only: when given, the bar offers "Mark private" / "Make visible". */
  onSetPrivate?: (isPrivate: boolean) => void;
  /** Which privacy change is in flight, if any. */
  privacyBusy?: "private" | "visible" | null;
}

export function BulkActionBar({ count, onClear, onDelete, deleting, onSetPrivate, privacyBusy = null }: Props) {
  const busy = deleting || privacyBusy !== null;
  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-2.5 bg-foreground/5 border border-border rounded-lg" data-testid="pages-bulk-bar">
      <CheckSquare className="w-4 h-4 text-primary shrink-0" />
      <span className="text-sm font-medium text-foreground">{count} page{count > 1 ? "s" : ""} selected</span>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <button
          onClick={onClear}
          className="text-xs text-muted-foreground hover:text-foreground transition-colors"
        >
          Clear selection
        </button>
        {onSetPrivate && (
          <>
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5 text-xs h-7 px-3 rounded-lg"
              onClick={() => onSetPrivate(true)}
              disabled={busy}
              title="Only workspace admins will see these pages in the app"
            >
              {privacyBusy === "private" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Lock className="w-3.5 h-3.5" />}
              Mark private
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5 text-xs h-7 px-3 rounded-lg"
              onClick={() => onSetPrivate(false)}
              disabled={busy}
              title="Everyone in the workspace will see these pages again"
            >
              {privacyBusy === "visible" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Eye className="w-3.5 h-3.5" />}
              Make visible
            </Button>
          </>
        )}
        <Button
          size="sm"
          variant="destructive"
          className="gap-1.5 text-xs h-7 px-3 rounded-lg"
          onClick={onDelete}
          disabled={busy}
        >
          {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
          {deleting ? "Deleting…" : `Delete ${count}`}
        </Button>
      </div>
    </div>
  );
}
