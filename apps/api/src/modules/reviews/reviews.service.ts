import { AppError, conflict, notFound } from "../../core/errors.js";
import { isUniqueViolation } from "../../core/db.js";
import type { Actor } from "../items/items.types.js";
import type { LoansService } from "../loans/loans.types.js";
import type { UsersService } from "../users/users.types.js";
import type { ReviewsRepository } from "./reviews.repository.js";
import type { ReviewDto, TrustProfileDto } from "./reviews.types.js";

const round1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);

/**
 * Ratings after a completed loan: each party rates the other exactly once
 * (enforced by a unique index on (loan_id, reviewer_id)). Talks to loans and
 * users only through their service interfaces.
 */
export class ReviewsService {
  constructor(
    private readonly repo: ReviewsRepository,
    private readonly loans: LoansService,
    private readonly users: UsersService,
  ) {}

  async create(loanId: string, reviewerId: string, input: { rating: number; comment: string }): Promise<ReviewDto> {
    const loan = await this.loans.getParticipants(loanId);
    if (!loan) throw notFound("Loan");
    const role = loan.lenderId === reviewerId ? "LENDER" : loan.borrowerId === reviewerId ? "BORROWER" : null;
    if (!role) throw notFound("Loan");
    if (loan.status !== "COMPLETED") {
      throw new AppError(409, "LOAN_NOT_COMPLETED", "You can leave a review once the loan is completed");
    }
    const revieweeId = role === "LENDER" ? loan.borrowerId : loan.lenderId;
    try {
      const row = await this.repo.create({ loanId, reviewerId, revieweeId, reviewerRole: role, ...input });
      return (await this.toDtos([row]))[0]!;
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict("You have already reviewed this loan", "ALREADY_REVIEWED");
      throw err;
    }
  }

  /** Reviews on a loan, visible to its two participants (and admins). */
  async forLoan(loanId: string, viewer: Actor) {
    const loan = await this.loans.getParticipants(loanId);
    const isParty = loan && (loan.lenderId === viewer.userId || loan.borrowerId === viewer.userId);
    if (!loan || (!isParty && viewer.role !== "ADMIN")) throw notFound("Loan");
    const reviews = await this.toDtos(await this.repo.forLoan(loanId));
    const mine = reviews.find((r) => r.reviewer.id === viewer.userId) ?? null;
    return { reviews, myReview: mine, canReview: !!isParty && loan.status === "COMPLETED" && !mine };
  }

  async received(userId: string, page: number, pageSize: number) {
    const { rows, total } = await this.repo.received(userId, page, pageSize);
    return { reviews: await this.toDtos(rows), page, pageSize, total, totalPages: Math.ceil(total / pageSize) };
  }

  async trustProfile(userId: string): Promise<TrustProfileDto> {
    const user = await this.users.getPublicUser(userId);
    if (!user) throw notFound("User");
    const [ratings, stats] = await Promise.all([this.repo.ratingSummary(userId), this.loans.getTrustStats(userId)]);
    return {
      userId: user.id,
      fullName: user.fullName,
      bio: user.bio,
      memberSince: user.memberSince,
      averageRating: round1(ratings.average),
      ratingCount: ratings.count,
      ratingAsLender: round1(ratings.asLender),
      ratingAsBorrower: round1(ratings.asBorrower),
      completedLoans: stats.completedAsLender + stats.completedAsBorrower,
      completedAsLender: stats.completedAsLender,
      completedAsBorrower: stats.completedAsBorrower,
      onTimeReturnRate:
        stats.returnsAsBorrower === 0 ? null : Math.round((stats.onTimeReturnsAsBorrower / stats.returnsAsBorrower) * 100) / 100,
      returnsAsBorrower: stats.returnsAsBorrower,
    };
  }

  private async toDtos(rows: Awaited<ReturnType<ReviewsRepository["forLoan"]>>): Promise<ReviewDto[]> {
    const names = await this.users.getNames(rows.flatMap((r) => [r.reviewerId, r.revieweeId]));
    const party = (id: string) => names.get(id) ?? { id, fullName: "Unknown" };
    return rows.map((r) => ({
      id: r.id,
      loanId: r.loanId,
      rating: r.rating,
      comment: r.comment,
      reviewerRole: r.reviewerRole,
      reviewer: party(r.reviewerId),
      reviewee: party(r.revieweeId),
      createdAt: r.createdAt,
    }));
  }
}
