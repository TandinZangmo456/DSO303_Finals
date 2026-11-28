import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  act,
  bearer,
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
let catalog: Catalog;
let lender: Awaited<ReturnType<typeof registerUser>>;
let borrower: Awaited<ReturnType<typeof registerUser>>;
let other: Awaited<ReturnType<typeof registerUser>>;
let itemId: string;

beforeEach(async () => {
  await resetDb(t.prisma);
  catalog = await seedCatalog(t.prisma);
  lender = await registerUser(t, "lender@college.edu", "Lena Lender");
  borrower = await registerUser(t, "borrower@college.edu", "Bo Borrower");
  other = await registerUser(t, "other@college.edu", "Ola Other");
  itemId = (await createItem(t, lender.accessToken, catalog, { title: "Tent", maxLoanDays: 7 })).id;
});
afterAll(() => t.prisma.$disconnect());

describe("the full borrowing workflow", () => {
  it("request → approve → handover (both) → return (both) → complete", async () => {
    const loan = await requestLoan(t, borrower.accessToken, itemId, 1, 3);
    expect(loan.status).toBe("REQUESTED");

    const approved = await act(t, lender.accessToken, loan.id, "approve", { note: "See you at the library" });
    expect(approved.body.loan).toMatchObject({ status: "APPROVED", decisionNote: "See you at the library" });

    // One side confirming isn't enough.
    const half = await act(t, lender.accessToken, loan.id, "confirm-handover");
    expect(half.body.loan.status).toBe("APPROVED");
    expect(half.body.loan.confirmations.lenderHandoverAt).not.toBeNull();
    // ...and confirming twice is refused.
    expect((await act(t, lender.accessToken, loan.id, "confirm-handover")).status).toBe(409);

    const handed = await act(t, borrower.accessToken, loan.id, "confirm-handover");
    expect(handed.body.loan.status).toBe("HANDED_OVER");

    await act(t, borrower.accessToken, loan.id, "confirm-return");
    const returned = await act(t, lender.accessToken, loan.id, "confirm-return");
    expect(returned.body.loan.status).toBe("RETURNED");
    expect(returned.body.loan.allowedActions).toEqual(["COMPLETE", "DISPUTE"]);

    const done = await act(t, lender.accessToken, loan.id, "complete");
    expect(done.body.loan).toMatchObject({ status: "COMPLETED", wasOverdue: false, allowedActions: [] });

    const detail = await request(t.app).get(`/api/loans/${loan.id}`).set(bearer(borrower.accessToken));
    expect(detail.body.loan.history.map((h: { toStatus: string }) => h.toStatus)).toEqual([
      "REQUESTED",
      "APPROVED",
      "HANDED_OVER",
      "RETURNED",
      "COMPLETED",
    ]);
    expect(detail.body.loan.item).toMatchObject({ id: itemId, title: "Tent" });
    expect(detail.body.loan.myRole).toBe("BORROWER");

    // Every notable step produced exactly one event in the outbox.
    expect(await outboxTypes(t.prisma, loan.id)).toEqual([
      "LoanRequested",
      "LoanApproved",
      "ItemHandedOver",
      "ItemReturned",
      "LoanCompleted",
    ]);
  });

  it("events carry everything the notifier needs, plus the request's correlation id", async () => {
    const res = await request(t.app)
      .post("/api/loans")
      .set(bearer(borrower.accessToken))
      .set("X-Request-Id", "corr-loan-request-1")
      .send({ itemId, startDate: day(1), endDate: day(2), message: "For a weekend hike" });
    const row = await t.prisma.outboxEvent.findFirstOrThrow({ where: { aggregateId: res.body.loan.id } });
    expect(row.correlationId).toBe("corr-loan-request-1");
    expect(row.payload).toMatchObject({
      type: "LoanRequested",
      correlationId: "corr-loan-request-1",
      payload: {
        itemTitle: "Tent",
        lender: { id: lender.userId, name: "Lena Lender" },
        borrower: { id: borrower.userId, name: "Bo Borrower" },
        startDate: day(1),
        endDate: day(2),
        pickupLocation: "Library",
        message: "For a weekend hike",
      },
    });
  });

  it("reject and cancel paths", async () => {
    const a = await requestLoan(t, borrower.accessToken, itemId, 1, 2);
    const rejected = await act(t, lender.accessToken, a.id, "reject", { reason: "Need it that weekend" });
    expect(rejected.body.loan).toMatchObject({ status: "REJECTED", decisionNote: "Need it that weekend" });

    const b = await requestLoan(t, borrower.accessToken, itemId, 3, 4);
    expect((await act(t, borrower.accessToken, b.id, "cancel")).body.loan.status).toBe("CANCELLED");

    const c = await requestLoan(t, borrower.accessToken, itemId, 5, 6);
    await act(t, lender.accessToken, c.id, "approve");
    const cancelled = await act(t, lender.accessToken, c.id, "cancel", { reason: "It broke" });
    expect(cancelled.body.loan).toMatchObject({ status: "CANCELLED", cancelReason: "It broke" });
    expect(await outboxTypes(t.prisma, c.id)).toContain("LoanCancelled");
  });
});

describe("server-side rules", () => {
  it("only the right party can take each action", async () => {
    const loan = await requestLoan(t, borrower.accessToken, itemId, 1, 2);
    const selfApprove = await act(t, borrower.accessToken, loan.id, "approve");
    expect(selfApprove.status).toBe(409);
    expect(selfApprove.body.error.code).toBe("ACTION_NOT_ALLOWED");
    expect((await act(t, lender.accessToken, loan.id, "cancel")).status).toBe(409);
    // Strangers can't see or touch the loan at all.
    expect((await act(t, other.accessToken, loan.id, "approve")).status).toBe(404);
    expect((await request(t.app).get(`/api/loans/${loan.id}`).set(bearer(other.accessToken))).status).toBe(404);
  });

  it("refuses invalid transitions", async () => {
    const loan = await requestLoan(t, borrower.accessToken, itemId, 1, 2);
    expect((await act(t, lender.accessToken, loan.id, "confirm-return")).status).toBe(409);
    expect((await act(t, lender.accessToken, loan.id, "complete")).status).toBe(409);
    await act(t, lender.accessToken, loan.id, "reject");
    expect((await act(t, lender.accessToken, loan.id, "approve")).status).toBe(409);
  });

  it("owners can't borrow their own items", async () => {
    const res = await request(t.app)
      .post("/api/loans")
      .set(bearer(lender.accessToken))
      .send({ itemId, startDate: day(1), endDate: day(2) });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("CANNOT_BORROW_OWN_ITEM");
  });

  it("validates dates, loan length, item availability and duplicates", async () => {
    const post = (body: object) => request(t.app).post("/api/loans").set(bearer(borrower.accessToken)).send(body);
    expect((await post({ itemId, startDate: day(-1), endDate: day(1) })).status).toBe(400);
    expect((await post({ itemId, startDate: day(3), endDate: day(1) })).status).toBe(400);
    expect((await post({ itemId, startDate: day(200), endDate: day(201) })).status).toBe(400);
    const tooLong = await post({ itemId, startDate: day(1), endDate: day(8) });
    expect(tooLong.body.error.code).toBe("LOAN_TOO_LONG");

    await requestLoan(t, borrower.accessToken, itemId, 1, 2);
    expect((await post({ itemId, startDate: day(4), endDate: day(5) })).body.error.code).toBe("DUPLICATE_REQUEST");

    await request(t.app).patch(`/api/items/${itemId}`).set(bearer(lender.accessToken)).send({ status: "PAUSED" });
    const paused = await request(t.app)
      .post("/api/loans")
      .set(bearer(other.accessToken))
      .send({ itemId, startDate: day(1), endDate: day(2) });
    expect(paused.body.error.code).toBe("ITEM_NOT_AVAILABLE");
  });

  it("suspended users are blocked from loan actions", async () => {
    const loan = await requestLoan(t, borrower.accessToken, itemId, 1, 2);
    await t.prisma.user.update({ where: { id: lender.userId }, data: { status: "SUSPENDED" } });
    expect((await act(t, lender.accessToken, loan.id, "approve")).status).toBe(403);
  });
});

describe("double-booking protection", () => {
  it("approving one request auto-rejects overlapping pending requests", async () => {
    const a = await requestLoan(t, borrower.accessToken, itemId, 3, 5);
    const b = await requestLoan(t, other.accessToken, itemId, 5, 7); // overlaps on day 5
    const third = await registerUser(t, "third@college.edu");
    const c = await requestLoan(t, third.accessToken, itemId, 6, 7); // no overlap with a

    await act(t, lender.accessToken, a.id, "approve");
    const bAfter = await t.prisma.loan.findUniqueOrThrow({ where: { id: b.id } });
    const cAfter = await t.prisma.loan.findUniqueOrThrow({ where: { id: c.id } });
    expect(bAfter.status).toBe("REJECTED");
    expect(bAfter.decisionNote).toMatch(/booked by someone else/);
    expect(cAfter.status).toBe("REQUESTED");
    expect(await outboxTypes(t.prisma, b.id)).toEqual(["LoanRequested", "LoanRejected"]);
  });

  it("new requests for already-booked dates are refused", async () => {
    const a = await requestLoan(t, borrower.accessToken, itemId, 3, 5);
    await act(t, lender.accessToken, a.id, "approve");
    const res = await request(t.app)
      .post("/api/loans")
      .set(bearer(other.accessToken))
      .send({ itemId, startDate: day(5), endDate: day(6) });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("DATES_UNAVAILABLE");
  });

  it("the database itself rejects an overlapping booking, even bypassing the app", async () => {
    const a = await requestLoan(t, borrower.accessToken, itemId, 3, 5);
    await act(t, lender.accessToken, a.id, "approve");
    const sneaky = t.prisma.loan.create({
      data: {
        itemId,
        lenderId: lender.userId,
        borrowerId: other.userId,
        startDate: new Date(`${day(4)}T00:00:00Z`),
        endDate: new Date(`${day(4)}T00:00:00Z`),
        status: "APPROVED",
      },
    });
    await expect(sneaky).rejects.toThrow(/loans_no_overlapping_bookings|23P01/);
  });

  it("an overlap that slips past the app checks becomes 409 DATES_UNAVAILABLE (from the DB constraint)", async () => {
    const a = await requestLoan(t, borrower.accessToken, itemId, 3, 5);
    await act(t, lender.accessToken, a.id, "approve");
    // A pending request for overlapping dates that the app never saw (e.g. created before a race).
    const b = await t.prisma.loan.create({
      data: {
        itemId,
        lenderId: lender.userId,
        borrowerId: other.userId,
        startDate: new Date(`${day(5)}T00:00:00Z`),
        endDate: new Date(`${day(6)}T00:00:00Z`),
      },
    });
    const res = await act(t, lender.accessToken, b.id, "approve");
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("DATES_UNAVAILABLE");
    expect((await t.prisma.loan.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("REQUESTED");
  });

  it("concurrent approvals of overlapping requests: exactly one wins", async () => {
    for (let round = 0; round < 5; round++) {
      const item = await createItem(t, lender.accessToken, catalog, { title: `Item ${round}` });
      const requesters = await Promise.all(
        [0, 1, 2, 3].map((i) => registerUser(t, `r${round}-${i}@college.edu`)),
      );
      const loans = await Promise.all(requesters.map((r) => requestLoan(t, r.accessToken, item.id, 2, 4)));

      const results = await Promise.all(loans.map((l) => act(t, lender.accessToken, l.id, "approve")));
      const statuses = results.map((r) => r.status).sort();
      expect(statuses, JSON.stringify(results.map((r) => r.body))).toEqual([200, 409, 409, 409]);
      for (const r of results.filter((x) => x.status === 409)) {
        expect(["CONCURRENT_UPDATE", "ACTION_NOT_ALLOWED", "DATES_UNAVAILABLE"]).toContain(r.body.error.code);
      }
      const approved = await t.prisma.loan.count({ where: { itemId: item.id, status: "APPROVED" } });
      expect(approved).toBe(1);
    }
  });

  it("both parties confirming handover at the same moment still ends in HANDED_OVER", async () => {
    const loan = await requestLoan(t, borrower.accessToken, itemId, 0, 1);
    await act(t, lender.accessToken, loan.id, "approve");
    const [x, y] = await Promise.all([
      act(t, lender.accessToken, loan.id, "confirm-handover"),
      act(t, borrower.accessToken, loan.id, "confirm-handover"),
    ]);
    expect([x.status, y.status]).toEqual([200, 200]);
    expect((await t.prisma.loan.findUniqueOrThrow({ where: { id: loan.id } })).status).toBe("HANDED_OVER");
    expect((await outboxTypes(t.prisma, loan.id)).filter((e) => e === "ItemHandedOver")).toHaveLength(1);
  });

  it("booked-dates lists only date-holding loans", async () => {
    const a = await requestLoan(t, borrower.accessToken, itemId, 3, 5);
    await requestLoan(t, other.accessToken, itemId, 10, 11); // pending: not booked
    await act(t, lender.accessToken, a.id, "approve");
    const res = await request(t.app).get(`/api/items/${itemId}/booked-dates`).set(bearer(other.accessToken));
    expect(res.body.bookedDates).toEqual([{ startDate: day(3), endDate: day(5) }]);
  });
});

describe("disputes", () => {
  it("borrower or lender can report a problem; the loan becomes DISPUTED", async () => {
    const loan = await handedOverLoan(t, lender.accessToken, borrower.accessToken, itemId);
    const res = await act(t, lender.accessToken, loan.id, "dispute", {
      reason: "NOT_RETURNED",
      description: "Borrower stopped answering messages",
    });
    expect(res.status).toBe(201);
    expect(res.body.loan.status).toBe("DISPUTED");
    expect(res.body.loan.dispute).toMatchObject({ reason: "NOT_RETURNED", status: "OPEN" });
    expect(await outboxTypes(t.prisma, loan.id)).toContain("LoanDisputed");
    // No further actions until an admin resolves it
    expect(res.body.loan.allowedActions).toEqual([]);
  });
});

describe("listing removal and loans", () => {
  it("owners can't remove a listing that is booked; removing cancels pending requests", async () => {
    const a = await requestLoan(t, borrower.accessToken, itemId, 1, 2);
    await act(t, lender.accessToken, a.id, "approve");
    const blocked = await request(t.app).delete(`/api/items/${itemId}`).set(bearer(lender.accessToken));
    expect(blocked.body.error.code).toBe("ITEM_ON_LOAN");

    const item2 = await createItem(t, lender.accessToken, catalog, { title: "Lamp" });
    const pending = await requestLoan(t, borrower.accessToken, item2.id, 1, 2);
    await request(t.app).delete(`/api/items/${item2.id}`).set(bearer(lender.accessToken)).expect(204);
    expect((await t.prisma.loan.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe("CANCELLED");
  });
});

describe("loan history", () => {
  it("filters by role and active/past scope", async () => {
    const a = await requestLoan(t, borrower.accessToken, itemId, 1, 2);
    const b = await requestLoan(t, borrower.accessToken, (await createItem(t, lender.accessToken, catalog, { title: "Board game" })).id, 3, 4);
    await act(t, lender.accessToken, b.id, "reject");
    const mine = (q: string, token = borrower.accessToken) =>
      request(t.app).get(`/api/loans?${q}`).set(bearer(token)).then((r) => r.body);

    expect((await mine("role=BORROWER")).total).toBe(2);
    expect((await mine("role=LENDER")).total).toBe(0);
    expect((await mine("role=LENDER", lender.accessToken)).total).toBe(2);
    const active = await mine("scope=active");
    expect(active.loans.map((l: { id: string }) => l.id)).toEqual([a.id]);
    const past = await mine("scope=past");
    expect(past.loans.map((l: { id: string }) => l.id)).toEqual([b.id]);
  });
});
