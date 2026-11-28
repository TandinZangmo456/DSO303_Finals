import { randomUUID } from "node:crypto";
import type { AnyDomainEvent } from "@borrowbox/shared";
import { createPrisma, type PrismaClient } from "../src/db.js";
import { createLogger } from "../src/logger.js";
import { TelegramError, type TelegramApi, type TelegramUpdate } from "../src/telegram/telegram-api.js";
import { NOTIFY_TEST_DB } from "./env.js";

export const logger = createLogger({ level: "silent", pretty: false });
export const makePrisma = (): PrismaClient => createPrisma(NOTIFY_TEST_DB);

export async function resetNotifyDb(prisma: PrismaClient) {
  await prisma.$executeRaw`TRUNCATE telegram_links, used_link_tokens, processed_events, notifications, dead_letters, worker_state`;
}

export const LENDER = { id: randomUUID(), name: "Lena <Lender>" };
export const BORROWER = { id: randomUUID(), name: "Bo Borrower" };

export function loanEvent<T extends AnyDomainEvent["type"]>(type: T, extra: Record<string, unknown> = {}): AnyDomainEvent {
  return {
    id: randomUUID(),
    type,
    occurredAt: new Date().toISOString(),
    correlationId: "corr-test-1",
    aggregateType: "loan",
    aggregateId: randomUUID(),
    payload: {
      loanId: randomUUID(),
      itemId: randomUUID(),
      itemTitle: "Tent & poles",
      lender: LENDER,
      borrower: BORROWER,
      startDate: "2026-12-03",
      endDate: "2026-12-05",
      pickupLocation: "Library",
      ...extra,
    },
  } as AnyDomainEvent;
}

/** Fake Telegram: records messages, can be told to fail. */
export class FakeTelegram implements TelegramApi {
  sent: { chatId: string; text: string }[] = [];
  failWith: TelegramError | null = null;
  updates: TelegramUpdate[] = [];
  async sendMessage(chatId: bigint | number, text: string) {
    if (this.failWith) throw this.failWith;
    this.sent.push({ chatId: chatId.toString(), text });
    return { messageId: this.sent.length };
  }
  async getUpdates() {
    const u = this.updates;
    this.updates = [];
    return u;
  }
  async setWebhook() {}
  async deleteWebhook() {}
}
