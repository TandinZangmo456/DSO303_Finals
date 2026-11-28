import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createLinkCode, verifyLinkCode } from "../src/modules/users/telegram-link.js";
import { bearer, makeTestApp, registerUser, resetDb } from "./helpers.js";

const SECRET = "link-secret-link-secret-link-secret-123";
const t = makeTestApp({ TELEGRAM_BOT_USERNAME: "BorrowBoxTestBot", TELEGRAM_LINK_SECRET: SECRET });
const unconfigured = makeTestApp({}, t.prisma);

beforeEach(() => resetDb(t.prisma));
afterAll(() => t.prisma.$disconnect());

describe("link codes", () => {
  const userId = "3f1c2a9e-8b7d-4c6e-9f10-112233445566";

  it("round-trips, fits in a Telegram deep link, and expires", () => {
    const { code } = createLinkCode(SECRET, userId, 60);
    expect(code).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(verifyLinkCode(SECRET, code)).toBe(userId);
    expect(verifyLinkCode(SECRET, code, Date.now() + 61_000)).toBeNull();
  });

  it("rejects tampered codes and the wrong secret", () => {
    const { code } = createLinkCode(SECRET, userId, 60);
    const tampered = (code[0] === "A" ? "B" : "A") + code.slice(1);
    expect(verifyLinkCode(SECRET, tampered)).toBeNull();
    expect(verifyLinkCode("another-secret-another-secret-12345678", code)).toBeNull();
  });
});

describe("link endpoint", () => {
  it("returns a t.me deep link with a code for the current user", async () => {
    const u = await registerUser(t, "u@college.edu");
    const res = await request(t.app).post("/api/users/me/telegram/link").set(bearer(u.accessToken));
    expect(res.status).toBe(201);
    const url = new URL(res.body.deepLink);
    expect(url.host).toBe("t.me");
    expect(url.pathname).toBe("/BorrowBoxTestBot");
    expect(verifyLinkCode(SECRET, url.searchParams.get("start")!)).toBe(u.userId);
  });

  it("returns 503 when Telegram isn't configured", async () => {
    const u = await registerUser(unconfigured, "u@college.edu");
    const res = await request(unconfigured.app).post("/api/users/me/telegram/link").set(bearer(u.accessToken));
    expect(res.status).toBe(503);
    const status = await request(unconfigured.app).get("/api/users/me/telegram").set(bearer(u.accessToken));
    expect(status.body).toEqual({ configured: false, botUsername: null, link: null });
  });
});
