// Domain event contracts between the API (publisher) and the notification
// service (consumer). TYPES ONLY: always import with `import type`, so nothing
// from this package exists at runtime and no build step is needed.
//
// Events are self-contained: they carry everything the notifier needs to
// write a message (names, item title, dates), so the notifier never has to
// call back into the API or read its database.

export interface Party {
  id: string;
  name: string;
}

/** Common facts about a loan, included in every loan event. */
export interface LoanFacts {
  loanId: string;
  itemId: string;
  itemTitle: string;
  lender: Party;
  borrower: Party;
  /** YYYY-MM-DD, inclusive */
  startDate: string;
  endDate: string;
  pickupLocation: string;
}

export interface EventPayloads {
  LoanRequested: LoanFacts & { message: string | null };
  LoanApproved: LoanFacts & { note: string | null };
  LoanRejected: LoanFacts & { reason: string | null; automatic: boolean };
  LoanCancelled: LoanFacts & { cancelledBy: "LENDER" | "BORROWER" | "SYSTEM"; reason: string | null };
  ItemHandedOver: LoanFacts;
  ItemReturned: LoanFacts;
  LoanCompleted: LoanFacts & { automatic: boolean };
  LoanDueSoon: LoanFacts & { daysLeft: number };
  LoanOverdue: LoanFacts & { daysOverdue: number };
  LoanDisputed: LoanFacts & { openedBy: "LENDER" | "BORROWER"; reason: string };
  DisputeResolved: LoanFacts & { outcome: string; resolution: string };
}

export type EventType = keyof EventPayloads;

export interface DomainEvent<T extends EventType = EventType> {
  /** Unique event id (UUID). Consumers use it for idempotency. */
  id: string;
  type: T;
  /** ISO timestamp */
  occurredAt: string;
  /** Request/correlation id of the action that caused the event. */
  correlationId: string | null;
  aggregateType: "loan";
  aggregateId: string;
  payload: EventPayloads[T];
}

export type AnyDomainEvent = { [T in EventType]: DomainEvent<T> }[EventType];
