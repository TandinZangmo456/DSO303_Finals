import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { NotificationEventHandler } from "../src/notifications/event-handler.js";
import { NotificationSender } from "../src/notifications/sender.js";
import { TelegramError } from "../src/telegram/telegram-api.js";
import { BORROWER, FakeTelegram, loanEvent, logger, makePrisma, resetNotifyDb } from "./helpers.js";

const prisma = makePrisma();
const handler = new NotificationEventHandler(prisma, "https://borrowbox.example", logger);
let telegram: FakeTelegram;
let sender: NotificationSender;

beforeEach(async () => {
  await resetNotifyDb(prisma);
  telegram = new FakeTelegram();
  sender = new NotificationSender(prisma, telegram, { batchSize: 10, maxAttempts: 3, retryBaseSeconds: 1, logMessages: false }, logger);
  await prisma.telegramLink.create({ data: { userId: BORROWER.id, chatId: 555n } });
  // One notification for the borrower only.
  await handler.handle(loanEvent("LoanApproved", { note: "See you" }));
});
afterAll(() => prisma.$disconnect());

const theRow = () => prisma.notification.findFirstOrThrow();
/** Make a scheduled retry due now. */
const makeDue = () => prisma.notification.updateMany({ data: { nextAttemptAt: new Date(Date.now() - 1000) } });

describe("sending", () => {
  it("delivers to the linked chat and marks SENT", async () => {
    expect(await sender.tick()).toBe(1);
    expect(telegram.sent).toEqual([{ chatId: "555", text: expect.stringContaining("Request approved") }]);
    expect(await theRow()).toMatchObject({ status: "SENT", attempts: 1 });
    // Nothing left to send; it is never sent twice.
    expect(await sender.tick()).toBe(0);
  });

  it("skips users without a linked Telegram chat", async () => {
    await prisma.telegramLink.deleteMany();
    await sender.tick();
    expect(await theRow()).toMatchObject({ status: "SKIPPED", lastError: "User has not linked Telegram" });
  });

  it("retries transient failures with backoff, then dead-letters", async () => {
    telegram.failWith = new TelegramError("Bad Gateway", 502);
    await sender.tick();
    let row = await theRow();
    expect(row).toMatchObject({ status: "PENDING", attempts: 1, lastError: "Bad Gateway" });
    expect(row.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    expect(await sender.tick()).toBe(0); // not due yet

    await makeDue();
    await sender.tick();
    await makeDue();
    await sender.tick();
    row = await theRow();
    expect(row).toMatchObject({ status: "DEAD", attempts: 3 });
    const dead = await prisma.deadLetter.findFirstOrThrow();
    expect(dead).toMatchObject({ source: "NOTIFICATION", referenceId: row.id, attempts: 3 });
  });

  it("recovers when Telegram comes back before retries run out", async () => {
    telegram.failWith = new TelegramError("timeout", 0);
    await sender.tick();
    telegram.failWith = null;
    await makeDue();
    await sender.tick();
    expect(await theRow()).toMatchObject({ status: "SENT", attempts: 2 });
  });

  it("honours Telegram's retry_after on 429", async () => {
    telegram.failWith = new TelegramError("Too Many Requests", 429, 30);
    await sender.tick();
    const row = await theRow();
    const wait = (row.nextAttemptAt.getTime() - Date.now()) / 1000;
    expect(wait).toBeGreaterThan(25);
    expect(wait).toBeLessThan(35);
  });

  it("treats 'bot blocked by user' as permanent and drops the link", async () => {
    telegram.failWith = new TelegramError("Forbidden: bot was blocked by the user", 403);
    await sender.tick();
    expect(await theRow()).toMatchObject({ status: "SKIPPED" });
    expect(await prisma.telegramLink.count()).toBe(0);
  });

  it("parallel senders never deliver the same message twice", async () => {
    const other = new NotificationSender(prisma, telegram, { batchSize: 10, maxAttempts: 3, retryBaseSeconds: 1, logMessages: false }, logger);
    await Promise.all([sender.tick(), other.tick(), sender.tick()]);
    expect(telegram.sent).toHaveLength(1);
  });
});
