import { pino, type Logger } from "pino";
import { getContext } from "./context.js";

export function createLogger(opts: { level: string; pretty: boolean }): Logger {
  return pino({
    level: opts.level,
    base: { service: "notifier" },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    mixin: () => {
      const ctx = getContext();
      return ctx ? { correlationId: ctx.correlationId, eventId: ctx.eventId } : {};
    },
    redact: { paths: ["*.token", "*.authorization", "req.headers.authorization"], censor: "[redacted]" },
    ...(opts.pretty ? { transport: { target: "pino-pretty", options: { singleLine: true } } } : {}),
  });
}
export type { Logger };
