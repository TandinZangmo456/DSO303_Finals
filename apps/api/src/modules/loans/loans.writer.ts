import type { DomainEvent, EventPayloads, EventType, LoanFacts } from "@borrowbox/shared";
import { AppError, conflict } from "../../core/errors.js";
import { formatDateOnly } from "../../core/dates.js";
import { isExclusionViolation, type Loan, type Prisma, type PrismaClient } from "../../core/db.js";
import { createEvent, type EventPublisher } from "../../core/events/event-publisher.js";
import type { ItemsService } from "../items/items.types.js";
import type { UsersService } from "../users/users.types.js";
import { assertTransition, type LoanStatus } from "./loan-states.js";

export class ConcurrentUpdateError extends AppError {
  constructor() {
    super(409, "CONCURRENT_UPDATE", "This loan was just changed by someone else. Refresh and try again.");
  }
}

type EventSpec = { [T in EventType]: { type: T; extra: Omit<EventPayloads[T], keyof LoanFacts> } }[EventType];

export interface LoanChange {
  /** New status, if this change moves the state machine. */
  to?: LoanStatus;
  data?: Prisma.LoanUncheckedUpdateInput;
  actorId: string | null;
  note?: string | null;
  events?: EventSpec[];
  /**
   * Serialise this change with other changes to loans of the same item
   * (transaction-scoped advisory lock). Used by approval: without it, two
   * concurrent approvals that each auto-reject the other would deadlock.
   */
  lockItem?: boolean;
  /** Extra writes that must commit atomically with the change (e.g. create a dispute row). */
  extra?: (tx: Prisma.TransactionClient, loan: Loan) => Promise<void>;
}

/**
 * The ONLY code path that changes a loan after creation. In one transaction:
 *   1. UPDATE ... WHERE id = ? AND version = ?   (optimistic concurrency)
 *   2. append a loan_status_changes audit row
 *   3. run extra writes
 *   4. write domain events to the outbox
 * So the status, its history and its notifications can never disagree.
 *
 * The overlap EXCLUDE constraint is checked by PostgreSQL in step 1; a
 * violation surfaces here and becomes a 409 DATES_UNAVAILABLE.
 */
export class LoanWriter {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly publisher: EventPublisher,
    private readonly items: ItemsService,
    private readonly users: UsersService,
  ) {}

  async apply(loan: Loan, change: LoanChange): Promise<Loan> {
    if (change.to && change.to !== loan.status) assertTransition(loan.status, change.to);
    const facts = change.events?.length ? await this.facts(loan) : null;

    try {
      return await this.prisma.$transaction(async (tx) => {
        if (change.lockItem) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${loan.itemId}))`;
        }
        const { count } = await tx.loan.updateMany({
          where: { id: loan.id, version: loan.version },
          data: { ...change.data, ...(change.to && { status: change.to }), version: { increment: 1 } },
        });
        if (count === 0) throw new ConcurrentUpdateError();

        if (change.to && change.to !== loan.status) {
          await tx.loanStatusChange.create({
            data: { loanId: loan.id, fromStatus: loan.status, toStatus: change.to, actorId: change.actorId, note: change.note ?? null },
          });
        }
        const updated = await tx.loan.findUniqueOrThrow({ where: { id: loan.id } });
        if (change.extra) await change.extra(tx, updated);
        if (facts && change.events) {
          const events = change.events.map((e) => createEvent(e.type, loan.id, { ...facts, ...e.extra } as never) as DomainEvent);
          await this.publisher.publish(events, tx);
        }
        return updated;
      });
    } catch (err) {
      if (isExclusionViolation(err)) {
        throw conflict("Those dates have just been booked by someone else", "DATES_UNAVAILABLE");
      }
      throw err;
    }
  }

  /** Publish an event about a loan without changing it (e.g. on creation). */
  async publish(loan: Loan, events: EventSpec[], tx?: Prisma.TransactionClient): Promise<void> {
    const facts = await this.facts(loan);
    await this.publisher.publish(
      events.map((e) => createEvent(e.type, loan.id, { ...facts, ...e.extra } as never) as DomainEvent),
      tx,
    );
  }

  /** Self-contained facts so the notifier never needs to call back into the API. */
  async facts(loan: Loan): Promise<LoanFacts> {
    const [item, names] = await Promise.all([
      this.items.getBookableItem(loan.itemId),
      this.users.getNames([loan.lenderId, loan.borrowerId]),
    ]);
    return {
      loanId: loan.id,
      itemId: loan.itemId,
      itemTitle: item?.title ?? "an item",
      lender: { id: loan.lenderId, name: names.get(loan.lenderId)?.fullName ?? "Lender" },
      borrower: { id: loan.borrowerId, name: names.get(loan.borrowerId)?.fullName ?? "Borrower" },
      startDate: formatDateOnly(loan.startDate),
      endDate: formatDateOnly(loan.endDate),
      pickupLocation: item?.pickupLocationName ?? "",
    };
  }
}

/** Retries an operation that may hit an optimistic-lock conflict (e.g. both parties confirming at once). */
export async function withConcurrencyRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof ConcurrentUpdateError) || i >= attempts) throw err;
    }
  }
}
