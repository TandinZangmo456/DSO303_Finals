import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  act,
  createItem,
  day,
  handedOverLoan,
  makeTestApp,
  outboxTypes,
  registerUser,
  requestLoan,
  resetDb,
  seedCatalog,
  type Catalog,
} from "./helpers.js";

const t = makeTestApp();
let lender: Awaited<ReturnType<typeof registerUser>>;
let borrower: Awaited<ReturnType<typeof registerUser>>;
let itemId: string;
let catalog: Catalog;

beforeEach(async () => {
  await resetDb(t.prisma);
  catalog = await seedCatalog(t.prisma);
  lender = await registerUser(t, "lender@college.edu");
  borrower = await registerUser(t, "borrower@college.edu");
  itemId = (await createItem(t, lender.accessToken, catalog, { maxLoanDays: 14 })).id;
});
afterAll(() => t.prisma.$disconnect());

/** Moves a loan's dates into the past (as if time had passed). */
async function shiftDates(loanId: string, start: number, end: number) {
  await t.prisma.loan.update({
    where: { id: loanId },
    data: { startDate: new Date(`${day(start)}T00:00:00Z`), endDate: new Date(`${day(end)}T00:00:00Z`) },
  });
}

describe("scheduler jobs", () => {
  it("marks loans overdue once the end date has passed, and alerts", async () => {
    const loan = await handedOverLoan(t, lender.accessToken, borrower.accessToken, itemId, 0, 1);
    await shiftDates(loan.id, -5, -2);

    const result = await t.c.loanJobs.runAll();
    expect(result.markedOverdue).toBe(1);
    const row = await t.prisma.loan.findUniqueOrThrow({ where: { id: loan.id } });
    expect(row).toMatchObject({ status: "OVERDUE", wasOverdue: true });
    const event = await t.prisma.outboxEvent.findFirstOrThrow({ where: { aggregateId: loan.id, type: "LoanOverdue" } });
    expect((event.payload as { payload: { daysOverdue: number } }).payload.daysOverdue).toBe(2);
  });

  it("is idempotent: running twice does not duplicate transitions or notifications", async () => {
    const loan = await handedOverLoan(t, lender.accessToken, borrower.accessToken, itemId, 0, 1);
    await shiftDates(loan.id, -5, -2);
    await t.c.loanJobs.runAll();
    const second = await t.c.loanJobs.runAll();
    expect(second).toEqual({ dueSoonReminders: 0, markedOverdue: 0, overdueAlerts: 0, expiredRequests: 0, autoCompleted: 0 });
    expect((await outboxTypes(t.prisma, loan.id)).filter((e) => e === "LoanOverdue")).toHaveLength(1);
  });

  it("concurrent scheduler runs don't double-process", async () => {
    const loan = await handedOverLoan(t, lender.accessToken, borrower.accessToken, itemId, 0, 1);
    await shiftDates(loan.id, -5, -2);
    const [a, b] = await Promise.all([t.c.loanJobs.runAll(), t.c.loanJobs.runAll()]);
    expect(a.markedOverdue + b.markedOverdue).toBe(1);
    expect((await outboxTypes(t.prisma, loan.id)).filter((e) => e === "LoanOverdue")).toHaveLength(1);
  });

  it("repeats overdue alerts after the configured interval", async () => {
    const loan = await handedOverLoan(t, lender.accessToken, borrower.accessToken, itemId, 0, 1);
    await shiftDates(loan.id, -5, -2);
    await t.c.loanJobs.runAll();
    const tomorrow = new Date(Date.now() + 25 * 3600_000);
    expect((await t.c.loanJobs.runAll(tomorrow)).overdueAlerts).toBe(1);
    expect((await outboxTypes(t.prisma, loan.id)).filter((e) => e === "LoanOverdue")).toHaveLength(2);
  });

  it("sends one due-soon reminder the day before the due date", async () => {
    const loan = await handedOverLoan(t, lender.accessToken, borrower.accessToken, itemId, 0, 1);
    const otherItem = await createItem(t, lender.accessToken, catalog, { title: "Far away loan" });
    const far = await handedOverLoan(t, lender.accessToken, borrower.accessToken, otherItem.id, 0, 5);

    expect((await t.c.loanJobs.runAll()).dueSoonReminders).toBe(1);
    expect((await t.c.loanJobs.runAll()).dueSoonReminders).toBe(0);
    expect(await outboxTypes(t.prisma, loan.id)).toContain("LoanDueSoon");
    expect(await outboxTypes(t.prisma, far.id)).not.toContain("LoanDueSoon");
  });

  it("expires requests nobody answered before the start date", async () => {
    const loan = await requestLoan(t, borrower.accessToken, itemId, 1, 2);
    await shiftDates(loan.id, -1, 2);
    expect((await t.c.loanJobs.runAll()).expiredRequests).toBe(1);
    const row = await t.prisma.loan.findUniqueOrThrow({ where: { id: loan.id } });
    expect(row.status).toBe("CANCELLED");
  });

  it("auto-completes returned loans after the inspection window", async () => {
    const loan = await handedOverLoan(t, lender.accessToken, borrower.accessToken, itemId, 0, 1);
    await act(t, lender.accessToken, loan.id, "confirm-return");
    await act(t, borrower.accessToken, loan.id, "confirm-return");
    expect((await t.c.loanJobs.runAll()).autoCompleted).toBe(0);
    const later = new Date(Date.now() + 49 * 3600_000);
    expect((await t.c.loanJobs.runAll(later)).autoCompleted).toBe(1);
    expect((await t.prisma.loan.findUniqueOrThrow({ where: { id: loan.id } })).status).toBe("COMPLETED");
  });

  it("overdue items can still be returned, and count as late", async () => {
    const loan = await handedOverLoan(t, lender.accessToken, borrower.accessToken, itemId, 0, 1);
    await shiftDates(loan.id, -5, -2);
    await t.c.loanJobs.runAll();
    await act(t, lender.accessToken, loan.id, "confirm-return");
    const res = await act(t, borrower.accessToken, loan.id, "confirm-return");
    expect(res.body.loan).toMatchObject({ status: "RETURNED", wasOverdue: true });
  });
});
