import type { Loan, Prisma, PrismaClient } from "../../core/db.js";
import { DATE_HOLDING_STATUSES, FINAL_STATUSES, OPEN_STATUSES, type LoanStatus } from "./loan-states.js";
import type { LoanListFilter } from "./loans.types.js";

// Read-side data access for loans, loan_status_changes and disputes.
// Writes that change status go through LoanWriter (loans.writer.ts).

export class LoansRepository {
  constructor(private readonly prisma: PrismaClient) {}

  /** Creates the loan, its first history row, and (via onCreated) its event, atomically. */
  create(
    data: Prisma.LoanUncheckedCreateInput,
    onCreated: (tx: Prisma.TransactionClient, loan: Loan) => Promise<void>,
  ): Promise<Loan> {
    return this.prisma.$transaction(async (tx) => {
      const loan = await tx.loan.create({ data });
      await tx.loanStatusChange.create({
        data: { loanId: loan.id, fromStatus: null, toStatus: "REQUESTED", actorId: data.borrowerId },
      });
      await onCreated(tx, loan);
      return loan;
    });
  }

  findById(id: string): Promise<Loan | null> {
    return this.prisma.loan.findUnique({ where: { id } });
  }

  findMany(where: Prisma.LoanWhereInput, take = 500): Promise<Loan[]> {
    return this.prisma.loan.findMany({ where, take, orderBy: { createdAt: "asc" } });
  }

  /** Date-holding loans of an item that overlap [from, to] (inclusive). */
  findOverlappingHolding(itemId: string, from: Date, to: Date): Promise<Loan[]> {
    return this.prisma.loan.findMany({
      where: {
        itemId,
        status: { in: [...DATE_HOLDING_STATUSES] },
        startDate: { lte: to },
        endDate: { gte: from },
      },
    });
  }

  findOverlappingRequests(itemId: string, from: Date, to: Date, excludeId: string): Promise<Loan[]> {
    return this.prisma.loan.findMany({
      where: { itemId, status: "REQUESTED", id: { not: excludeId }, startDate: { lte: to }, endDate: { gte: from } },
    });
  }

  countOpenRequestsBy(borrowerId: string, itemId: string): Promise<number> {
    return this.prisma.loan.count({ where: { borrowerId, itemId, status: "REQUESTED" } });
  }

  async list(userId: string, f: LoanListFilter): Promise<{ rows: Loan[]; total: number }> {
    const party: Prisma.LoanWhereInput =
      f.role === "BORROWER" ? { borrowerId: userId } : f.role === "LENDER" ? { lenderId: userId } : { OR: [{ borrowerId: userId }, { lenderId: userId }] };
    const statusFilter: Prisma.LoanWhereInput = f.status
      ? { status: f.status }
      : f.scope === "active"
        ? { status: { in: [...OPEN_STATUSES] } }
        : f.scope === "past"
          ? { status: { in: [...FINAL_STATUSES] } }
          : {};
    const where: Prisma.LoanWhereInput = { AND: [party, statusFilter] };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.loan.findMany({
        where,
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        skip: (f.page - 1) * f.pageSize,
        take: f.pageSize,
      }),
      this.prisma.loan.count({ where }),
    ]);
    return { rows, total };
  }

  bookedRanges(itemId: string, fromDate: Date) {
    return this.prisma.loan.findMany({
      where: { itemId, status: { in: [...DATE_HOLDING_STATUSES] }, endDate: { gte: fromDate } },
      select: { startDate: true, endDate: true },
      orderBy: { startDate: "asc" },
    });
  }

  history(loanId: string) {
    return this.prisma.loanStatusChange.findMany({ where: { loanId }, orderBy: { createdAt: "asc" } });
  }

  disputeForLoan(loanId: string) {
    return this.prisma.dispute.findUnique({ where: { loanId } });
  }

  async hasOngoing(itemId: string): Promise<boolean> {
    const n = await this.prisma.loan.count({
      where: { itemId, status: { in: ["APPROVED", "HANDED_OVER", "OVERDUE", "RETURNED", "DISPUTED"] } },
    });
    return n > 0;
  }

  async trustStats(userId: string) {
    const [completedAsLender, completedAsBorrower, returnsAsBorrower, onTimeReturnsAsBorrower] = await this.prisma.$transaction([
      this.prisma.loan.count({ where: { lenderId: userId, status: "COMPLETED" } }),
      this.prisma.loan.count({ where: { borrowerId: userId, status: "COMPLETED" } }),
      this.prisma.loan.count({ where: { borrowerId: userId, returnedAt: { not: null } } }),
      this.prisma.loan.count({ where: { borrowerId: userId, returnedAt: { not: null }, wasOverdue: false } }),
    ]);
    return { completedAsLender, completedAsBorrower, returnsAsBorrower, onTimeReturnsAsBorrower };
  }

  async countsByStatus(): Promise<Partial<Record<LoanStatus, number>>> {
    const groups = await this.prisma.loan.groupBy({ by: ["status"], _count: { _all: true } });
    return Object.fromEntries(groups.map((g) => [g.status, g._count._all]));
  }

  countSince(field: "createdAt" | "completedAt", since: Date) {
    return this.prisma.loan.count({ where: { [field]: { gte: since } } });
  }

  // ── disputes ──

  countOpenDisputes() {
    return this.prisma.dispute.count({ where: { status: "OPEN" } });
  }

  async listDisputes(status: "OPEN" | "RESOLVED" | undefined, page: number, pageSize: number) {
    const where = status ? { status } : {};
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.dispute.findMany({
        where,
        orderBy: [{ status: "asc" }, { createdAt: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.dispute.count({ where }),
    ]);
    return { rows, total };
  }

  findDispute(id: string) {
    return this.prisma.dispute.findUnique({ where: { id }, include: { notes: { orderBy: { createdAt: "asc" } } } });
  }

  addDisputeNote(disputeId: string, authorId: string, body: string) {
    return this.prisma.disputeNote.create({ data: { disputeId, authorId, body } });
  }
}
