import { randomUUID } from "node:crypto";
import { SendMessageBatchCommand, SQSClient } from "@aws-sdk/client-sqs";
import type { Logger } from "pino";
import type { PrismaClient } from "../db.js";

interface OutboxRow {
  id: string;
  type: string;
  aggregate_id: string;
  payload: { payload?: { lender?: { id: string }; borrower?: { id: string } } } & Record<string, unknown>;
  attempts: number;
}

const BATCH = 10; // SQS SendMessageBatch maximum
const MAX_ATTEMPTS = 8;

/**
 * Transactional outbox -> Amazon SQS FIFO relay (AWS deployment only).
 *
 * The API still writes events into outbox_events inside the same DB
 * transaction as the business change (so an event is never lost and never
 * sent for a rolled-back change). This loop then forwards PENDING rows to SQS:
 *
 *   - FOR UPDATE SKIP LOCKED: every API instance runs the relay; each row is
 *     claimed by exactly one of them.
 *   - MessageGroupId = loanId: events of one loan are delivered in order.
 *   - MessageDeduplicationId = event id: if we crash after sending but before
 *     marking the row, the resend within 5 minutes is dropped by SQS.
 *   - Recipients' email addresses are added here, because the Lambda has no
 *     database access (it runs outside the VPC by design).
 */
export class OutboxSqsRelay {
  private readonly sqs: SQSClient;
  private readonly workerId = `relay-${randomUUID().slice(0, 8)}`;
  private stopped = false;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly queueUrl: string,
    private readonly logger: Logger,
    region?: string,
  ) {
    this.sqs = new SQSClient({ region });
  }

  /** Runs until stop(): poll fast while there is work, back off when idle. */
  async run(): Promise<void> {
    this.logger.info({ workerId: this.workerId }, "Outbox relay started");
    while (!this.stopped) {
      let n = 0;
      try {
        n = await this.relayOnce();
      } catch (err) {
        this.logger.error({ err }, "Outbox relay iteration failed");
      }
      if (n < BATCH) await sleep(n === 0 ? 2000 : 200);
    }
  }

  stop(): void {
    this.stopped = true;
  }

  async relayOnce(): Promise<number> {
    const rows = await this.prisma.$queryRaw<OutboxRow[]>`
      UPDATE outbox_events
         SET status = 'PROCESSING', locked_at = now(), locked_by = ${this.workerId}, attempts = attempts + 1
       WHERE id IN (
         SELECT id FROM outbox_events
          WHERE (status = 'PENDING' AND available_at <= now())
             OR (status = 'PROCESSING' AND locked_at < now() - interval '5 minutes')
          ORDER BY occurred_at
          LIMIT ${BATCH}
          FOR UPDATE SKIP LOCKED)
      RETURNING id, type, aggregate_id, payload, attempts`;
    if (rows.length === 0) return 0;

    const userIds = new Set<string>();
    for (const r of rows) {
      const p = r.payload.payload;
      if (p?.lender?.id) userIds.add(p.lender.id);
      if (p?.borrower?.id) userIds.add(p.borrower.id);
    }
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...userIds] } },
      select: { id: true, email: true, fullName: true },
    });
    const byId = new Map(users.map((u) => [u.id, { email: u.email, name: u.fullName }]));

    // RETURNING order is not guaranteed; keep per-loan order for the FIFO group.
    rows.sort((a, b) => String(a.payload.occurredAt).localeCompare(String(b.payload.occurredAt)));

    const res = await this.sqs.send(
      new SendMessageBatchCommand({
        QueueUrl: this.queueUrl,
        Entries: rows.map((r, i) => {
          const p = r.payload.payload;
          const recipients = Object.fromEntries(
            [p?.lender?.id, p?.borrower?.id].filter((id): id is string => !!id && byId.has(id)).map((id) => [id, byId.get(id)]),
          );
          return {
            Id: String(i),
            MessageBody: JSON.stringify({ ...r.payload, recipients }),
            MessageGroupId: r.aggregate_id,
            MessageDeduplicationId: r.id,
            MessageAttributes: { eventType: { DataType: "String", StringValue: r.type } },
          };
        }),
      }),
    );

    const ok = (res.Successful ?? []).map((s) => rows[Number(s.Id)]!.id);
    if (ok.length) {
      await this.prisma.$executeRaw`
        UPDATE outbox_events
           SET status = 'PROCESSED', processed_at = now(), locked_at = NULL, locked_by = NULL, last_error = NULL
         WHERE id = ANY(${ok}::uuid[])`;
    }
    for (const f of res.Failed ?? []) {
      const row = rows[Number(f.Id)]!;
      const dead = row.attempts >= MAX_ATTEMPTS;
      const msg = `${f.Code}: ${f.Message ?? ""}`.slice(0, 2000);
      await this.prisma.$executeRaw`
        UPDATE outbox_events
           SET status = ${dead ? "DEAD" : "PENDING"}::"OutboxStatus", last_error = ${msg},
               locked_at = NULL, locked_by = NULL,
               available_at = now() + make_interval(secs => ${Math.min(2 ** row.attempts * 5, 900)})
         WHERE id = ${row.id}::uuid`;
      this.logger.warn({ eventId: row.id, type: row.type, code: f.Code, dead }, "SQS rejected outbox event");
    }
    this.logger.debug({ sent: ok.length, failed: res.Failed?.length ?? 0 }, "Outbox relay batch");
    return rows.length;
  }
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
