import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { PASSWORD, makeTestApp, refreshCookieFrom, registerUser, resetDb, tokenFromEmail } from "./helpers.js";

const t = makeTestApp();

beforeEach(async () => {
  await resetDb(t.prisma);
  t.email.clear();
});
afterAll(() => t.prisma.$disconnect());

describe("sign-up", () => {
  it("rejects email addresses outside the college domain", async () => {
    const res = await request(t.app)
      .post("/api/auth/signup")
      .send({ email: "someone@gmail.com", password: PASSWORD, fullName: "Outsider" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("EMAIL_DOMAIN_NOT_ALLOWED");
    expect(t.email.sent).toHaveLength(0);
  });

  it("rejects look-alike domains", async () => {
    const res = await request(t.app)
      .post("/api/auth/signup")
      .send({ email: "a@evilcollege.edu", password: PASSWORD, fullName: "Sneaky" });
    expect(res.body.error.code).toBe("EMAIL_DOMAIN_NOT_ALLOWED");
  });

  it("validates input", async () => {
    const res = await request(t.app)
      .post("/api/auth/signup")
      .send({ email: "not-an-email", password: "short", fullName: "" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    const paths = res.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(expect.arrayContaining(["email", "password", "fullName"]));
  });

  it("creates an unverified account, sends a verification email, and blocks login until verified", async () => {
    const res = await request(t.app)
      .post("/api/auth/signup")
      .send({ email: "Pema@College.edu", password: PASSWORD, fullName: "Pema" });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: "pema@college.edu", emailVerified: false, role: "STUDENT" });
    expect(res.body.user.passwordHash).toBeUndefined();

    const mail = t.email.lastTo("pema@college.edu");
    expect(mail?.subject).toMatch(/verify/i);

    const login = await request(t.app).post("/api/auth/login").send({ email: "pema@college.edu", password: PASSWORD });
    expect(login.status).toBe(403);
    expect(login.body.error.code).toBe("EMAIL_NOT_VERIFIED");

    const token = tokenFromEmail(mail!.text);
    await request(t.app).post("/api/auth/verify-email").send({ token }).expect(200);
    // Single use
    await request(t.app).post("/api/auth/verify-email").send({ token }).expect(400);

    await request(t.app).post("/api/auth/login").send({ email: "pema@college.edu", password: PASSWORD }).expect(200);
  });

  it("refuses a duplicate email", async () => {
    await registerUser(t, "dup@college.edu");
    const res = await request(t.app)
      .post("/api/auth/signup")
      .send({ email: "DUP@college.edu", password: PASSWORD, fullName: "Again" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("EMAIL_TAKEN");
  });

  it("resend-verification invalidates the previous link", async () => {
    await request(t.app).post("/api/auth/signup").send({ email: "r@college.edu", password: PASSWORD, fullName: "Res" });
    const first = tokenFromEmail(t.email.lastTo("r@college.edu")!.text);
    await request(t.app).post("/api/auth/resend-verification").send({ email: "r@college.edu" }).expect(202);
    const second = tokenFromEmail(t.email.lastTo("r@college.edu")!.text);
    expect(second).not.toBe(first);
    await request(t.app).post("/api/auth/verify-email").send({ token: first }).expect(400);
    await request(t.app).post("/api/auth/verify-email").send({ token: second }).expect(200);
  });
});

describe("login and sessions", () => {
  it("returns an access token and sets a httpOnly refresh cookie scoped to /api/auth", async () => {
    await registerUser(t, "s@college.edu");
    const res = await request(t.app).post("/api/auth/login").send({ email: "s@college.edu", password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toEqual(expect.any(String));
    const cookie = (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("bb_refresh="))!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Path=\/api\/auth/);
    expect(cookie).toMatch(/SameSite=Strict/);

    const me = await request(t.app).get("/api/users/me").set("Authorization", `Bearer ${res.body.accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe("s@college.edu");
  });

  it("gives the same error for unknown email and wrong password", async () => {
    await registerUser(t, "s@college.edu");
    const wrong = await request(t.app).post("/api/auth/login").send({ email: "s@college.edu", password: "Wrong1234" });
    const unknown = await request(t.app).post("/api/auth/login").send({ email: "nobody@college.edu", password: PASSWORD });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.code).toBe("INVALID_CREDENTIALS");
    expect(unknown.body.error.code).toBe("INVALID_CREDENTIALS");
  });

  it("rejects requests without or with a bad access token", async () => {
    await request(t.app).get("/api/users/me").expect(401);
    const res = await request(t.app).get("/api/users/me").set("Authorization", "Bearer not.a.jwt");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("INVALID_TOKEN");
  });

  it("rotates refresh tokens and detects reuse of an old one", async () => {
    const u = await registerUser(t, "s@college.edu");

    const r1 = await request(t.app).post("/api/auth/refresh").set("Cookie", u.cookie);
    expect(r1.status).toBe(200);
    const cookie2 = refreshCookieFrom(r1);
    expect(cookie2).not.toBe(u.cookie);

    // Simulate the old token being stolen and replayed later than the race grace period.
    await t.prisma.refreshToken.updateMany({
      where: { revokedAt: { not: null } },
      data: { revokedAt: new Date(Date.now() - 60_000) },
    });
    const replay = await request(t.app).post("/api/auth/refresh").set("Cookie", u.cookie);
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe("REFRESH_TOKEN_REUSED");

    // The legitimate newer token was revoked too (whole family).
    await request(t.app).post("/api/auth/refresh").set("Cookie", cookie2).expect(401);
  });

  it("logout revokes the session", async () => {
    const u = await registerUser(t, "s@college.edu");
    await request(t.app).post("/api/auth/logout").set("Cookie", u.cookie).expect(204);
    await request(t.app).post("/api/auth/refresh").set("Cookie", u.cookie).expect(401);
  });

  it("refuses cookie-authenticated requests from a foreign origin", async () => {
    const u = await registerUser(t, "s@college.edu");
    const res = await request(t.app)
      .post("/api/auth/refresh")
      .set("Cookie", u.cookie)
      .set("Origin", "https://evil.example");
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("BAD_ORIGIN");
  });
});

describe("suspended users", () => {
  it("are blocked at login, on refresh, and with a still-valid access token", async () => {
    const u = await registerUser(t, "s@college.edu");
    await t.prisma.user.update({ where: { id: u.userId }, data: { status: "SUSPENDED" } });

    const me = await request(t.app).get("/api/users/me").set("Authorization", `Bearer ${u.accessToken}`);
    expect(me.status).toBe(403);
    expect(me.body.error.code).toBe("ACCOUNT_SUSPENDED");

    const refresh = await request(t.app).post("/api/auth/refresh").set("Cookie", u.cookie);
    expect(refresh.status).toBe(403);

    const login = await request(t.app).post("/api/auth/login").send({ email: "s@college.edu", password: PASSWORD });
    expect(login.status).toBe(403);
    expect(login.body.error.code).toBe("ACCOUNT_SUSPENDED");
  });
});

describe("password reset and change", () => {
  it("forgot-password does not reveal whether an account exists", async () => {
    const res = await request(t.app).post("/api/auth/forgot-password").send({ email: "ghost@college.edu" });
    expect(res.status).toBe(202);
    expect(t.email.sent).toHaveLength(0);
  });

  it("resets the password once and logs out all devices", async () => {
    const u = await registerUser(t, "s@college.edu");
    await request(t.app).post("/api/auth/forgot-password").send({ email: "s@college.edu" }).expect(202);
    const token = tokenFromEmail(t.email.lastTo("s@college.edu")!.text);

    await request(t.app).post("/api/auth/reset-password").send({ token, password: "BrandNew456" }).expect(200);
    await request(t.app).post("/api/auth/reset-password").send({ token, password: "Another789" }).expect(400);

    await request(t.app).post("/api/auth/refresh").set("Cookie", u.cookie).expect(401);
    await request(t.app).post("/api/auth/login").send({ email: "s@college.edu", password: PASSWORD }).expect(401);
    await request(t.app).post("/api/auth/login").send({ email: "s@college.edu", password: "BrandNew456" }).expect(200);
  });

  it("change-password requires the current password", async () => {
    const u = await registerUser(t, "s@college.edu");
    const bad = await request(t.app)
      .post("/api/auth/change-password")
      .set("Authorization", `Bearer ${u.accessToken}`)
      .send({ currentPassword: "Nope12345", newPassword: "BrandNew456" });
    expect(bad.body.error.code).toBe("INVALID_CURRENT_PASSWORD");

    const ok = await request(t.app)
      .post("/api/auth/change-password")
      .set("Authorization", `Bearer ${u.accessToken}`)
      .send({ currentPassword: PASSWORD, newPassword: "BrandNew456" });
    expect(ok.status).toBe(200);
    // Old session is gone, a fresh one was issued.
    await request(t.app).post("/api/auth/refresh").set("Cookie", u.cookie).expect(401);
    await request(t.app).post("/api/auth/refresh").set("Cookie", refreshCookieFrom(ok)).expect(200);
  });
});

describe("rate limiting", () => {
  it("returns 429 after too many auth attempts from one IP", async () => {
    const limited = makeTestApp({ AUTH_RATE_LIMIT_MAX: "3" }, t.prisma);
    for (let i = 0; i < 3; i++) {
      await request(limited.app).post("/api/auth/login").send({ email: "x@college.edu", password: "whatever1" }).expect(401);
    }
    const res = await request(limited.app).post("/api/auth/login").send({ email: "x@college.edu", password: "whatever1" });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe("RATE_LIMITED");
  });
});
