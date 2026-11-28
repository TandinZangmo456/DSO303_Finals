/** Minimal subset of the Telegram Bot API we use. */
export interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    text?: string;
    chat: { id: number; type: string };
    from?: { id: number; username?: string; first_name?: string };
  };
}

export class TelegramError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Seconds Telegram asked us to wait (HTTP 429). */
    readonly retryAfter?: number,
  ) {
    super(message);
    this.name = "TelegramError";
  }

  /** Errors that will never succeed on retry: the user blocked the bot, the chat is gone, bad request. */
  get permanent(): boolean {
    return this.status === 400 || this.status === 403;
  }
}

/** Port: lets tests (and local dev) swap in a fake. */
export interface TelegramApi {
  sendMessage(chatId: bigint | number, text: string): Promise<{ messageId: number }>;
  getUpdates(offset: number, timeoutSeconds: number): Promise<TelegramUpdate[]>;
  setWebhook(url: string, secretToken: string): Promise<void>;
  deleteWebhook(): Promise<void>;
}

export class HttpTelegramApi implements TelegramApi {
  private readonly base: string;

  constructor(token: string) {
    // The token is part of the URL: never log this.base.
    this.base = `https://api.telegram.org/bot${token}`;
  }

  private async call<T>(method: string, body: object, timeoutMs: number): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.base}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      // Network error or timeout: transient.
      throw new TelegramError(`Telegram ${method} failed: ${(err as Error).message}`, 0);
    }
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      result?: T;
      description?: string;
      parameters?: { retry_after?: number };
    };
    if (!res.ok || !json.ok) {
      throw new TelegramError(`Telegram ${method}: ${json.description ?? res.statusText}`, res.status, json.parameters?.retry_after);
    }
    return json.result as T;
  }

  async sendMessage(chatId: bigint | number, text: string) {
    const r = await this.call<{ message_id: number }>(
      "sendMessage",
      { chat_id: chatId.toString(), text, parse_mode: "HTML", link_preview_options: { is_disabled: true } },
      10_000,
    );
    return { messageId: r.message_id };
  }

  getUpdates(offset: number, timeoutSeconds: number) {
    return this.call<TelegramUpdate[]>(
      "getUpdates",
      { offset, timeout: timeoutSeconds, allowed_updates: ["message"] },
      (timeoutSeconds + 10) * 1000,
    );
  }

  async setWebhook(url: string, secretToken: string) {
    await this.call("setWebhook", { url, secret_token: secretToken, allowed_updates: ["message"] }, 10_000);
  }

  async deleteWebhook() {
    await this.call("deleteWebhook", {}, 10_000);
  }
}
