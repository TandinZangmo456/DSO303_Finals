import type { Logger } from "pino";
import type { PrismaClient } from "../db.js";
import { hashCode, verifyLinkCode } from "./link-code.js";
import type { TelegramApi, TelegramUpdate } from "./telegram-api.js";

const HELP =
  "👋 This is the <b>BorrowBox</b> notification bot.\n\n" +
  "To get loan updates here, open your BorrowBox profile and tap <b>Link Telegram</b>.\n" +
  "Send /stop to stop receiving messages.";

/**
 * Handles messages sent to the bot. Linking flow:
 *   /start <code>  → verify the API-signed code, reject if already used,
 *                    then store userId → chatId (one chat per user, one user per chat).
 *   /stop          → remove the link.
 */
export class BotUpdateHandler {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly telegram: TelegramApi,
    private readonly linkSecret: string | undefined,
    private readonly logger: Logger,
  ) {}

  async handle(update: TelegramUpdate): Promise<void> {
    const msg = update.message;
    if (!msg?.text || msg.chat.type !== "private") return;
    const chatId = BigInt(msg.chat.id);
    const [command, arg] = msg.text.trim().split(/\s+/, 2);

    if (command === "/start" && arg) return this.link(chatId, arg, msg.from?.username);
    if (command === "/stop") {
      const { count } = await this.prisma.telegramLink.deleteMany({ where: { chatId } });
      return this.reply(chatId, count ? "🔕 Unlinked. You won't get BorrowBox messages here any more." : "This chat isn't linked to a BorrowBox account.");
    }
    return this.reply(chatId, HELP);
  }

  private async link(chatId: bigint, code: string, username?: string) {
    if (!this.linkSecret) return this.reply(chatId, "Linking is not available right now.");
    const verified = verifyLinkCode(this.linkSecret, code);
    if (!verified) {
      return this.reply(chatId, "⚠️ This link has expired or is invalid. Open your BorrowBox profile and tap <b>Link Telegram</b> again.");
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const used = await tx.usedLinkToken.createMany({
        data: [{ tokenHash: hashCode(code), userId: verified.userId, expiresAt: verified.expiresAt }],
        skipDuplicates: true,
      });
      if (used.count === 0) return "used" as const;
      // A chat can belong to one account: if it was linked to someone else, move it.
      await tx.telegramLink.deleteMany({ where: { chatId, userId: { not: verified.userId } } });
      await tx.telegramLink.upsert({
        where: { userId: verified.userId },
        create: { userId: verified.userId, chatId, telegramUsername: username ?? null },
        update: { chatId, telegramUsername: username ?? null },
      });
      return "linked" as const;
    });

    if (result === "used") return this.reply(chatId, "This link was already used. Generate a new one from your BorrowBox profile.");
    this.logger.info({ userId: verified.userId }, "Telegram account linked");
    return this.reply(chatId, "✅ <b>Linked!</b> You'll get BorrowBox loan updates and reminders here.\nSend /stop to unlink.");
  }

  private async reply(chatId: bigint, text: string) {
    try {
      await this.telegram.sendMessage(chatId, text);
    } catch (err) {
      this.logger.warn({ err: (err as Error).message }, "Failed to reply to Telegram user");
    }
  }
}
