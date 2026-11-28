import type { Logger } from "pino";
import { getCorrelationId } from "./request-context.js";

export interface TelegramLinkStatus {
  linked: boolean;
  telegramUsername: string | null;
  linkedAt: string | null;
}

/**
 * Port for the few synchronous questions the API asks the notification
 * service (only for the profile page: "is Telegram linked?" / "unlink").
 * Never used on the borrowing path. If the notifier is down, callers get
 * null and show "status unavailable" instead of failing.
 */
export interface NotifierClient {
  getTelegramLink(userId: string): Promise<TelegramLinkStatus | null>;
  unlinkTelegram(userId: string): Promise<boolean>;
}

export class HttpNotifierClient implements NotifierClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly logger: Logger,
    private readonly timeoutMs = 2000,
  ) {}

  private async call(method: "GET" | "DELETE", path: string): Promise<Response | null> {
    try {
      return await fetch(`${this.baseUrl.replace(/\/$/, "")}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.token}`,
          "x-request-id": getCorrelationId() ?? "",
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      this.logger.warn({ err: (err as Error).message, path }, "Notifier service unreachable");
      return null;
    }
  }

  async getTelegramLink(userId: string): Promise<TelegramLinkStatus | null> {
    const res = await this.call("GET", `/internal/telegram-links/${encodeURIComponent(userId)}`);
    if (!res?.ok) return null;
    return (await res.json()) as TelegramLinkStatus;
  }

  async unlinkTelegram(userId: string): Promise<boolean> {
    const res = await this.call("DELETE", `/internal/telegram-links/${encodeURIComponent(userId)}`);
    return !!res?.ok;
  }
}

/** Used when the notifier isn't configured (and in tests). */
export class NullNotifierClient implements NotifierClient {
  async getTelegramLink() {
    return null;
  }
  async unlinkTelegram() {
    return false;
  }
}
