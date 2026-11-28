import type { Actor } from "../items/items.types.js";
import type { LoanAction, LoanParty, LoanStatus } from "./loan-states.js";

export interface PartyDto {
  id: string;
  fullName: string;
}

export interface LoanItemDto {
  id: string;
  title: string;
  status: string;
  coverPhotoUrl: string | null;
  pickupLocation: string;
}

export interface LoanDto {
  id: string;
  status: LoanStatus;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD, inclusive
  requestMessage: string | null;
  decisionNote: string | null;
  cancelReason: string | null;
  item: LoanItemDto | null;
  lender: PartyDto;
  borrower: PartyDto;
  /** The viewer's role in this loan (null for admins viewing someone else's loan). */
  myRole: LoanParty | null;
  /** Actions the viewer may take right now; the UI shows exactly these buttons. */
  allowedActions: LoanAction[];
  confirmations: {
    lenderHandoverAt: Date | null;
    borrowerHandoverAt: Date | null;
    lenderReturnAt: Date | null;
    borrowerReturnAt: Date | null;
  };
  approvedAt: Date | null;
  rejectedAt: Date | null;
  cancelledAt: Date | null;
  handedOverAt: Date | null;
  returnedAt: Date | null;
  completedAt: Date | null;
  overdueAt: Date | null;
  wasOverdue: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface DisputeSummaryDto {
  id: string;
  reason: string;
  description: string;
  status: "OPEN" | "RESOLVED";
  outcome: string | null;
  resolution: string | null;
  openedBy: PartyDto | null;
  createdAt: Date;
  resolvedAt: Date | null;
}

export interface LoanDetailDto extends LoanDto {
  history: { fromStatus: LoanStatus | null; toStatus: LoanStatus; actor: PartyDto | null; note: string | null; createdAt: Date }[];
  dispute: DisputeSummaryDto | null;
}

export interface LoanListFilter {
  role: "BORROWER" | "LENDER" | "ALL";
  scope: "active" | "past" | "all";
  status?: LoanStatus;
  page: number;
  pageSize: number;
}

export interface TrustStats {
  completedAsLender: number;
  completedAsBorrower: number;
  returnsAsBorrower: number;
  onTimeReturnsAsBorrower: number;
}

export interface LoanParticipants {
  id: string;
  status: LoanStatus;
  lenderId: string;
  borrowerId: string;
}

export interface LoanStats {
  byStatus: Record<LoanStatus, number>;
  overdue: number;
  createdLast30Days: number;
  completedLast30Days: number;
  openDisputes: number;
}

export interface DisputeAdminDto extends DisputeSummaryDto {
  loan: LoanDto;
  statusBeforeDispute: LoanStatus;
  resolvedBy: PartyDto | null;
  notes: { id: string; author: PartyDto | null; body: string; createdAt: Date }[];
}

export type DisputeOutcome = "IN_FAVOUR_OF_LENDER" | "IN_FAVOUR_OF_BORROWER" | "SHARED_RESPONSIBILITY" | "DISMISSED";
export type DisputeReason = "DAMAGED" | "NOT_RETURNED" | "NOT_AS_DESCRIBED" | "OTHER";

/** Public interface of the loans module, used by other modules. */
export interface LoansService {
  get(loanId: string, viewer: Actor): Promise<LoanDetailDto>;
  getParticipants(loanId: string): Promise<LoanParticipants | null>;
  getTrustStats(userId: string): Promise<TrustStats>;
  stats(): Promise<LoanStats>;
  hasOngoingLoans(itemId: string): Promise<boolean>;
  withdrawItem(itemId: string, reason: string, opts: { includeApproved: boolean }): Promise<number>;
  handleUserSuspended(userId: string): Promise<number>;
}
