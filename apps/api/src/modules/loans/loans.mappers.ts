import { formatDateOnly } from "../../core/dates.js";
import type { Loan } from "../../core/db.js";
import type { ItemSummaryDto } from "../items/items.types.js";
import { allowedActions, type LoanParty } from "./loan-states.js";
import type { LoanDto, PartyDto } from "./loans.types.js";

export function partyOf(loan: Pick<Loan, "lenderId" | "borrowerId">, userId: string): LoanParty | null {
  if (loan.lenderId === userId) return "LENDER";
  if (loan.borrowerId === userId) return "BORROWER";
  return null;
}

export function toLoanDto(
  loan: Loan,
  viewerId: string,
  item: ItemSummaryDto | undefined,
  names: Map<string, PartyDto>,
): LoanDto {
  const myRole = partyOf(loan, viewerId);
  return {
    id: loan.id,
    status: loan.status,
    startDate: formatDateOnly(loan.startDate),
    endDate: formatDateOnly(loan.endDate),
    requestMessage: loan.requestMessage,
    decisionNote: loan.decisionNote,
    cancelReason: loan.cancelReason,
    item: item
      ? {
          id: item.id,
          title: item.title,
          status: item.status,
          coverPhotoUrl: item.coverPhotoUrl,
          pickupLocation: item.pickupLocation.name,
        }
      : null,
    lender: names.get(loan.lenderId) ?? { id: loan.lenderId, fullName: "Unknown" },
    borrower: names.get(loan.borrowerId) ?? { id: loan.borrowerId, fullName: "Unknown" },
    myRole,
    allowedActions: allowedActions(loan, myRole),
    confirmations: {
      lenderHandoverAt: loan.lenderHandoverConfirmedAt,
      borrowerHandoverAt: loan.borrowerHandoverConfirmedAt,
      lenderReturnAt: loan.lenderReturnConfirmedAt,
      borrowerReturnAt: loan.borrowerReturnConfirmedAt,
    },
    approvedAt: loan.approvedAt,
    rejectedAt: loan.rejectedAt,
    cancelledAt: loan.cancelledAt,
    handedOverAt: loan.handedOverAt,
    returnedAt: loan.returnedAt,
    completedAt: loan.completedAt,
    overdueAt: loan.overdueAt,
    wasOverdue: loan.wasOverdue,
    createdAt: loan.createdAt,
    updatedAt: loan.updatedAt,
  };
}
