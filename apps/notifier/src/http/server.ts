import { timingSafeEqual } from "node:crypto";
import express, { type Express, type RequestHandler } from "express";
import helmet from "helmet";
import type { Logger } from "pino";
import { z } from "zod";
import type { PrismaClient } from "../db.js";
import type { BotUpdateHandler } from "../telegram/bot.js";
import type { TelegramUpdate } from "../telegram/telegram-api.js";

export interface ServerDeps {
  prisma: PrismaClient;
  logger: Logger;
  internalToken?: string;
  webhookSecret?: string;
  bot?: BotUpdateHandler;
  /** Extra readiness checks (e.g. the event-bus database). */
  readinessChecks: (() => Promise<void>)[];
}

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * Small HTTP surface of the notifier:
 *   GET    /health/live, /health/ready
 *   GET    /internal/telegram-links/:userId   (API → notifier, bearer INTERNAL_API_TOKEN)
 *   DELETE /internal/telegram-links/:userId
 *   POST   /telegram/webhook                  (Telegram → notifier, when TELEGRAM_MODE=webhook)
 * The internal routes should not be exposed publicly; the token is a second line of defence.
 */
export function createServer(deps: ServerDeps): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(express.json({ limit: "1mb" }));

  app.get("/health/live", (_req, res) => {
    res.json({ status: "ok" });
  });
  app.get("/health/ready", async (_req, res) => {
    try {
      await deps.prisma.$queryRaw`SELECT 1`;
      for (const check of deps.readinessChecks) await check();
      res.json({ status: "ok" });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });

  const internalAuth: RequestHandler = (req, res, next) => {
    const token = req.header("authorization")?.replace(/^Bearer /i, "") ?? "";
    if (!deps.internalToken || !safeEqual(token, deps.internalToken)) {
      res.status(401).json({ error: { code: "UNAUTHORIZED" } });
      return;
    }
    next();
  };
  const userIdParam = z.object({ userId: z.uuid() });

  app.get("/internal/telegram-links/:userId", internalAuth, async (req, res) => {
    const p = userIdParam.safeParse(req.params);
    if (!p.success) return void res.status(400).json({ error: { code: "VALIDATION_ERROR" } });
    const link = await deps.prisma.telegramLink.findUnique({ where: { userId: p.data.userId } });
    res.json({ linked: !!link, telegramUsername: link?.telegramUsername ?? null, linkedAt: link?.linkedAt ?? null });
  });

  app.delete("/internal/telegram-links/:userId", internalAuth, async (req, res) => {
    const p = userIdParam.safeParse(req.params);
    if (!p.success) return void res.status(400).json({ error: { code: "VALIDATION_ERROR" } });
    await deps.prisma.telegramLink.deleteMany({ where: { userId: p.data.userId } });
    res.status(204).end();
  });

  if (deps.bot && deps.webhookSecret) {
    const bot = deps.bot;
    const secret = deps.webhookSecret;
    app.post("/telegram/webhook", async (req, res) => {
      const given = req.header("x-telegram-bot-api-secret-token") ?? "";
      if (!safeEqual(given, secret)) return void res.status(401).end();
      // Acknowledge fast; Telegram retries if we're slow or fail.
      res.status(200).end();
      try {
        await bot.handle(req.body as TelegramUpdate);
      } catch (err) {
        deps.logger.error({ err: (err as Error).message }, "Webhook update failed");
      }
    });
  }

  app.use(((err, _req, res, _next) => {
    deps.logger.error({ err }, "Unhandled error");
    res.status(500).json({ error: { code: "INTERNAL_ERROR" } });
  }) as express.ErrorRequestHandler);
  return app;
}
