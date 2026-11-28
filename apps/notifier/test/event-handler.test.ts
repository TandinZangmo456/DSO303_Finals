import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { NotificationEventHandler } from "../src/notifications/event-handler.js";
import { loanEvent, logger, makePrisma, resetNotifyDb } from "./helpers.js";

const prisma = makePrisma();
const handler = new NotificationEventHandler(prisma, "https://borrowbox.example", logger);

beforeEach(() => resetNotifyDb(prisma));
afterAll(() => prisma.$disconnect());

describe("event handling", () => {
  it("creates one notification per recipient, carrying the correlation id", async () => {
    await handler.handle(loanEvent("ItemHandedOver"));
    const rows = await prisma.notification.findMany();
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.status === "PENDING" && r.correlationId === "corr-test-1")).toBe(true);
  });

  it("is idempotent: the same event handled twice (even concurrently) yields one set of messages", async () => {
    const e = loanEvent("LoanOverdue", { daysOverdue: 1 });
    await handler.handle(e);
    await handler.handle(e);
    await Promise.all([handler.handle(e), handler.handle(e)]);
    expect(await prisma.notification.count()).toBe(2);
    expect(await prisma.processedEvent.count()).toBe(1);
  });

  it("rejects malformed events so the bus can retry / dead-letter them", async () => {
    await expect(handler.handle({ id: "nope", type: "LoanRequested", payload: {} } as never)).rejects.toThrow(/Malformed/);
  });
});
