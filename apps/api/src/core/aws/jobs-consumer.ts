import { DeleteMessageCommand, ReceiveMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import type { Logger } from "pino";
import { runWithContext } from "../request-context.js";

/**
 * Consumes "run-loan-jobs" ticks that EventBridge Scheduler drops into the
 * jobs queue every 15 minutes (replaces the local `npm run scheduler` cron).
 *
 * Every API instance long-polls the queue, but SQS hands each message to only
 * one of them (visibility timeout), so jobs run once per tick, on whichever
 * instance is free. The message is deleted only after the jobs succeed; on a
 * crash or error it reappears and is retried (max 3 receives, then the DLQ,
 * which has a CloudWatch alarm). The jobs are idempotent, so a retry is safe.
 */
export class JobsConsumer {
  private readonly sqs: SQSClient;
  private stopped = false;

  constructor(
    private readonly queueUrl: string,
    private readonly runJobs: () => Promise<unknown>,
    private readonly logger: Logger,
    region?: string,
  ) {
    this.sqs = new SQSClient({ region });
  }

  async run(): Promise<void> {
    this.logger.info("Jobs consumer started");
    while (!this.stopped) {
      try {
        await this.pollOnce();
      } catch (err) {
        this.logger.error({ err }, "Jobs consumer poll failed");
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  }

  stop(): void {
    this.stopped = true;
  }

  async pollOnce(): Promise<void> {
    const res = await this.sqs.send(
      new ReceiveMessageCommand({ QueueUrl: this.queueUrl, MaxNumberOfMessages: 1, WaitTimeSeconds: 20 }),
    );
    for (const msg of res.Messages ?? []) {
      const correlationId = `scheduler-${msg.MessageId}`;
      await runWithContext({ correlationId }, async () => {
        const started = Date.now();
        const result = await this.runJobs();
        await this.sqs.send(new DeleteMessageCommand({ QueueUrl: this.queueUrl, ReceiptHandle: msg.ReceiptHandle }));
        this.logger.info({ result, ms: Date.now() - started }, "Scheduled jobs run complete");
      });
    }
  }
}
