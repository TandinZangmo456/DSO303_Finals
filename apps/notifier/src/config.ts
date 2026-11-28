import "dotenv/config";
import { z } from "zod";

const bool = z.enum(["true", "false", "1", "0"]).transform((v) => v === "true" || v === "1");

const Schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(4100),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
    LOG_PRETTY: bool.default(false),
    /** Also log the text of every notification (handy locally without a bot). */
    NOTIFY_LOG_MESSAGES: bool.default(false),

    /** The notifier's own database. */
    NOTIFY_DATABASE_URL: z.string().url(),
    /** Where the event bus lives. Local adapter: the API's database (outbox_events table). */
    EVENT_BUS_DATABASE_URL: z.string().url(),

    WEB_APP_URL: z.string().url(),

    TELEGRAM_BOT_TOKEN: z.string().min(20).optional(),
    /** polling: long-poll getUpdates (local dev, no public URL needed). webhook: Telegram POSTs to us. off: send only. */
    TELEGRAM_MODE: z.enum(["polling", "webhook", "off"]).default("polling"),
    TELEGRAM_WEBHOOK_URL: z.string().url().optional(),
    TELEGRAM_WEBHOOK_SECRET: z.string().regex(/^[A-Za-z0-9_-]{16,256}$/).optional(),
    TELEGRAM_LINK_SECRET: z.string().min(32).optional(),
    INTERNAL_API_TOKEN: z.string().min(32).optional(),

    OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(100).default(1000),
    OUTBOX_BATCH_SIZE: z.coerce.number().int().min(1).max(500).default(20),
    OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(50).default(10),
    SEND_POLL_INTERVAL_MS: z.coerce.number().int().min(100).default(1000),
    SEND_BATCH_SIZE: z.coerce.number().int().min(1).max(500).default(20),
    NOTIFY_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(6),
    RETRY_BASE_SECONDS: z.coerce.number().min(0.1).default(5),
  })
  .superRefine((e, ctx) => {
    if (e.TELEGRAM_MODE === "webhook") {
      for (const k of ["TELEGRAM_WEBHOOK_URL", "TELEGRAM_WEBHOOK_SECRET", "TELEGRAM_BOT_TOKEN"] as const) {
        if (!e[k]) ctx.addIssue({ code: "custom", path: [k], message: "required when TELEGRAM_MODE=webhook" });
      }
    }
  });

export type Config = z.infer<typeof Schema>;

export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Schema.safeParse(source);
  if (!parsed.success) {
    console.error(
      `Invalid environment configuration:\n${parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n")}`,
    );
    process.exit(1);
  }
  return parsed.data;
}
