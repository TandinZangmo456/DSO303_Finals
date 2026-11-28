import { randomUUID } from "node:crypto";
import { createInfra } from "./bootstrap.js";
import { buildContainer } from "./container.js";
import { runWithContext } from "./core/request-context.js";

/**
 * Scheduler: a separate process from the API server.
 *
 *   npm run scheduler        → run all jobs once and exit (for an external cron / scheduled task)
 *   npm run scheduler:loop   → run every SCHEDULER_INTERVAL_SECONDS until stopped
 *
 * Jobs (see modules/loans/loans.jobs.ts): mark overdue loans, send due-soon
 * reminders, repeat overdue alerts, expire unanswered requests, auto-complete
 * returned loans; plus housekeeping of expired rows. Everything is idempotent,
 * so overlapping runs are harmless.
 */
const infra = createInfra("scheduler");
const { env, logger, prisma } = infra;
const c = buildContainer(infra);

async function housekeeping() {
  const now = new Date();
  const [buckets, tokens, outbox] = await prisma.$transaction([
    prisma.rateLimitBucket.deleteMany({ where: { resetAt: { lt: now } } }),
    prisma.refreshToken.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - 7 * 86_400_000) } } }),
    // Processed events are kept a week for debugging; DEAD ones are kept until someone looks at them.
    prisma.outboxEvent.deleteMany({ where: { status: "PROCESSED", processedAt: { lt: new Date(now.getTime() - 7 * 86_400_000) } } }),
  ]);
  return { rateLimitBuckets: buckets.count, refreshTokens: tokens.count, outboxEvents: outbox.count };
}

async function runOnce() {
  const runId = `scheduler-${randomUUID()}`;
  // Every event published during this run carries the run id as correlation id.
  return runWithContext({ correlationId: runId }, async () => {
    const started = Date.now();
    try {
      const jobs = await c.loanJobs.runAll();
      const cleaned = await housekeeping();
      logger.info({ jobs, cleaned, ms: Date.now() - started }, "Scheduler run complete");
    } catch (err) {
      logger.error({ err }, "Scheduler run failed");
      process.exitCode = 1;
    }
  });
}

const loop = process.argv.includes("--loop");
let stopping = false;
process.on("SIGTERM", () => (stopping = true));
process.on("SIGINT", () => (stopping = true));

if (loop) {
  logger.info({ intervalSeconds: env.SCHEDULER_INTERVAL_SECONDS }, "Scheduler started in loop mode");
  while (!stopping) {
    await runOnce();
    for (let waited = 0; waited < env.SCHEDULER_INTERVAL_SECONDS && !stopping; waited++) {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  logger.info("Scheduler stopped");
} else {
  await runOnce();
}
await prisma.$disconnect();
