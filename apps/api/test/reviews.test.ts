import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { bearer, completedLoan, createItem, handedOverLoan, makeTestApp, registerUser, resetDb, seedCatalog, type Catalog } from "./helpers.js";

const t = makeTestApp();
let catalog: Catalog;
let lender: Awaited<ReturnType<typeof registerUser>>;
let borrower: Awaited<ReturnType<typeof registerUser>>;

beforeEach(async () => {
  await resetDb(t.prisma);
  catalog = await seedCatalog(t.prisma);
  lender = await registerUser(t, "lender@college.edu", "Lena");
  borrower = await registerUser(t, "borrower@college.edu", "Bo");
});
afterAll(() => t.prisma.$disconnect());

const review = (token: string, loanId: string, rating: number, comment = "Smooth and friendly") =>
  request(t.app).post(`/api/loans/${loanId}/reviews`).set(bearer(token)).send({ rating, comment });

describe("reviews", () => {
  it("each party reviews the other once, only after completion", async () => {
    const item = await createItem(t, lender.accessToken, catalog);
    const ongoing = await handedOverLoan(t, lender.accessToken, borrower.accessToken, item.id, 0, 1);
    const early = await review(borrower.accessToken, ongoing.id, 5);
    expect(early.body.error.code).toBe("LOAN_NOT_COMPLETED");

    const item2 = await createItem(t, lender.accessToken, catalog, { title: "Projector" });
    const loan = await completedLoan(t, lender.accessToken, borrower.accessToken, item2.id, 3, 4);
    const r1 = await review(borrower.accessToken, loan.id, 5, "Great lender");
    expect(r1.status).toBe(201);
    expect(r1.body.review).toMatchObject({ rating: 5, reviewerRole: "BORROWER", reviewee: { id: lender.userId } });
    expect((await review(borrower.accessToken, loan.id, 1)).body.error.code).toBe("ALREADY_REVIEWED");
    expect((await review(lender.accessToken, loan.id, 4, "Returned on time")).status).toBe(201);

    const stranger = await registerUser(t, "x@college.edu");
    expect((await review(stranger.accessToken, loan.id, 1)).status).toBe(404);

    const onLoan = await request(t.app).get(`/api/loans/${loan.id}/reviews`).set(bearer(lender.accessToken));
    expect(onLoan.body.reviews).toHaveLength(2);
    expect(onLoan.body.canReview).toBe(false);
  });

  it("validates rating and comment", async () => {
    const item = await createItem(t, lender.accessToken, catalog);
    const loan = await completedLoan(t, lender.accessToken, borrower.accessToken, item.id);
    expect((await review(borrower.accessToken, loan.id, 6)).status).toBe(400);
    expect((await review(borrower.accessToken, loan.id, 0)).status).toBe(400);
    expect((await review(borrower.accessToken, loan.id, 3, "")).status).toBe(400);
  });
});

describe("trust profile", () => {
  it("shows average rating, completed loans and on-time return rate", async () => {
    // Two completed loans where Bo borrows; one of them was overdue.
    const a = await completedLoan(t, lender.accessToken, borrower.accessToken, (await createItem(t, lender.accessToken, catalog)).id);
    const b = await completedLoan(t, lender.accessToken, borrower.accessToken,
      (await createItem(t, lender.accessToken, catalog, { title: "Second item" })).id);
    await t.prisma.loan.update({ where: { id: b.id }, data: { wasOverdue: true } });
    await review(lender.accessToken, a.id, 5);
    await review(lender.accessToken, b.id, 2);

    const res = await request(t.app).get(`/api/users/${borrower.userId}/trust`).set(bearer(lender.accessToken));
    expect(res.body.trust).toMatchObject({
      fullName: "Bo",
      averageRating: 3.5,
      ratingCount: 2,
      ratingAsBorrower: 3.5,
      ratingAsLender: null,
      completedLoans: 2,
      completedAsBorrower: 2,
      onTimeReturnRate: 0.5,
    });

    const lenderTrust = await request(t.app).get(`/api/users/${lender.userId}/trust`).set(bearer(borrower.accessToken));
    expect(lenderTrust.body.trust).toMatchObject({ completedAsLender: 2, averageRating: null, onTimeReturnRate: null });

    const received = await request(t.app).get(`/api/users/${borrower.userId}/reviews`).set(bearer(lender.accessToken));
    expect(received.body.total).toBe(2);
  });
});
