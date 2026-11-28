import type { AnyDomainEvent } from "@borrowbox/shared";
import type { Logger } from "pino";
import { z } from "zod";
import type { PrismaClient } from "../db.js";
import { render } from "./templates.js";

const envelope = z.object({
  id: z.uuid(),
  type: z.string().min(1),
  correlationId: z.string().nullable().optional(),
  payload: z.object({
    loanId: z.uuid(),
    lender: z.object({ id: z.uuid(), name: z.string() }),
    borrower: z.object({ id: z.uuid(), name: z.string() }),
  }).passthrough(),
}).passthrough();

/**
 * Turns an event into queued notifications, exactly once.
 *
 * Idempotency, in one transaction:
 *  1. INSERT the event id into processed_events ... ON CONFLICT DO NOTHING.
 *     0 rows inserted = already handled (or being handled by another worker,
 *     which we wait for) → stop.
 *  2. Insert one notification per recipient. dedupe_key is unique as a
 *     second safety net.
 * The actual Telegram call happens later in the sender, so a slow Telegram
 * never holds up event processing.
 */
export class NotificationEventHandler {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly webAppUrl: string,
    private readonly logger: Logger,
  ) {}

  handle = async (raw: AnyDomainEvent): Promise<void> => {
    const parsed = envelope.safeParse(raw);
    if (!parsed.success) {
      // A malformed event will never succeed; throwing lets the bus retry and
      // eventually dead-letter it, where a human can look at it.
      throw new Error(`Malformed event: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`);
    }
    const event = raw;
    const notes = render(event, this.webAppUrl);
    if (notes.length === 0) this.logger.warn({ type: event.type }, "No template for event type; ignoring");

    const created = await this.prisma.$transaction(async (tx) => {
      const first = await tx.processedEvent.createMany({
        data: [{ eventId: event.id, eventType: event.type, correlationId: event.correlationId ?? null }],
        skipDuplicates: true,
      });
      if (first.count === 0) return -1;
      const res = await tx.notification.createMany({
        data: notes.map((n) => ({
          eventId: event.id,
          eventType: event.type,
          userId: n.userId,
          template: n.template,
          dedupeKey: `${event.id}:${n.userId}:${n.template}`,
          text: n.text,
          correlationId: event.correlationId ?? null,
        })),
        skipDuplicates: true,
      });
      return res.count;
    });

    if (created === -1) this.logger.info({ type: event.type }, "Duplicate event ignored");
    else this.logger.info({ type: event.type, notifications: created }, "Event handled");
  };
}
