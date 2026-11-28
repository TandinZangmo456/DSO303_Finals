import { pino, type Logger } from "pino";
import { getContext } from "./request-context.js";

// Structured JSON logs (one JSON object per line), which any log platform can
// index. Every line automatically carries correlationId/userId of the current
// request. Secrets are redacted before they ever reach the output.

export function createLogger(opts: { level: string; pretty: boolean; service: string }): Logger {
  return pino({
    level: opts.level,
    base: { service: opts.service },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    mixin() {
      const ctx = getContext();
      return ctx ? { correlationId: ctx.correlationId, userId: ctx.userId } : {};
    },
    redact: {
      paths: [
        "req.headers.authorization",
        "req.headers.cookie",
        'res.headers["set-cookie"]',
        "*.password",
        "*.currentPassword",
        "*.newPassword",
        "*.token",
        "*.passwordHash",
      ],
      censor: "[redacted]",
    },
    ...(opts.pretty ? { transport: { target: "pino-pretty", options: { singleLine: true } } } : {}),
  });
}

export type { Logger };
