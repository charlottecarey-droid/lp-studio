/**
 * Account statuses, and the one rule between them and the stage: an account
 * whose stage is Closed - Won is a customer, whatever status it had.
 */
export const ACCOUNT_STATUSES = ["prospect", "qualified", "active", "customer", "churned"] as const;

/** "Closed - Won", "Closed Won", "closed-won"… */
export function isClosedWon(stage: unknown): boolean {
  return typeof stage === "string" && /^\s*closed\s*[-–—]?\s*won\s*$/i.test(stage);
}

/** The status an account should hold given its stage: "customer" when Closed - Won, else the status it has. */
export function statusForStage(stage: unknown, status: string): string {
  return isClosedWon(stage) ? "customer" : status;
}
