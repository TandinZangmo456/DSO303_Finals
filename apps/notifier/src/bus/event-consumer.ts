import type { AnyDomainEvent } from "@borrowbox/shared";

export type EventHandler = (event: AnyDomainEvent) => Promise<void>;

/**
 * Port for receiving domain events. The local adapter polls the API's
 * transactional outbox table; a managed-queue adapter (SQS, Pub/Sub,
 * RabbitMQ...) would implement the same interface.
 *
 * Contract: at-least-once delivery. A handler may see the same event more
 * than once (crash after handling but before acknowledging), so handlers
 * must be idempotent. Ours is (see notifications/event-handler.ts).
 */
export interface EventConsumer {
  /** Claims and handles one batch; returns how many events were processed. */
  poll(handler: EventHandler): Promise<number>;
  close(): Promise<void>;
}

/** Called when an event exhausted its retries. */
export type DeadLetterSink = (event: { id: string; type: string; payload: unknown }, error: string, attempts: number) => Promise<void>;
