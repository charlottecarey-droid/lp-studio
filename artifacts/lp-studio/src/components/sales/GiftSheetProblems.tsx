import { AlertTriangle } from "lucide-react";

/**
 * Shown on the Sales Console gifting page when LP Studio can't read the
 * gifting Google Sheet: allocations and gifts left come from it, so without
 * this they'd just quietly go blank.
 */
export function GiftSheetProblems({ problems }: { problems?: string[] }) {
  if (!problems?.length) return null;
  return (
    <div role="alert" className="flex gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="space-y-1">
        <div className="font-semibold">Gifting sheet not connected</div>
        <p className="text-xs">Gift allocations and gifts left can't update until this is fixed (the leaderboards still work). Let marketing know:</p>
        <ul className="list-disc space-y-0.5 pl-4 text-xs">
          {problems.map((p) => <li key={p}>{p}</li>)}
        </ul>
      </div>
    </div>
  );
}
