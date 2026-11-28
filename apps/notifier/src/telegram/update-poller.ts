import pg from "pg";
import type { Logger } from "pino";
import type { PrismaClient } from "../db.js";
import type { BotUpdateHandler } from "./bot.js";
import type { TelegramApi } from "./telegram-api.js";

const LOCK_KEY = 726_351_901; // arbitrary constant: "the Telegram poller" advisory lock
const OFFSET_KEY = "telegram_update_offset";

/**
 * Long-polls Telegram's getUpdates (for local dev or hosts without a public
 * HTTPS URL). Telegram allows only ONE getUpdates consumer per bot, so with
 * several notifier instances we elect a leader using a Postgres session
 * advisory lock held on a dedicated connection. If the leader dies, its
 * connection closes, the lock is released and another instance takes over.
 * The update offset is stored in the DB so restarts don't reprocess messages.
 */
export class TelegramUpdatePoller {
  private stopped = false;
  private client: pg.Client | null = null;

  constructor(
    private readonly notifyDbUrl: string,
    private readonly prisma: PrismaClient,
    private readonly telegram: TelegramApi,
    private readonly handler: BotUpdateHandler,
    private readonly logger: Logger,
  ) {}

  async run(): Promise<void> {
    while (!this.stopped) {
      try {
        if (await this.acquireLeadership()) {
          this.logger.info("Telegram poller: this instance is the leader");
          await this.telegram.deleteWebhook(); // polling and webhooks are mutually exclusive
          await this.pollLoop();
        } else {
          await sleep(30_000, () => this.stopped);
        }
      } catch (err) {
        this.logger.error({ err: (err as Error).message }, "Telegram poller error; retrying in 5s");
        await this.releaseLeadership();
        await sleep(5_000, () => this.stopped);
      }
    }
    await this.releaseLeadership();
  }

  private async acquireLeadership(): Promise<boolean> {
    this.client = new pg.Client({ connectionString: this.notifyDbUrl });
    await this.client.connect();
    const { rows } = await this.client.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1) AS ok", [LOCK_KEY]);
    if (rows[0]?.ok) return true;
    await this.releaseLeadership();
    return false;
  }

  private async releaseLeadership() {
    const c = this.client;
    this.client = null;
    await c?.end().catch(() => undefined);
  }

  private async pollLoop() {
    let offset = Number((await this.prisma.workerState.findUnique({ where: { key: OFFSET_KEY } }))?.value ?? 0);
    while (!this.stopped) {
      const updates = await this.telegram.getUpdates(offset, 25);
      for (const u of updates) {
        try {
          await this.handler.handle(u);
        } catch (err) {
          this.logger.error({ err: (err as Error).message, updateId: u.update_id }, "Failed to handle Telegram update");
        }
        offset = u.update_id + 1;
        await this.prisma.workerState.upsert({
          where: { key: OFFSET_KEY },
          create: { key: OFFSET_KEY, value: String(offset) },
          update: { value: String(offset) },
        });
      }
    }
  }

  stop() {
    this.stopped = true;
  }
}

export async function sleep(ms: number, cancelled: () => boolean = () => false) {
  const step = 250;
  for (let waited = 0; waited < ms && !cancelled(); waited += step) {
    await new Promise((r) => setTimeout(r, Math.min(step, ms - waited)));
  }
}
