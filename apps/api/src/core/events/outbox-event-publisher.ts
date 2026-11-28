import type { DomainEvent } from "@borrowbox/shared";
import type { DbClient, Prisma, PrismaClient } from "../db.js";
import type { EventPublisher } from "./event-publisher.js";

/**
 * Local event-bus adapter: the transactional outbox pattern.
 *
 * Events are INSERTed into `outbox_events` using the caller's transaction.
 * That's a fast local write, so a slow or broken Telegram API can never slow
 * down or fail a borrowing action. The notification service polls this table
 * (SELECT ... FOR UPDATE SKIP LOCKED), handles each event, and marks it done.
 *
 * Swapping to a managed queue later: keep writing here, and add a small relay
 * that forwards PENDING rows to the queue (still transactional), or replace
 * this class entirely if the queue supports transactional sends.
 */
export class OutboxEventPublisher implements EventPublisher {
  constructor(private readonly prisma: PrismaClient) {}

  async publish(events: DomainEvent[], tx?: DbClient): Promise<void> {
    if (events.length === 0) return;
    const db = tx ?? this.prisma;
    await db.outboxEvent.createMany({
      data: events.map((e) => ({
        id: e.id,
        type: e.type,
        aggregateType: e.aggregateType,
        aggregateId: e.aggregateId,
        payload: e as unknown as Prisma.InputJsonValue,
        correlationId: e.correlationId,
        occurredAt: new Date(e.occurredAt),
      })),
    });
  }
}

/** Test double that records published events. */
export class InMemoryEventPublisher implements EventPublisher {
  readonly events: DomainEvent[] = [];
  async publish(events: DomainEvent[]): Promise<void> {
    this.events.push(...events);
  }
}
