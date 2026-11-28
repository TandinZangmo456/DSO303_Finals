export interface ReviewDto {
  id: string;
  loanId: string;
  rating: number;
  comment: string;
  reviewerRole: "LENDER" | "BORROWER";
  reviewer: { id: string; fullName: string };
  reviewee: { id: string; fullName: string };
  createdAt: Date;
}

export interface TrustProfileDto {
  userId: string;
  fullName: string;
  bio: string | null;
  memberSince: Date;
  averageRating: number | null; // 1 decimal, null if no ratings yet
  ratingCount: number;
  ratingAsLender: number | null;
  ratingAsBorrower: number | null;
  completedLoans: number;
  completedAsLender: number;
  completedAsBorrower: number;
  /** Share of returned borrowings that came back without ever being overdue (0..1); null if none yet. */
  onTimeReturnRate: number | null;
  returnsAsBorrower: number;
}
