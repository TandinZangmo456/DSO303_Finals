import { randomUUID } from "node:crypto";
import pg from "pg";
import type { AnyDomainEvent } from "@borrowbox/shared";
import type { Logger } from "pino";
import { runWithContext } from "../context.js";
import { backoffSeconds } from "../notifications/backoff.js";
import type { DeadLetterSink, EventConsumer, EventHandler } from "./event-consumer.js";

interface OutboxRow {
  id: string;
  type: string;
  payload: AnyDomainEvent;
  attempts: number;
  correlation_id: string | null;
}

export interface OutboxConsumerOptions {
  batchSize: number;
  maxAttempts: number;
  retryBaseSeconds: number;
  /** A PROCESSING row locked longer than this is assumed abandoned (worker crashed) and reclaimed. */
  lockTimeoutSeconds?: number;
}

/**
 * Local event-bus adapter: consumes the API's `outbox_events` table.
 *
 * Claiming uses `FOR UPDATE SKIP LOCKED`, so any number of notifier
 * instances can poll at once: each row is claimed by exactly one of them,
 * and nobody waits on rows another worker holds.
 *
 * Failure handling per event: retry with exponential backoff (available_at
 * is pushed into the future); after maxAttempts the row becomes DEAD and is
 * copied to the dead-letter store.
 */
export class PostgresOutboxConsumer implements EventConsumer {
  private readonly pool: pg.Pool;
  private readonly workerId = `notifier-${randomUUID().slice(0, 8)}`;

  constructor(
    connectionString: string,
    private readonly opts: OutboxConsumerOptions,
    private readonly deadLetter: DeadLetterSink,
    private readonly logger: Logger,
  ) {
    this.pool = new pg.Pool({ connectionString, max: 3 });
  }

  async poll(handler: EventHandler): Promise<number> {
    const { rows } = await this.pool.query<OutboxRow>(
      `UPDATE outbox_events
          SET status = 'PROCESSING', locked_at = now(), locked_by = $1, attempts = attempts + 1
        WHERE id IN (
          SELECT id FROM outbox_events
           WHERE (status = 'PENDING' AND available_at <= now())
              OR (status = 'PROCESSING' AND locked_at < now() - make_interval(secs => $3))
           ORDER BY occurred_at
           LIMIT $2
           FOR UPDATE SKIP LOCKED)
      RETURNING id, type, payload, attempts, correlation_id`,
      [this.workerId, this.opts.batchSize, this.opts.lockTimeoutSeconds ?? 300],
    );

    for (const row of rows) {
      await runWithContext({ correlationId: row.correlation_id ?? undefined, eventId: row.id }, () => this.process(row, handler));
    }
    return rows.length;
  }

  private async process(row: OutboxRow, handler: EventHandler): Promise<void> {
    try {
      await handler(row.payload);
      await this.pool.query(
        `UPDATE outbox_events SET status = 'PROCESSED', processed_at = now(), locked_at = NULL, locked_by = NULL, last_error = NULL WHERE id = $1`,
        [row.id],
      );
      this.logger.debug({ type: row.type }, "Event processed");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (row.attempts >= this.opts.maxAttempts) {
        await this.pool.query(
          `UPDATE outbox_events SET status = 'DEAD', last_error = $2, locked_at = NULL, locked_by = NULL WHERE id = $1`,
          [row.id, message.slice(0, 2000)],
        );
        await this.deadLetter({ id: row.id, type: row.type, payload: row.payload }, message, row.attempts);
        this.logger.error({ err, type: row.type, attempts: row.attempts }, "Event moved to dead letter");
      } else {
        const delay = backoffSeconds(row.attempts, this.opts.retryBaseSeconds);
        await this.pool.query(
          `UPDATE outbox_events
              SET status = 'PENDING', last_error = $2, locked_at = NULL, locked_by = NULL,
                  available_at = now() + make_interval(secs => $3)
            WHERE id = $1`,
          [row.id, message.slice(0, 2000), delay],
        );
        this.logger.warn({ err, type: row.type, attempts: row.attempts, retryInSeconds: Math.round(delay) }, "Event failed, will retry");
      }
    }
  }

  async ping(): Promise<void> {
    await this.pool.query("SELECT 1");
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
