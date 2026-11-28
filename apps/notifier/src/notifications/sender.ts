import type { Logger } from "pino";
import { runWithContext } from "../context.js";
import type { PrismaClient } from "../db.js";
import { TelegramError, type TelegramApi } from "../telegram/telegram-api.js";
import { backoffSeconds } from "./backoff.js";

interface ClaimedRow {
  id: string;
  user_id: string;
  text: string;
  attempts: number;
  event_id: string;
  template: string;
  correlation_id: string | null;
}

export interface SenderOptions {
  batchSize: number;
  maxAttempts: number;
  retryBaseSeconds: number;
  logMessages: boolean;
}

/**
 * Delivers queued notifications to Telegram.
 *
 *  - Claim: rows are leased with FOR UPDATE SKIP LOCKED + a 2-minute lease
 *    (next_attempt_at pushed ahead), so parallel senders never send the same
 *    row, and a crashed sender's rows are retried after the lease expires.
 *  - No linked chat → SKIPPED (nothing to retry).
 *  - Permanent Telegram errors (bot blocked, chat not found) → SKIPPED.
 *  - 429 → retry after the delay Telegram asked for.
 *  - Other errors → exponential backoff; after maxAttempts → DEAD + dead_letters.
 */
export class NotificationSender {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly telegram: TelegramApi | null,
    private readonly opts: SenderOptions,
    private readonly logger: Logger,
  ) {}

  async tick(): Promise<number> {
    const rows = await this.prisma.$queryRaw<ClaimedRow[]>`
      UPDATE notifications
         SET attempts = attempts + 1,
             next_attempt_at = now() + interval '2 minutes',
             updated_at = now()
       WHERE id IN (
         SELECT id FROM notifications
          WHERE status = 'PENDING' AND next_attempt_at <= now()
          ORDER BY next_attempt_at
          LIMIT ${this.opts.batchSize}
          FOR UPDATE SKIP LOCKED)
      RETURNING id, user_id, text, attempts, event_id, template, correlation_id`;

    for (const row of rows) {
      await runWithContext({ correlationId: row.correlation_id ?? undefined, eventId: row.event_id }, () => this.deliver(row));
    }
    return rows.length;
  }

  private async deliver(row: ClaimedRow): Promise<void> {
    if (this.opts.logMessages) {
      this.logger.info({ userId: row.user_id, template: row.template, text: row.text }, "Notification");
    }
    if (!this.telegram) return this.finish(row.id, "SKIPPED", "Telegram bot not configured");

    const link = await this.prisma.telegramLink.findUnique({ where: { userId: row.user_id } });
    if (!link) return this.finish(row.id, "SKIPPED", "User has not linked Telegram");

    try {
      const { messageId } = await this.telegram.sendMessage(link.chatId, row.text);
      await this.prisma.notification.update({
        where: { id: row.id },
        data: { status: "SENT", sentAt: new Date(), telegramMessageId: BigInt(messageId), lastError: null },
      });
      this.logger.info({ template: row.template, userId: row.user_id }, "Notification sent");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (err instanceof TelegramError && err.permanent) {
        if (err.status === 403) {
          // The user blocked the bot: stop trying to message this chat.
          await this.prisma.telegramLink.deleteMany({ where: { userId: row.user_id } });
        }
        return this.finish(row.id, "SKIPPED", message);
      }
      if (row.attempts >= this.opts.maxAttempts) {
        await this.prisma.$transaction([
          this.prisma.notification.update({ where: { id: row.id }, data: { status: "DEAD", lastError: message } }),
          this.prisma.deadLetter.create({
            data: { source: "NOTIFICATION", referenceId: row.id, payload: { userId: row.user_id, template: row.template, text: row.text }, error: message, attempts: row.attempts },
          }),
        ]);
        this.logger.error({ err: message, attempts: row.attempts }, "Notification moved to dead letter");
        return;
      }
      const delay =
        err instanceof TelegramError && err.retryAfter ? err.retryAfter : backoffSeconds(row.attempts, this.opts.retryBaseSeconds);
      await this.prisma.notification.update({
        where: { id: row.id },
        data: { lastError: message, nextAttemptAt: new Date(Date.now() + delay * 1000) },
      });
      this.logger.warn({ err: message, attempts: row.attempts, retryInSeconds: Math.round(delay) }, "Send failed, will retry");
    }
  }

  private async finish(id: string, status: "SKIPPED", reason: string) {
    await this.prisma.notification.update({ where: { id }, data: { status, lastError: reason } });
  }
}
