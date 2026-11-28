import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createLinkCode } from "../../api/src/modules/users/telegram-link.js";
import { createServer } from "../src/http/server.js";
import { BotUpdateHandler } from "../src/telegram/bot.js";
import { verifyLinkCode } from "../src/telegram/link-code.js";
import type { TelegramUpdate } from "../src/telegram/telegram-api.js";
import { FakeTelegram, logger, makePrisma, resetNotifyDb } from "./helpers.js";

const SECRET = "shared-link-secret-shared-link-secret-1";
const TOKEN = "internal-token-internal-token-internal-token";
const prisma = makePrisma();
let telegram: FakeTelegram;
let bot: BotUpdateHandler;
const userA = "11111111-2222-4333-8444-555555555555";
const userB = "66666666-7777-4888-9999-aaaaaaaaaaaa";

const msg = (chatId: number, text: string, type = "private"): TelegramUpdate => ({
  update_id: 1,
  message: { message_id: 1, text, chat: { id: chatId, type }, from: { id: chatId, username: "student" } },
});

beforeEach(async () => {
  await resetNotifyDb(prisma);
  telegram = new FakeTelegram();
  bot = new BotUpdateHandler(prisma, telegram, SECRET, logger);
});
afterAll(() => prisma.$disconnect());

describe("link codes across services", () => {
  it("a code signed by the API verifies in the notifier", () => {
    const { code } = createLinkCode(SECRET, userA, 600);
    expect(verifyLinkCode(SECRET, code)?.userId).toBe(userA);
    expect(verifyLinkCode("wrong-secret-wrong-secret-wrong-secret-1", code)).toBeNull();
  });
});

describe("bot linking", () => {
  it("/start <code> links the chat to the user, once", async () => {
    const { code } = createLinkCode(SECRET, userA, 600);
    await bot.handle(msg(1001, `/start ${code}`));
    expect(await prisma.telegramLink.findUnique({ where: { userId: userA } })).toMatchObject({ chatId: 1001n, telegramUsername: "student" });
    expect(telegram.sent.at(-1)?.text).toContain("Linked");

    await bot.handle(msg(2002, `/start ${code}`)); // replay from another chat
    expect(telegram.sent.at(-1)?.text).toContain("already used");
    expect((await prisma.telegramLink.findUniqueOrThrow({ where: { userId: userA } })).chatId).toBe(1001n);
  });

  it("rejects expired or forged codes", async () => {
    const { code } = createLinkCode(SECRET, userA, 600, Date.now() - 3600_000);
    await bot.handle(msg(1001, `/start ${code}`));
    await bot.handle(msg(1001, "/start not-a-real-code"));
    expect(await prisma.telegramLink.count()).toBe(0);
    expect(telegram.sent.every((m) => m.text.includes("expired or is invalid"))).toBe(true);
  });

  it("a chat moves to the new account when re-linked; /stop unlinks", async () => {
    await bot.handle(msg(1001, `/start ${createLinkCode(SECRET, userA, 600).code}`));
    await bot.handle(msg(1001, `/start ${createLinkCode(SECRET, userB, 600).code}`));
    expect(await prisma.telegramLink.findUnique({ where: { userId: userA } })).toBeNull();
    expect((await prisma.telegramLink.findUniqueOrThrow({ where: { userId: userB } })).chatId).toBe(1001n);

    await bot.handle(msg(1001, "/stop"));
    expect(await prisma.telegramLink.count()).toBe(0);
  });

  it("ignores group chats", async () => {
    await bot.handle(msg(-5, `/start ${createLinkCode(SECRET, userA, 600).code}`, "group"));
    expect(await prisma.telegramLink.count()).toBe(0);
    expect(telegram.sent).toHaveLength(0);
  });
});

describe("notifier HTTP server", () => {
  const app = createServer({ prisma, logger, internalToken: TOKEN, webhookSecret: "webhook-secret-123456", bot: undefined, readinessChecks: [] });

  it("serves health checks", async () => {
    await request(app).get("/health/live").expect(200);
    await request(app).get("/health/ready").expect(200);
  });

  it("internal API requires the token and reports / removes links", async () => {
    await prisma.telegramLink.create({ data: { userId: userA, chatId: 1n, telegramUsername: "student" } });
    await request(app).get(`/internal/telegram-links/${userA}`).expect(401);
    await request(app).get(`/internal/telegram-links/${userA}`).set("Authorization", "Bearer wrong").expect(401);
    const res = await request(app).get(`/internal/telegram-links/${userA}`).set("Authorization", `Bearer ${TOKEN}`);
    expect(res.body).toMatchObject({ linked: true, telegramUsername: "student" });
    await request(app).delete(`/internal/telegram-links/${userA}`).set("Authorization", `Bearer ${TOKEN}`).expect(204);
    expect(await prisma.telegramLink.count()).toBe(0);
  });

  it("webhook rejects requests without Telegram's secret header", async () => {
    const withBot = createServer({ prisma, logger, internalToken: TOKEN, webhookSecret: "webhook-secret-123456", bot, readinessChecks: [] });
    await request(withBot).post("/telegram/webhook").send(msg(1, "/help")).expect(401);
    await request(withBot).post("/telegram/webhook").set("x-telegram-bot-api-secret-token", "webhook-secret-123456").send(msg(1, "/help")).expect(200);
  });
});
