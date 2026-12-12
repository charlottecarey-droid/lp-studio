import { AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Shown on the Sales Console gifting page when LP Studio can't read the
 * gifting Google Sheet. With `backup` (what LP Studio is using instead, for
 * the Dandy workspace) it's an amber heads-up and everything keeps working;
 * without, a red note, since allocations and gifts left can't load.
 */
export function GiftSheetProblems({ problems, backup }: { problems?: string[]; backup?: string[] }) {
  if (!problems?.length) return null;
  const covered = !!backup?.length;
  return (
    <div role="alert" className={cn("flex gap-3 rounded-lg border p-4 text-sm", covered ? "border-amber-200 bg-amber-50 text-amber-900" : "border-red-200 bg-red-50 text-red-900")}>
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="space-y-1">
        <div className="font-semibold">{covered ? "Gifting sheet not connected: using LP Studio's backup" : "Gifting sheet not connected"}</div>
        <p className="text-xs">
          {covered
            ? `Your numbers below are still right. Until the sheet is fixed, LP Studio is using ${backup!.join(", ")}. Let marketing know:`
            : "Gift allocations and gifts left can't update until this is fixed (the leaderboards still work). Let marketing know:"}
        </p>
        <ul className="list-disc space-y-0.5 pl-4 text-xs">
          {problems.map((p) => <li key={p}>{p}</li>)}
        </ul>
      </div>
    </div>
  );
}
