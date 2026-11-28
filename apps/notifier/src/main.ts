import { PostgresOutboxConsumer } from "./bus/postgres-outbox-consumer.js";
import { loadConfig } from "./config.js";
import { createPrisma, type Prisma } from "./db.js";
import { createServer } from "./http/server.js";
import { createLogger } from "./logger.js";
import { NotificationEventHandler } from "./notifications/event-handler.js";
import { NotificationSender } from "./notifications/sender.js";
import { BotUpdateHandler } from "./telegram/bot.js";
import { HttpTelegramApi } from "./telegram/telegram-api.js";
import { sleep, TelegramUpdatePoller } from "./telegram/update-poller.js";

/**
 * Notification service process. Runs, concurrently:
 *   1. event loop:   outbox → NotificationEventHandler → notifications table
 *   2. sender loop:  notifications table → Telegram (retries, dead letters)
 *   3. bot updates:  /start <code> linking (long polling or webhook)
 *   4. HTTP server:  health checks, internal API, webhook endpoint
 */
const config = loadConfig();
const logger = createLogger({ level: config.LOG_LEVEL, pretty: config.LOG_PRETTY });
const prisma = createPrisma(config.NOTIFY_DATABASE_URL);
const telegram = config.TELEGRAM_BOT_TOKEN ? new HttpTelegramApi(config.TELEGRAM_BOT_TOKEN) : null;
if (!telegram) logger.warn("TELEGRAM_BOT_TOKEN not set: notifications will be recorded but not delivered");

const consumer = new PostgresOutboxConsumer(
  config.EVENT_BUS_DATABASE_URL,
  { batchSize: config.OUTBOX_BATCH_SIZE, maxAttempts: config.OUTBOX_MAX_ATTEMPTS, retryBaseSeconds: config.RETRY_BASE_SECONDS },
  async (event, error, attempts) => {
    await prisma.deadLetter.create({
      data: { source: "EVENT", referenceId: event.id, payload: event as unknown as Prisma.InputJsonValue, error, attempts },
    });
  },
  logger,
);
const handler = new NotificationEventHandler(prisma, config.WEB_APP_URL, logger);
const sender = new NotificationSender(
  prisma,
  telegram,
  {
    batchSize: config.SEND_BATCH_SIZE,
    maxAttempts: config.NOTIFY_MAX_ATTEMPTS,
    retryBaseSeconds: config.RETRY_BASE_SECONDS,
    logMessages: config.NOTIFY_LOG_MESSAGES,
  },
  logger,
);
const bot = telegram ? new BotUpdateHandler(prisma, telegram, config.TELEGRAM_LINK_SECRET, logger) : undefined;

let stopping = false;

/** Runs `step` forever; sleeps when there was nothing to do, keeps going on errors. */
async function loop(name: string, step: () => Promise<number>, idleMs: number) {
  while (!stopping) {
    try {
      const n = await step();
      if (n === 0) await sleep(idleMs, () => stopping);
    } catch (err) {
      logger.error({ err: (err as Error).message, loop: name }, "Worker loop error");
      await sleep(Math.max(idleMs, 2000), () => stopping);
    }
  }
}

const server = createServer({
  prisma,
  logger,
  internalToken: config.INTERNAL_API_TOKEN,
  webhookSecret: config.TELEGRAM_MODE === "webhook" ? config.TELEGRAM_WEBHOOK_SECRET : undefined,
  bot,
  readinessChecks: [() => consumer.ping()],
}).listen(config.PORT, () => logger.info({ port: config.PORT, telegramMode: config.TELEGRAM_MODE }, "Notifier listening"));

const tasks: Promise<unknown>[] = [
  loop("events", () => consumer.poll(handler.handle), config.OUTBOX_POLL_INTERVAL_MS),
  loop("sender", () => sender.tick(), config.SEND_POLL_INTERVAL_MS),
];

let poller: TelegramUpdatePoller | undefined;
if (telegram && bot) {
  if (config.TELEGRAM_MODE === "polling") {
    poller = new TelegramUpdatePoller(config.NOTIFY_DATABASE_URL, prisma, telegram, bot, logger);
    tasks.push(poller.run());
  } else if (config.TELEGRAM_MODE === "webhook") {
    await telegram.setWebhook(config.TELEGRAM_WEBHOOK_URL!, config.TELEGRAM_WEBHOOK_SECRET!);
    logger.info("Telegram webhook registered");
  }
}

async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  poller?.stop();
  logger.info({ signal }, "Shutting down notifier");
  setTimeout(() => process.exit(1), 30_000).unref(); // a long-poll can take ~25s to return
  server.close();
  await Promise.allSettled(tasks);
  await consumer.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
