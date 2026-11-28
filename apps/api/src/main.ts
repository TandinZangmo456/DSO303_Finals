import { createApp } from "./app.js";
import { createInfra } from "./bootstrap.js";
import { buildContainer } from "./container.js";
import { JobsConsumer } from "./core/aws/jobs-consumer.js";
import { OutboxSqsRelay } from "./core/aws/outbox-sqs-relay.js";
import { loadAwsSecrets } from "./core/aws/secrets.js";
import { housekeeping } from "./core/housekeeping.js";

// On AWS: pull DATABASE_URL / JWT secret / origin-verify token from Secrets
// Manager into process.env before the config is validated. No-op locally.
await loadAwsSecrets();

const infra = createInfra("api");
const { env, logger, prisma } = infra;

const container = buildContainer(infra);
const app = createApp(container);
const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, "API listening");
});

// Background workers, only when their queues are configured (AWS).
const region = process.env.AWS_REGION;
const relay = env.EVENTS_QUEUE_URL ? new OutboxSqsRelay(prisma, env.EVENTS_QUEUE_URL, logger, region) : undefined;
const jobs = env.JOBS_QUEUE_URL
  ? new JobsConsumer(
      env.JOBS_QUEUE_URL,
      async () => ({ jobs: await container.loanJobs.runAll(), cleaned: await housekeeping(prisma) }),
      logger,
      region,
    )
  : undefined;
void relay?.run();
void jobs?.run();

// Graceful shutdown: on SIGTERM (sent by orchestrators before stopping an
// instance) stop accepting connections, finish in-flight requests, then close
// the DB pool.
let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "Shutting down");
  relay?.stop();
  jobs?.stop();
  const force = setTimeout(() => process.exit(1), 10_000);
  force.unref();
  server.close(async () => {
    await prisma.$disconnect();
    logger.info("Shutdown complete");
    process.exit(0);
  });
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("unhandledRejection", (reason) => logger.error({ err: reason }, "Unhandled promise rejection"));
