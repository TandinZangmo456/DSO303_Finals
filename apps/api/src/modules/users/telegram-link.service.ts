import { AppError } from "../../core/errors.js";
import type { NotifierClient } from "../../core/notifier-client.js";
import { createLinkCode } from "./telegram-link.js";

export interface TelegramLinkConfig {
  botUsername?: string;
  secret?: string;
  ttlMinutes: number;
}

/**
 * Profile-page Telegram linking. Flow:
 *  1. user clicks "Link Telegram" → we return https://t.me/<bot>?start=<signed code>
 *  2. Telegram opens the bot; pressing Start sends "/start <code>" to the bot
 *  3. the notifier verifies the code and stores user id → chat id in ITS database
 */
export class TelegramLinkService {
  constructor(
    private readonly notifier: NotifierClient,
    private readonly config: TelegramLinkConfig,
  ) {}

  get configured(): boolean {
    return !!(this.config.botUsername && this.config.secret);
  }

  createLink(userId: string) {
    if (!this.config.botUsername || !this.config.secret) {
      throw new AppError(503, "TELEGRAM_NOT_CONFIGURED", "Telegram notifications are not set up on this server");
    }
    const { code, expiresAt } = createLinkCode(this.config.secret, userId, this.config.ttlMinutes * 60);
    return { deepLink: `https://t.me/${this.config.botUsername}?start=${code}`, botUsername: this.config.botUsername, expiresAt };
  }

  async status(userId: string) {
    if (!this.configured) return { configured: false, botUsername: null, link: null };
    return { configured: true, botUsername: this.config.botUsername ?? null, link: await this.notifier.getTelegramLink(userId) };
  }

  async unlink(userId: string) {
    const ok = await this.notifier.unlinkTelegram(userId);
    if (!ok) throw new AppError(503, "NOTIFIER_UNAVAILABLE", "Could not reach the notification service, try again later");
  }
}
