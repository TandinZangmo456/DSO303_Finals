import { randomUUID } from "node:crypto";
import type { DomainEvent, EventPayloads, EventType } from "@borrowbox/shared";
import type { DbClient } from "../db.js";
import { getCorrelationId } from "../request-context.js";

/**
 * Port used by domain services to announce that something happened.
 * The API never talks to Telegram (or any notification channel) directly:
 * it publishes events and a separate worker reacts to them.
 *
 * `tx` lets the caller publish inside its own database transaction, so the
 * event is stored if and only if the state change commits.
 */
export interface EventPublisher {
  publish(events: DomainEvent[], tx?: DbClient): Promise<void>;
}

/** Builds an event envelope, stamping the current request's correlation id. */
export function createEvent<T extends EventType>(
  type: T,
  aggregateId: string,
  payload: EventPayloads[T],
): DomainEvent<T> {
  return {
    id: randomUUID(),
    type,
    occurredAt: new Date().toISOString(),
    correlationId: getCorrelationId() ?? null,
    aggregateType: "loan",
    aggregateId,
    payload,
  };
}
