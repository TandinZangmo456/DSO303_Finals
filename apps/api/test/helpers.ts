import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Express } from "express";
import request from "supertest";
import { expect } from "vitest";
import { createApp } from "../src/app.js";
import { loadEnv } from "../src/config/env.js";
import { createPrisma, type PrismaClient } from "../src/core/db.js";
import { InMemoryEmailSender } from "../src/core/email/email-sender.js";
import { createLogger } from "../src/core/logger.js";
import { LocalDiskStorage } from "../src/core/storage/index.js";
import { OutboxEventPublisher } from "../src/core/events/outbox-event-publisher.js";
import { NullNotifierClient } from "../src/core/notifier-client.js";
import { buildContainer, type Container } from "../src/container.js";
import { testEnvVars } from "./test-env.js";

export interface TestApp {
  app: Express;
  prisma: PrismaClient;
  email: InMemoryEmailSender;
  storage: LocalDiskStorage;
  c: Container;
}

export function makeTestApp(envOverrides: NodeJS.ProcessEnv = {}, prisma?: PrismaClient): TestApp {
  const env = loadEnv({ ...testEnvVars, ...envOverrides });
  const logger = createLogger({ level: "silent", pretty: false, service: "api-test" });
  const db = prisma ?? createPrisma(env.DATABASE_URL);
  const email = new InMemoryEmailSender();
  // Each test app writes photos to its own throwaway directory.
  const storage = new LocalDiskStorage(mkdtempSync(path.join(tmpdir(), "borrowbox-test-")), env.API_PUBLIC_URL);
  const c = buildContainer({
    env,
    logger,
    prisma: db,
    emailSender: email,
    storage,
    events: new OutboxEventPublisher(db),
    notifier: new NullNotifierClient(),
  });
  return { app: createApp(c), prisma: db, email, storage, c };
}

/** Empties every table between tests (CASCADE follows foreign keys). */
export async function resetDb(prisma: PrismaClient) {
  await prisma.$executeRaw`TRUNCATE users, categories, pickup_locations, outbox_events, rate_limit_buckets RESTART IDENTITY CASCADE`;
}

export function tokenFromEmail(text: string): string {
  const match = text.match(/token=([A-Za-z0-9_-]+)/);
  if (!match) throw new Error(`No token in email: ${text}`);
  return match[1]!;
}

export function refreshCookieFrom(res: request.Response): string {
  const raw = res.headers["set-cookie"] as unknown as string[] | undefined;
  const cookie = raw?.find((c) => c.startsWith("bb_refresh="));
  if (!cookie) throw new Error("No refresh cookie set");
  return cookie.split(";")[0]!;
}

export const PASSWORD = "Secret123";

/** Sign up, click the verification link, log in. */
export async function registerUser(t: TestApp, email: string, fullName = "Test Student") {
  const signup = await request(t.app).post("/api/auth/signup").send({ email, password: PASSWORD, fullName });
  expect(signup.status).toBe(201);
  const token = tokenFromEmail(t.email.lastTo(email)!.text);
  await request(t.app).post("/api/auth/verify-email").send({ token }).expect(200);
  const login = await request(t.app).post("/api/auth/login").send({ email, password: PASSWORD }).expect(200);
  return {
    userId: login.body.user.id as string,
    accessToken: login.body.accessToken as string,
    cookie: refreshCookieFrom(login),
  };
}

/** Creates a couple of categories and pickup locations, returns their ids. */
export async function seedCatalog(prisma: PrismaClient) {
  const [electronics, camping, retired] = await Promise.all([
    prisma.category.create({ data: { name: "Electronics", slug: "electronics" } }),
    prisma.category.create({ data: { name: "Camping", slug: "camping" } }),
    prisma.category.create({ data: { name: "Retired", slug: "retired", isActive: false } }),
  ]);
  const [library, gate] = await Promise.all([
    prisma.pickupLocation.create({ data: { name: "Library" } }),
    prisma.pickupLocation.create({ data: { name: "Main Gate" } }),
  ]);
  return {
    electronicsId: electronics.id,
    campingId: camping.id,
    retiredCategoryId: retired.id,
    libraryId: library.id,
    gateId: gate.id,
  };
}

export type Catalog = Awaited<ReturnType<typeof seedCatalog>>;

export async function createItem(
  t: TestApp,
  accessToken: string,
  catalog: Catalog,
  overrides: Record<string, unknown> = {},
) {
  const res = await request(t.app)
    .post("/api/items")
    .set("Authorization", `Bearer ${accessToken}`)
    .send({
      title: "Casio fx-991EX calculator",
      description: "Scientific calculator, works perfectly. Comes with cover.",
      categoryId: catalog.electronicsId,
      condition: "GOOD",
      pickupLocationId: catalog.libraryId,
      maxLoanDays: 7,
      ...overrides,
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.item as { id: string; title: string; status: string };
}

/** YYYY-MM-DD for today + offset (tests run with APP_TIMEZONE=UTC). */
export function day(offset: number): string {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return new Date(d.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export async function requestLoan(t: TestApp, token: string, itemId: string, start: number, end: number) {
  const res = await request(t.app).post("/api/loans").set(bearer(token)).send({ itemId, startDate: day(start), endDate: day(end) });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.loan as { id: string; status: string };
}

export async function act(t: TestApp, token: string, loanId: string, action: string, body: object = {}) {
  return request(t.app).post(`/api/loans/${loanId}/${action}`).set(bearer(token)).send(body);
}

/** Event types written to the outbox, oldest first. */
export async function outboxTypes(prisma: PrismaClient, loanId?: string): Promise<string[]> {
  const rows = await prisma.outboxEvent.findMany({
    where: loanId ? { aggregateId: loanId } : {},
    orderBy: { occurredAt: "asc" },
  });
  return rows.map((r) => r.type);
}

/** Drives a loan to HANDED_OVER through the API. */
export async function handedOverLoan(t: TestApp, lender: string, borrower: string, itemId: string, start = 0, end = 2) {
  const loan = await requestLoan(t, borrower, itemId, start, end);
  expect((await act(t, lender, loan.id, "approve")).status).toBe(200);
  expect((await act(t, lender, loan.id, "confirm-handover")).status).toBe(200);
  expect((await act(t, borrower, loan.id, "confirm-handover")).body.loan.status).toBe("HANDED_OVER");
  return loan;
}

/** Drives a loan all the way to COMPLETED. */
export async function completedLoan(t: TestApp, lender: string, borrower: string, itemId: string, start = 0, end = 2) {
  const loan = await handedOverLoan(t, lender, borrower, itemId, start, end);
  await act(t, lender, loan.id, "confirm-return");
  expect((await act(t, borrower, loan.id, "confirm-return")).body.loan.status).toBe("RETURNED");
  expect((await act(t, lender, loan.id, "complete")).body.loan.status).toBe("COMPLETED");
  return loan;
}
