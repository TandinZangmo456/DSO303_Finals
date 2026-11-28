// Response shapes returned by the BorrowBox API (subset used by the UI).

export type Role = "STUDENT" | "ADMIN";
export type ItemCondition = "NEW" | "LIKE_NEW" | "GOOD" | "FAIR" | "WORN";
export type ItemStatus = "ACTIVE" | "PAUSED" | "REMOVED";
export type LoanStatus =
  | "REQUESTED"
  | "APPROVED"
  | "REJECTED"
  | "CANCELLED"
  | "HANDED_OVER"
  | "RETURNED"
  | "COMPLETED"
  | "OVERDUE"
  | "DISPUTED";
export type LoanAction = "APPROVE" | "REJECT" | "CANCEL" | "CONFIRM_HANDOVER" | "CONFIRM_RETURN" | "COMPLETE" | "DISPUTE";
export type DisputeReason = "DAMAGED" | "NOT_RETURNED" | "NOT_AS_DESCRIBED" | "OTHER";
export type DisputeOutcome = "IN_FAVOUR_OF_LENDER" | "IN_FAVOUR_OF_BORROWER" | "SHARED_RESPONSIBILITY" | "DISMISSED";

export interface User {
  id: string;
  email: string;
  fullName: string;
  bio: string | null;
  phone: string | null;
  role: Role;
  status: "ACTIVE" | "SUSPENDED";
  emailVerified: boolean;
  createdAt: string;
}

export interface Party {
  id: string;
  fullName: string;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  isActive?: boolean;
}

export interface PickupLocation {
  id: string;
  name: string;
  description: string | null;
  isActive?: boolean;
}

export interface Photo {
  id: string;
  url: string;
  sortOrder: number;
}

export interface Item {
  id: string;
  title: string;
  description: string;
  condition: ItemCondition;
  maxLoanDays: number;
  status: ItemStatus;
  category: Category;
  pickupLocation: PickupLocation;
  owner: Party;
  photos: Photo[];
  createdAt: string;
  updatedAt: string;
}

export interface ItemSummary {
  id: string;
  title: string;
  condition: ItemCondition;
  maxLoanDays: number;
  status: ItemStatus;
  category: Category;
  pickupLocation: PickupLocation;
  owner: Party;
  coverPhotoUrl: string | null;
  createdAt: string;
  removalReason?: string | null;
}

export interface Paged {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface Loan {
  id: string;
  status: LoanStatus;
  startDate: string;
  endDate: string;
  requestMessage: string | null;
  decisionNote: string | null;
  cancelReason: string | null;
  item: { id: string; title: string; status: string; coverPhotoUrl: string | null; pickupLocation: string } | null;
  lender: Party;
  borrower: Party;
  myRole: "LENDER" | "BORROWER" | null;
  allowedActions: LoanAction[];
  confirmations: {
    lenderHandoverAt: string | null;
    borrowerHandoverAt: string | null;
    lenderReturnAt: string | null;
    borrowerReturnAt: string | null;
  };
  approvedAt: string | null;
  handedOverAt: string | null;
  returnedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  rejectedAt: string | null;
  wasOverdue: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LoanDetail extends Loan {
  history: { fromStatus: LoanStatus | null; toStatus: LoanStatus; actor: Party | null; note: string | null; createdAt: string }[];
  dispute: {
    id: string;
    reason: DisputeReason;
    description: string;
    status: "OPEN" | "RESOLVED";
    outcome: DisputeOutcome | null;
    resolution: string | null;
    openedBy: Party | null;
    createdAt: string;
    resolvedAt: string | null;
  } | null;
}

export interface Review {
  id: string;
  loanId: string;
  rating: number;
  comment: string;
  reviewerRole: "LENDER" | "BORROWER";
  reviewer: Party;
  reviewee: Party;
  createdAt: string;
}

export interface TrustProfile {
  userId: string;
  fullName: string;
  bio: string | null;
  memberSince: string;
  averageRating: number | null;
  ratingCount: number;
  ratingAsLender: number | null;
  ratingAsBorrower: number | null;
  completedLoans: number;
  completedAsLender: number;
  completedAsBorrower: number;
  onTimeReturnRate: number | null;
  returnsAsBorrower: number;
}

export interface TelegramStatus {
  configured: boolean;
  botUsername: string | null;
  link: { linked: boolean; telegramUsername: string | null; linkedAt: string | null } | null;
}

export interface AdminUser extends User {
  suspendedAt: string | null;
  suspensionReason: string | null;
}

export interface AdminDisputeRow {
  id: string;
  reason: DisputeReason;
  status: "OPEN" | "RESOLVED";
  outcome: DisputeOutcome | null;
  openedBy: Party | null;
  createdAt: string;
  resolvedAt: string | null;
  loan: Loan | null;
}

export interface AdminDispute {
  id: string;
  reason: DisputeReason;
  description: string;
  status: "OPEN" | "RESOLVED";
  outcome: DisputeOutcome | null;
  resolution: string | null;
  statusBeforeDispute: LoanStatus;
  openedBy: Party | null;
  resolvedBy: Party | null;
  createdAt: string;
  resolvedAt: string | null;
  loan: Loan;
  notes: { id: string; author: Party | null; body: string; createdAt: string }[];
}

export interface ReportSummary {
  users: { total: number; active: number; suspended: number; verified: number; admins: number; newLast30Days: number };
  listings: { active: number; paused: number; removed: number; createdLast30Days: number };
  loans: {
    byStatus: Record<LoanStatus, number>;
    overdue: number;
    createdLast30Days: number;
    completedLast30Days: number;
    openDisputes: number;
  };
  generatedAt: string;
}

export interface AuditEntry {
  id: string;
  action: string;
  targetType: string;
  targetId: string | null;
  details: unknown;
  createdAt: string;
  admin: Party | null;
}
