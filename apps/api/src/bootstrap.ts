import { loadEnv } from "./config/env.js";
import type { InfraDeps } from "./container.js";
import { createPrisma } from "./core/db.js";
import { ConsoleEmailSender, SmtpEmailSender, type EmailSender } from "./core/email/email-sender.js";
import { SesEmailSender } from "./core/email/ses-email-sender.js";
import { OutboxEventPublisher } from "./core/events/outbox-event-publisher.js";
import { createLogger } from "./core/logger.js";
import { HttpNotifierClient, NullNotifierClient } from "./core/notifier-client.js";
import { createFileStorage } from "./core/storage/index.js";

/** Builds the real adapters from environment variables (shared by the API server and the scheduler). */
export function createInfra(service: string): InfraDeps {
  const env = loadEnv();
  const logger = createLogger({ level: env.LOG_LEVEL, pretty: env.LOG_PRETTY, service });
  const prisma = createPrisma(env.DATABASE_URL);

  const emailSender: EmailSender =
    env.EMAIL_DRIVER === "console"
      ? new ConsoleEmailSender(logger)
      : env.EMAIL_DRIVER === "ses"
        ? new SesEmailSender(env.EMAIL_FROM, process.env.AWS_REGION)
        : new SmtpEmailSender(env.EMAIL_FROM, {
          host: env.SMTP_HOST,
          port: env.SMTP_PORT,
          secure: env.SMTP_SECURE,
          user: env.SMTP_USER,
          password: env.SMTP_PASSWORD,
        });

  const notifier =
    env.NOTIFIER_INTERNAL_URL && env.INTERNAL_API_TOKEN
      ? new HttpNotifierClient(env.NOTIFIER_INTERNAL_URL, env.INTERNAL_API_TOKEN, logger)
      : new NullNotifierClient();

  return {
    env,
    logger,
    prisma,
    emailSender,
    storage: createFileStorage(env),
    events: new OutboxEventPublisher(prisma),
    notifier,
  };
}
