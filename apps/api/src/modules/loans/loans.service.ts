import { AppError, badRequest, conflict, notFound } from "../../core/errors.js";
import { addDays, daysInclusive, parseDateOnly, todayInTimezone } from "../../core/dates.js";
import type { Loan } from "../../core/db.js";
import type { Actor, ItemsService } from "../items/items.types.js";
import type { UsersService } from "../users/users.types.js";
import { assertActionAllowed, LOAN_STATUSES, type LoanAction, type LoanParty } from "./loan-states.js";
import { partyOf, toLoanDto } from "./loans.mappers.js";
import type { LoansRepository } from "./loans.repository.js";
import type {
  DisputeAdminDto,
  DisputeOutcome,
  DisputeReason,
  LoanDetailDto,
  LoanDto,
  LoanListFilter,
  LoanParticipants,
  LoansService,
  LoanStats,
  PartyDto,
} from "./loans.types.js";
import { withConcurrencyRetry, type LoanWriter } from "./loans.writer.js";

export interface LoansConfig {
  timeZone: string;
  /** How far ahead a loan may start. */
  bookingHorizonDays: number;
}

export interface LoanRequestInput {
  itemId: string;
  startDate: string;
  endDate: string;
  message?: string | null;
}

export class DefaultLoansService implements LoansService {
  constructor(
    private readonly repo: LoansRepository,
    private readonly writer: LoanWriter,
    private readonly items: ItemsService,
    private readonly users: UsersService,
    private readonly config: LoansConfig,
  ) {}

  private today() {
    return todayInTimezone(this.config.timeZone);
  }

  // ───────────────────────────── workflow ─────────────────────────────

  async request(borrowerId: string, input: LoanRequestInput): Promise<LoanDto> {
    const start = parseDateOnly(input.startDate);
    const end = parseDateOnly(input.endDate);
    const today = this.today();
    if (end < start) throw badRequest("The end date must be on or after the start date");
    if (start < today) throw badRequest("The start date cannot be in the past");
    if (start > addDays(today, this.config.bookingHorizonDays)) {
      throw badRequest(`Loans can start at most ${this.config.bookingHorizonDays} days from today`);
    }

    const item = await this.items.getBookableItem(input.itemId);
    if (!item || item.status === "REMOVED") throw notFound("Item");
    if (item.ownerId === borrowerId) throw new AppError(400, "CANNOT_BORROW_OWN_ITEM", "You can't borrow your own item");
    if (item.status !== "ACTIVE") throw conflict("This item is not available for borrowing right now", "ITEM_NOT_AVAILABLE");
    const owner = await this.users.getAuthUser(item.ownerId);
    if (!owner || owner.status !== "ACTIVE") throw conflict("This item is not available for borrowing right now", "ITEM_NOT_AVAILABLE");

    const days = daysInclusive(start, end);
    if (days > item.maxLoanDays) {
      throw new AppError(400, "LOAN_TOO_LONG", `This item can be borrowed for at most ${item.maxLoanDays} days`);
    }
    // Friendly early answer. The real guarantee is the DB constraint at approval time.
    if ((await this.repo.findOverlappingHolding(item.id, start, end)).length > 0) {
      throw conflict("The item is already booked for some of those dates", "DATES_UNAVAILABLE");
    }
    if ((await this.repo.countOpenRequestsBy(borrowerId, item.id)) > 0) {
      throw conflict("You already have a pending request for this item", "DUPLICATE_REQUEST");
    }

    const loan = await this.repo.create(
      {
        itemId: item.id,
        borrowerId,
        lenderId: item.ownerId,
        startDate: start,
        endDate: end,
        requestMessage: input.message ?? null,
      },
      // Same transaction: the request and its notification event commit together.
      (tx, created) => this.writer.publish(created, [{ type: "LoanRequested", extra: { message: created.requestMessage } }], tx),
    );
    return this.toDto(loan, borrowerId);
  }

  /**
   * Approve. PostgreSQL's exclusion constraint makes this safe under
   * concurrency: if two overlapping requests are approved at the same instant,
   * exactly one commits and the other gets 409 DATES_UNAVAILABLE. Other
   * pending requests that overlap are then auto-rejected in the same transaction.
   */
  async approve(loanId: string, actorId: string, note?: string | null): Promise<LoanDto> {
    const { loan } = await this.loadForAction(loanId, actorId, "APPROVE");
    if (loan.startDate < this.today()) {
      throw conflict("This request's start date has passed; ask the borrower for new dates", "REQUEST_EXPIRED");
    }
    const item = await this.items.getBookableItem(loan.itemId);
    if (!item || item.status !== "ACTIVE") {
      throw conflict("Resume the listing before approving requests", "ITEM_NOT_AVAILABLE");
    }

    const competing = await this.repo.findOverlappingRequests(loan.itemId, loan.startDate, loan.endDate, loan.id);
    const autoNote = "The item was booked by someone else for overlapping dates";

    const updated = await this.writer.apply(loan, {
      to: "APPROVED",
      lockItem: true,
      actorId,
      note,
      data: { approvedAt: new Date(), decisionNote: note ?? null },
      events: [{ type: "LoanApproved", extra: { note: note ?? null } }],
      extra: async (tx) => {
        for (const other of competing) {
          const { count } = await tx.loan.updateMany({
            where: { id: other.id, status: "REQUESTED" },
            data: { status: "REJECTED", rejectedAt: new Date(), decisionNote: autoNote, version: { increment: 1 } },
          });
          if (count === 0) continue;
          await tx.loanStatusChange.create({
            data: { loanId: other.id, fromStatus: "REQUESTED", toStatus: "REJECTED", actorId: null, note: autoNote },
          });
          await this.writer.publish(other, [{ type: "LoanRejected", extra: { reason: autoNote, automatic: true } }], tx);
        }
      },
    });
    return this.toDto(updated, actorId);
  }

  async reject(loanId: string, actorId: string, reason?: string | null): Promise<LoanDto> {
    const { loan } = await this.loadForAction(loanId, actorId, "REJECT");
    const updated = await this.writer.apply(loan, {
      to: "REJECTED",
      actorId,
      note: reason,
      data: { rejectedAt: new Date(), decisionNote: reason ?? null },
      events: [{ type: "LoanRejected", extra: { reason: reason ?? null, automatic: false } }],
    });
    return this.toDto(updated, actorId);
  }

  async cancel(loanId: string, actorId: string, reason?: string | null): Promise<LoanDto> {
    const { loan, party } = await this.loadForAction(loanId, actorId, "CANCEL");
    const updated = await this.writer.apply(loan, {
      to: "CANCELLED",
      actorId,
      note: reason,
      data: { cancelledAt: new Date(), cancelledById: actorId, cancelReason: reason ?? null },
      events: [{ type: "LoanCancelled", extra: { cancelledBy: party, reason: reason ?? null } }],
    });
    return this.toDto(updated, actorId);
  }

  /** Each side confirms; the loan becomes HANDED_OVER when both have. */
  async confirmHandover(loanId: string, actorId: string): Promise<LoanDto> {
    return withConcurrencyRetry(async () => {
      const { loan, party } = await this.loadForAction(loanId, actorId, "CONFIRM_HANDOVER");
      const now = new Date();
      const lenderAt = party === "LENDER" ? now : loan.lenderHandoverConfirmedAt;
      const borrowerAt = party === "BORROWER" ? now : loan.borrowerHandoverConfirmedAt;
      const both = lenderAt !== null && borrowerAt !== null;
      const updated = await this.writer.apply(loan, {
        to: both ? "HANDED_OVER" : undefined,
        actorId,
        data: {
          lenderHandoverConfirmedAt: lenderAt,
          borrowerHandoverConfirmedAt: borrowerAt,
          ...(both && { handedOverAt: now }),
        },
        events: both ? [{ type: "ItemHandedOver", extra: {} }] : [],
      });
      return this.toDto(updated, actorId);
    });
  }

  /** Each side confirms; the loan becomes RETURNED when both have. */
  async confirmReturn(loanId: string, actorId: string): Promise<LoanDto> {
    return withConcurrencyRetry(async () => {
      const { loan, party } = await this.loadForAction(loanId, actorId, "CONFIRM_RETURN");
      const now = new Date();
      const lenderAt = party === "LENDER" ? now : loan.lenderReturnConfirmedAt;
      const borrowerAt = party === "BORROWER" ? now : loan.borrowerReturnConfirmedAt;
      const both = lenderAt !== null && borrowerAt !== null;
      const updated = await this.writer.apply(loan, {
        to: both ? "RETURNED" : undefined,
        actorId,
        data: {
          lenderReturnConfirmedAt: lenderAt,
          borrowerReturnConfirmedAt: borrowerAt,
          ...(both && { returnedAt: now }),
        },
        events: both ? [{ type: "ItemReturned", extra: {} }] : [],
      });
      return this.toDto(updated, actorId);
    });
  }

  /** Lender confirms the returned item is in good order. */
  async complete(loanId: string, actorId: string): Promise<LoanDto> {
    const { loan } = await this.loadForAction(loanId, actorId, "COMPLETE");
    const updated = await this.writer.apply(loan, {
      to: "COMPLETED",
      actorId,
      data: { completedAt: new Date() },
      events: [{ type: "LoanCompleted", extra: { automatic: false } }],
    });
    return this.toDto(updated, actorId);
  }

  async openDispute(
    loanId: string,
    actorId: string,
    input: { reason: DisputeReason; description: string },
  ): Promise<LoanDetailDto> {
    const { loan, party } = await this.loadForAction(loanId, actorId, "DISPUTE");
    await this.writer.apply(loan, {
      to: "DISPUTED",
      actorId,
      note: `Dispute opened: ${input.reason}`,
      events: [{ type: "LoanDisputed", extra: { openedBy: party, reason: input.reason } }],
      extra: async (tx) => {
        await tx.dispute.create({
          data: {
            loanId: loan.id,
            openedById: actorId,
            reason: input.reason,
            description: input.description,
            statusBeforeDispute: loan.status,
          },
        });
      },
    });
    return this.get(loanId, { userId: actorId, role: "STUDENT" });
  }

  // ───────────────────────────── queries ─────────────────────────────

  async get(loanId: string, viewer: Actor): Promise<LoanDetailDto> {
    const loan = await this.repo.findById(loanId);
    if (!loan) throw notFound("Loan");
    if (!partyOf(loan, viewer.userId) && viewer.role !== "ADMIN") throw notFound("Loan");

    const [history, dispute] = await Promise.all([this.repo.history(loanId), this.repo.disputeForLoan(loanId)]);
    const names = await this.names([
      loan.lenderId,
      loan.borrowerId,
      ...history.map((h) => h.actorId).filter((x): x is string => !!x),
      ...(dispute ? [dispute.openedById] : []),
    ]);
    const base = await this.toDto(loan, viewer.userId, names);
    return {
      ...base,
      history: history.map((h) => ({
        fromStatus: h.fromStatus,
        toStatus: h.toStatus,
        actor: h.actorId ? (names.get(h.actorId) ?? null) : null,
        note: h.note,
        createdAt: h.createdAt,
      })),
      dispute: dispute
        ? {
            id: dispute.id,
            reason: dispute.reason,
            description: dispute.description,
            status: dispute.status,
            outcome: dispute.outcome,
            resolution: dispute.resolution,
            openedBy: names.get(dispute.openedById) ?? null,
            createdAt: dispute.createdAt,
            resolvedAt: dispute.resolvedAt,
          }
        : null,
    };
  }

  async list(userId: string, filter: LoanListFilter) {
    const { rows, total } = await this.repo.list(userId, filter);
    return {
      loans: await this.toDtos(rows, userId),
      page: filter.page,
      pageSize: filter.pageSize,
      total,
      totalPages: Math.ceil(total / filter.pageSize),
    };
  }

  /** Booked (date-holding) ranges from today on, for the item page calendar. */
  async bookedDates(itemId: string) {
    const rows = await this.repo.bookedRanges(itemId, this.today());
    return rows.map((r) => ({ startDate: r.startDate.toISOString().slice(0, 10), endDate: r.endDate.toISOString().slice(0, 10) }));
  }

  async getParticipants(loanId: string): Promise<LoanParticipants | null> {
    const loan = await this.repo.findById(loanId);
    return loan ? { id: loan.id, status: loan.status, lenderId: loan.lenderId, borrowerId: loan.borrowerId } : null;
  }

  getTrustStats(userId: string) {
    return this.repo.trustStats(userId);
  }

  async stats(): Promise<LoanStats> {
    const since = addDays(new Date(), -30);
    const [counts, createdLast30Days, completedLast30Days, openDisputes] = await Promise.all([
      this.repo.countsByStatus(),
      this.repo.countSince("createdAt", since),
      this.repo.countSince("completedAt", since),
      this.repo.countOpenDisputes(),
    ]);
    const byStatus = Object.fromEntries(LOAN_STATUSES.map((s) => [s, counts[s] ?? 0])) as LoanStats["byStatus"];
    return { byStatus, overdue: byStatus.OVERDUE, createdLast30Days, completedLast30Days, openDisputes };
  }

  // ───────────────────────────── hooks for other modules ─────────────────────────────

  hasOngoingLoans(itemId: string) {
    return this.repo.hasOngoing(itemId);
  }

  /** A listing was removed: cancel pending requests (and, for moderation, approved loans not yet handed over). */
  async withdrawItem(itemId: string, reason: string, opts: { includeApproved: boolean }) {
    const loans = await this.repo.findMany({
      itemId,
      status: { in: opts.includeApproved ? ["REQUESTED", "APPROVED"] : ["REQUESTED"] },
    });
    return this.systemCancel(loans, reason);
  }

  /** A user was suspended: cancel their loans that haven't started yet, on both sides. */
  async handleUserSuspended(userId: string) {
    const loans = await this.repo.findMany({
      OR: [{ borrowerId: userId }, { lenderId: userId }],
      status: { in: ["REQUESTED", "APPROVED"] },
    });
    return this.systemCancel(loans, "Cancelled because an account involved was suspended");
  }

  private async systemCancel(loans: Loan[], reason: string): Promise<number> {
    let n = 0;
    for (const loan of loans) {
      try {
        await this.writer.apply(loan, {
          to: "CANCELLED",
          actorId: null,
          note: reason,
          data: { cancelledAt: new Date(), cancelReason: reason },
          events: [{ type: "LoanCancelled", extra: { cancelledBy: "SYSTEM", reason } }],
        });
        n++;
      } catch {
        // Changed concurrently (e.g. just rejected); nothing to cancel.
      }
    }
    return n;
  }

  // ───────────────────────────── disputes (admin) ─────────────────────────────

  async listDisputes(status: "OPEN" | "RESOLVED" | undefined, page: number, pageSize: number, adminId: string) {
    const { rows, total } = await this.repo.listDisputes(status, page, pageSize);
    const loans = await this.repo.findMany({ id: { in: rows.map((r) => r.loanId) } });
    const loanDtos = new Map((await this.toDtos(loans, adminId)).map((l) => [l.id, l]));
    const names = await this.names(rows.map((r) => r.openedById));
    return {
      disputes: rows.map((d) => ({
        id: d.id,
        reason: d.reason,
        status: d.status,
        outcome: d.outcome,
        openedBy: names.get(d.openedById) ?? null,
        createdAt: d.createdAt,
        resolvedAt: d.resolvedAt,
        loan: loanDtos.get(d.loanId) ?? null,
      })),
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  async getDispute(disputeId: string, adminId: string): Promise<DisputeAdminDto> {
    const d = await this.repo.findDispute(disputeId);
    if (!d) throw notFound("Dispute");
    const loan = await this.repo.findById(d.loanId);
    if (!loan) throw notFound("Loan");
    const names = await this.names([
      loan.lenderId,
      loan.borrowerId,
      d.openedById,
      ...(d.resolvedById ? [d.resolvedById] : []),
      ...d.notes.map((n) => n.authorId),
    ]);
    return {
      id: d.id,
      reason: d.reason,
      description: d.description,
      status: d.status,
      outcome: d.outcome,
      resolution: d.resolution,
      statusBeforeDispute: d.statusBeforeDispute,
      openedBy: names.get(d.openedById) ?? null,
      resolvedBy: d.resolvedById ? (names.get(d.resolvedById) ?? null) : null,
      createdAt: d.createdAt,
      resolvedAt: d.resolvedAt,
      loan: await this.toDto(loan, adminId, names),
      notes: d.notes.map((n) => ({ id: n.id, author: names.get(n.authorId) ?? null, body: n.body, createdAt: n.createdAt })),
    };
  }

  async addDisputeNote(disputeId: string, adminId: string, body: string) {
    const d = await this.repo.findDispute(disputeId);
    if (!d) throw notFound("Dispute");
    await this.repo.addDisputeNote(disputeId, adminId, body);
    return this.getDispute(disputeId, adminId);
  }

  /** Admin closes a dispute with an outcome; the loan becomes COMPLETED. */
  async resolveDispute(disputeId: string, adminId: string, input: { outcome: DisputeOutcome; resolution: string }) {
    const d = await this.repo.findDispute(disputeId);
    if (!d) throw notFound("Dispute");
    if (d.status === "RESOLVED") throw conflict("This dispute is already resolved", "DISPUTE_RESOLVED");
    const loan = await this.repo.findById(d.loanId);
    if (!loan) throw notFound("Loan");

    await this.writer.apply(loan, {
      to: "COMPLETED",
      actorId: adminId,
      note: `Dispute resolved: ${input.outcome}`,
      data: { completedAt: new Date() },
      events: [{ type: "DisputeResolved", extra: { outcome: input.outcome, resolution: input.resolution } }],
      extra: async (tx) => {
        const { count } = await tx.dispute.updateMany({
          where: { id: d.id, status: "OPEN" },
          data: { status: "RESOLVED", outcome: input.outcome, resolution: input.resolution, resolvedById: adminId, resolvedAt: new Date() },
        });
        if (count === 0) throw conflict("This dispute is already resolved", "DISPUTE_RESOLVED");
      },
    });
    return this.getDispute(disputeId, adminId);
  }

  // ───────────────────────────── helpers ─────────────────────────────

  private async loadForAction(loanId: string, actorId: string, action: LoanAction): Promise<{ loan: Loan; party: LoanParty }> {
    const loan = await this.repo.findById(loanId);
    const party = loan ? partyOf(loan, actorId) : null;
    // Non-participants get 404 rather than 403, so loan ids can't be probed.
    if (!loan || !party) throw notFound("Loan");
    assertActionAllowed(loan, party, action);
    return { loan, party };
  }

  private async names(ids: string[]): Promise<Map<string, PartyDto>> {
    return this.users.getNames(ids);
  }

  private async toDto(loan: Loan, viewerId: string, names?: Map<string, PartyDto>): Promise<LoanDto> {
    const [items, n] = await Promise.all([
      this.items.getSummaries([loan.itemId]),
      names ?? this.names([loan.lenderId, loan.borrowerId]),
    ]);
    return toLoanDto(loan, viewerId, items.get(loan.itemId), n);
  }

  private async toDtos(loans: Loan[], viewerId: string): Promise<LoanDto[]> {
    const [items, names] = await Promise.all([
      this.items.getSummaries(loans.map((l) => l.itemId)),
      this.names(loans.flatMap((l) => [l.lenderId, l.borrowerId])),
    ]);
    return loans.map((l) => toLoanDto(l, viewerId, items.get(l.itemId), names));
  }
}
