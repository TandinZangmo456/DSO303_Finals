import "dotenv/config";
import { z } from "zod";

// All configuration comes from environment variables, validated once at startup.
// The process refuses to start with a missing or malformed value (fail fast),
// instead of failing later in the middle of a request.

const bool = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1");

const csv = z
  .string()
  .min(1)
  .transform((v) =>
    v
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(4000),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
    LOG_PRETTY: bool.default(false),
    // Number of reverse-proxy hops in front of the API (load balancer = 1).
    // Needed so req.ip is the real client IP for rate limiting.
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),

    DATABASE_URL: z.string().url(),

    // Public URL of the web client: used in email links and as the CORS origin(s).
    WEB_APP_URL: z.string().url(),
    CORS_ORIGINS: csv.optional(),

    // Comma-separated list, e.g. "college.edu" or "college.edu,students.college.edu".
    ALLOWED_EMAIL_DOMAIN: csv,

    JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(14),
    COOKIE_SECURE: bool.optional(),
    COOKIE_SAMESITE: z.enum(["strict", "lax", "none"]).default("strict"),
    COOKIE_DOMAIN: z.string().optional(),

    // smtp = nodemailer (Mailpit locally); ses = Amazon SES API with the instance role (no SMTP password).
    EMAIL_DRIVER: z.enum(["smtp", "console", "ses"]).default("smtp"),
    EMAIL_FROM: z.string().min(3).default("BorrowBox <no-reply@borrowbox.local>"),
    SMTP_HOST: z.string().default("localhost"),
    SMTP_PORT: z.coerce.number().int().positive().default(1025),
    SMTP_SECURE: bool.default(false),
    SMTP_USER: z.string().optional(),
    SMTP_PASSWORD: z.string().optional(),

    // The college's timezone: defines "today" for loan dates and due/overdue checks.
    APP_TIMEZONE: z
      .string()
      .default("UTC")
      .refine((tz) => {
        try {
          new Intl.DateTimeFormat("en-US", { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      }, "Unknown IANA timezone"),

    // Public base URL of this API (used for locally served photo URLs).
    API_PUBLIC_URL: z.string().url().optional(),

    // Photo storage. "local" writes to UPLOAD_DIR (development only);
    // "s3" works with any S3-compatible object store (AWS S3, MinIO, R2...).
    STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
    UPLOAD_DIR: z.string().default("./uploads"),
    S3_BUCKET: z.string().optional(),
    S3_REGION: z.string().default("us-east-1"),
    S3_ENDPOINT: z.string().url().optional(),
    S3_FORCE_PATH_STYLE: bool.default(false),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    // Set only for a public bucket/CDN. Unset = private bucket: browsers get
    // short-lived presigned URLs via /api/photos/<key>.
    S3_PUBLIC_BASE_URL: z.string().url().optional(),
    // Lifetime of the S3 presigned GET URL a photo request is redirected to.
    PHOTO_PRESIGN_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
    MAX_PHOTO_MB: z.coerce.number().positive().max(20).default(5),
    MAX_PHOTOS_PER_ITEM: z.coerce.number().int().min(1).max(12).default(6),

    // Loans + scheduler
    BOOKING_HORIZON_DAYS: z.coerce.number().int().min(1).max(365).default(90),
    REMINDER_DAYS_BEFORE: z.coerce.number().int().min(0).max(7).default(1),
    OVERDUE_REPEAT_HOURS: z.coerce.number().int().min(1).max(168).default(24),
    RETURN_INSPECTION_HOURS: z.coerce.number().int().min(0).max(336).default(48),
    SCHEDULER_INTERVAL_SECONDS: z.coerce.number().int().min(10).default(300),

    // Telegram linking. The API never calls Telegram; it only signs link codes
    // that the notifier's bot verifies. Optional: without them linking is disabled.
    TELEGRAM_BOT_USERNAME: z.string().regex(/^[A-Za-z0-9_]{5,32}$/, "Bot username without @").optional(),
    TELEGRAM_LINK_SECRET: z.string().min(32, "TELEGRAM_LINK_SECRET must be at least 32 characters").optional(),
    TELEGRAM_LINK_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(15),
    // Notifier's internal HTTP API (link status / unlink). Optional.
    NOTIFIER_INTERNAL_URL: z.string().url().optional(),
    INTERNAL_API_TOKEN: z.string().min(32, "INTERNAL_API_TOKEN must be at least 32 characters").optional(),

    // --- AWS deployment (all optional; unset locally) ---
    // Events: when set, an outbox relay forwards outbox_events to this SQS FIFO queue.
    EVENTS_QUEUE_URL: z.string().url().optional(),
    // Scheduled jobs: when set, the API long-polls this queue for "run jobs" ticks (EventBridge Scheduler).
    JOBS_QUEUE_URL: z.string().url().optional(),
    // CloudFront adds this header; requests without it (i.e. not via our distribution) get 403.
    ORIGIN_VERIFY_SECRET: z.string().min(16).optional(),
    // Built web app (apps/web/dist) to serve from the same origin as the API.
    WEB_DIST_DIR: z.string().optional(),

    AUTH_RATE_LIMIT_WINDOW_MINUTES: z.coerce.number().int().positive().default(15),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
    API_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(300),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === "production") {
      if (env.EMAIL_DRIVER === "console") {
        ctx.addIssue({ code: "custom", path: ["EMAIL_DRIVER"], message: "console driver not allowed in production" });
      }
      if (env.COOKIE_SECURE === false) {
        ctx.addIssue({ code: "custom", path: ["COOKIE_SECURE"], message: "must be true in production" });
      }
      // Local disk would make instances stateful (files on one machine only).
      if (env.STORAGE_DRIVER === "local") {
        ctx.addIssue({ code: "custom", path: ["STORAGE_DRIVER"], message: "local storage not allowed in production; use s3" });
      }
    }
    if (env.STORAGE_DRIVER === "s3" && !env.S3_BUCKET) {
      ctx.addIssue({ code: "custom", path: ["S3_BUCKET"], message: "required when STORAGE_DRIVER=s3" });
    }
    if (env.COOKIE_SAMESITE === "none" && env.COOKIE_SECURE === false) {
      ctx.addIssue({ code: "custom", path: ["COOKIE_SAMESITE"], message: "SameSite=None requires COOKIE_SECURE=true" });
    }
  });

export type Env = z.infer<typeof EnvSchema> & {
  COOKIE_SECURE: boolean;
  CORS_ORIGINS: string[];
  API_PUBLIC_URL: string;
};

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`);
    // Logger is not configured yet; plain stderr is correct here.
    console.error(`Invalid environment configuration:\n${lines.join("\n")}`);
    process.exit(1);
  }
  const env = parsed.data;
  return {
    ...env,
    ALLOWED_EMAIL_DOMAIN: env.ALLOWED_EMAIL_DOMAIN.map((d) => d.toLowerCase()),
    COOKIE_SECURE: env.COOKIE_SECURE ?? env.NODE_ENV === "production",
    CORS_ORIGINS: env.CORS_ORIGINS ?? [new URL(env.WEB_APP_URL).origin],
    API_PUBLIC_URL: (env.API_PUBLIC_URL ?? `http://localhost:${env.PORT}`).replace(/\/$/, ""),
  };
}
