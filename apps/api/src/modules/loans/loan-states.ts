import { AppError } from "../../core/errors.js";

// ─────────────────────────────────────────────────────────────────────────────
// The loan state machine. Single source of truth for:
//   - which status changes are legal at all (TRANSITIONS)
//   - which party may trigger which action in which state (allowedActions)
// The service refuses anything not listed here; the API also returns
// allowedActions to the web client so it only shows valid buttons.
// ─────────────────────────────────────────────────────────────────────────────

export const LOAN_STATUSES = [
  "REQUESTED",
  "APPROVED",
  "REJECTED",
  "CANCELLED",
  "HANDED_OVER",
  "RETURNED",
  "COMPLETED",
  "OVERDUE",
  "DISPUTED",
] as const;
export type LoanStatus = (typeof LOAN_STATUSES)[number];

/**
 * Statuses that reserve an item's dates. MUST match the WHERE clause of the
 * loans_no_overlapping_bookings exclusion constraint in the init migration.
 */
export const DATE_HOLDING_STATUSES = ["APPROVED", "HANDED_OVER", "OVERDUE", "DISPUTED"] as const satisfies readonly LoanStatus[];

/** Loans that are still "in progress" from the users' point of view. */
export const OPEN_STATUSES = [
  "REQUESTED",
  "APPROVED",
  "HANDED_OVER",
  "OVERDUE",
  "RETURNED",
  "DISPUTED",
] as const satisfies readonly LoanStatus[];

export const FINAL_STATUSES = ["REJECTED", "CANCELLED", "COMPLETED"] as const satisfies readonly LoanStatus[];

/** Every legal status change. Anything else is rejected. */
export const TRANSITIONS: Readonly<Record<LoanStatus, readonly LoanStatus[]>> = {
  REQUESTED: ["APPROVED", "REJECTED", "CANCELLED"],
  APPROVED: ["HANDED_OVER", "CANCELLED"],
  HANDED_OVER: ["RETURNED", "OVERDUE", "DISPUTED"],
  OVERDUE: ["RETURNED", "DISPUTED"],
  RETURNED: ["COMPLETED", "DISPUTED"],
  DISPUTED: ["COMPLETED"],
  REJECTED: [],
  CANCELLED: [],
  COMPLETED: [],
};

export function canTransition(from: LoanStatus, to: LoanStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: LoanStatus, to: LoanStatus): void {
  if (!canTransition(from, to)) {
    throw new AppError(409, "INVALID_TRANSITION", `A loan cannot go from ${from} to ${to}`);
  }
}

export type LoanParty = "LENDER" | "BORROWER";

export const LOAN_ACTIONS = [
  "APPROVE",
  "REJECT",
  "CANCEL",
  "CONFIRM_HANDOVER",
  "CONFIRM_RETURN",
  "COMPLETE",
  "DISPUTE",
] as const;
export type LoanAction = (typeof LOAN_ACTIONS)[number];

export interface LoanActionState {
  status: LoanStatus;
  lenderHandoverConfirmedAt: Date | null;
  borrowerHandoverConfirmedAt: Date | null;
  lenderReturnConfirmedAt: Date | null;
  borrowerReturnConfirmedAt: Date | null;
}

/** What `party` may do right now. Pure function: easy to unit test. */
export function allowedActions(loan: LoanActionState, party: LoanParty | null): LoanAction[] {
  if (!party) return [];
  const isLender = party === "LENDER";
  switch (loan.status) {
    case "REQUESTED":
      return isLender ? ["APPROVE", "REJECT"] : ["CANCEL"];
    case "APPROVED": {
      const confirmed = isLender ? loan.lenderHandoverConfirmedAt : loan.borrowerHandoverConfirmedAt;
      return confirmed ? ["CANCEL"] : ["CONFIRM_HANDOVER", "CANCEL"];
    }
    case "HANDED_OVER":
    case "OVERDUE": {
      const confirmed = isLender ? loan.lenderReturnConfirmedAt : loan.borrowerReturnConfirmedAt;
      return confirmed ? ["DISPUTE"] : ["CONFIRM_RETURN", "DISPUTE"];
    }
    case "RETURNED":
      // The lender inspects the item: confirm it's fine, or report damage.
      return isLender ? ["COMPLETE", "DISPUTE"] : [];
    default:
      return [];
  }
}

export function assertActionAllowed(loan: LoanActionState, party: LoanParty, action: LoanAction): void {
  if (!allowedActions(loan, party).includes(action)) {
    throw new AppError(
      409,
      "ACTION_NOT_ALLOWED",
      `You can't ${action.toLowerCase().replace(/_/g, " ")} a loan that is ${loan.status.toLowerCase().replace(/_/g, " ")}`,
    );
  }
}
