import type { PrismaClient } from "../../core/db.js";

export class ReviewsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  create(data: {
    loanId: string;
    reviewerId: string;
    revieweeId: string;
    reviewerRole: "LENDER" | "BORROWER";
    rating: number;
    comment: string;
  }) {
    return this.prisma.review.create({ data });
  }

  forLoan(loanId: string) {
    return this.prisma.review.findMany({ where: { loanId }, orderBy: { createdAt: "asc" } });
  }

  async received(userId: string, page: number, pageSize: number) {
    const where = { revieweeId: userId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.review.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.review.count({ where }),
    ]);
    return { rows, total };
  }

  async ratingSummary(userId: string) {
    const [all, groups] = await Promise.all([
      this.prisma.review.aggregate({ where: { revieweeId: userId }, _avg: { rating: true }, _count: { _all: true } }),
      // The reviewee's role is the opposite of the reviewer's role.
      this.prisma.review.groupBy({ by: ["reviewerRole"], where: { revieweeId: userId }, _avg: { rating: true } }),
    ]);
    const avgBy = (role: "LENDER" | "BORROWER") => groups.find((g) => g.reviewerRole === role)?._avg.rating ?? null;
    return {
      average: all._avg.rating,
      count: all._count._all,
      asLender: avgBy("BORROWER"),
      asBorrower: avgBy("LENDER"),
    };
  }
}
