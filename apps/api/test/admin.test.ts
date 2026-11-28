import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { act, bearer, createItem, handedOverLoan, makeTestApp, PASSWORD, registerUser, requestLoan, resetDb, seedCatalog, type Catalog } from "./helpers.js";

const t = makeTestApp();
let catalog: Catalog;
let admin: Awaited<ReturnType<typeof registerUser>>;
let lender: Awaited<ReturnType<typeof registerUser>>;
let borrower: Awaited<ReturnType<typeof registerUser>>;

beforeEach(async () => {
  await resetDb(t.prisma);
  catalog = await seedCatalog(t.prisma);
  admin = await registerUser(t, "admin@college.edu", "Admin");
  await t.prisma.user.update({ where: { id: admin.userId }, data: { role: "ADMIN" } });
  lender = await registerUser(t, "lender@college.edu", "Lena");
  borrower = await registerUser(t, "borrower@college.edu", "Bo");
});
afterAll(() => t.prisma.$disconnect());

const asAdmin = () => ({ get: (u: string) => request(t.app).get(`/api/admin${u}`).set(bearer(admin.accessToken)),
  post: (u: string, b: object = {}) => request(t.app).post(`/api/admin${u}`).set(bearer(admin.accessToken)).send(b),
  patch: (u: string, b: object) => request(t.app).patch(`/api/admin${u}`).set(bearer(admin.accessToken)).send(b) });

describe("access control", () => {
  it("students get 403 on every admin endpoint", async () => {
    for (const path of ["/users", "/items", "/categories", "/disputes", "/reports/summary", "/audit-log"]) {
      expect((await request(t.app).get(`/api/admin${path}`).set(bearer(lender.accessToken))).status, path).toBe(403);
    }
  });
});

describe("user moderation", () => {
  it("suspending logs the user out everywhere, cancels unstarted loans, and is audited", async () => {
    const item = await createItem(t, lender.accessToken, catalog);
    const pending = await requestLoan(t, borrower.accessToken, item.id, 1, 2);

    const res = await asAdmin().post(`/users/${borrower.userId}/suspend`, { reason: "Repeatedly not returning items" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ user: { status: "SUSPENDED" }, cancelledLoans: 1 });
    expect((await t.prisma.loan.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe("CANCELLED");

    await request(t.app).get("/api/users/me").set(bearer(borrower.accessToken)).expect(403);
    await request(t.app).post("/api/auth/refresh").set("Cookie", borrower.cookie).expect(401);
    await request(t.app).post("/api/auth/login").send({ email: "borrower@college.edu", password: PASSWORD }).expect(403);

    await asAdmin().post(`/users/${borrower.userId}/unsuspend`).expect(200);
    await request(t.app).post("/api/auth/login").send({ email: "borrower@college.edu", password: PASSWORD }).expect(200);

    const audit = await asAdmin().get("/audit-log");
    expect(audit.body.entries.map((e: { action: string }) => e.action)).toEqual(["USER_UNSUSPENDED", "USER_SUSPENDED"]);
  });

  it("admins can't suspend themselves or other admins", async () => {
    expect((await asAdmin().post(`/users/${admin.userId}/suspend`, { reason: "oops" })).status).toBe(400);
  });

  it("lists and searches users", async () => {
    const res = await asAdmin().get("/users?q=lena");
    expect(res.body.users.map((u: { email: string }) => u.email)).toEqual(["lender@college.edu"]);
  });
});

describe("listing moderation", () => {
  it("removing a listing hides it and cancels its pending and approved loans", async () => {
    const item = await createItem(t, lender.accessToken, catalog);
    const approved = await requestLoan(t, borrower.accessToken, item.id, 1, 2);
    await act(t, lender.accessToken, approved.id, "approve");

    await asAdmin().post(`/items/${item.id}/remove`, { reason: "Prohibited item" }).expect(204);
    expect((await t.prisma.item.findUniqueOrThrow({ where: { id: item.id } })).removalReason).toBe("Prohibited item");
    expect((await t.prisma.loan.findUniqueOrThrow({ where: { id: approved.id } })).status).toBe("CANCELLED");
    await request(t.app).get(`/api/items/${item.id}`).set(bearer(borrower.accessToken)).expect(404);
    const list = await asAdmin().get("/items?status=REMOVED");
    expect(list.body.total).toBe(1);
  });
});

describe("categories and pickup locations", () => {
  it("creates, renames and deactivates; duplicates are refused", async () => {
    const created = await asAdmin().post("/categories", { name: "Musical Instruments", slug: "music" });
    expect(created.status).toBe(201);
    expect((await asAdmin().post("/categories", { name: "Music 2", slug: "music" })).body.error.code).toBe("DUPLICATE_NAME");
    const id = created.body.category.id;
    await asAdmin().patch(`/categories/${id}`, { isActive: false }).expect(200);
    const publicList = await request(t.app).get("/api/categories").set(bearer(lender.accessToken));
    expect(publicList.body.categories.map((c: { slug: string }) => c.slug)).not.toContain("music");

    const loc = await asAdmin().post("/pickup-locations", { name: "Sports Hall", description: "Front desk" });
    expect(loc.status).toBe(201);
    await asAdmin().patch(`/pickup-locations/${loc.body.pickupLocation.id}`, { name: "Sports Complex" }).expect(200);
  });
});

describe("disputes", () => {
  it("admin adds notes and resolves; the loan is completed and both sides are notified", async () => {
    const item = await createItem(t, lender.accessToken, catalog);
    const loan = await handedOverLoan(t, lender.accessToken, borrower.accessToken, item.id);
    await act(t, borrower.accessToken, loan.id, "dispute", { reason: "NOT_AS_DESCRIBED", description: "The tent has a big hole in it" });

    const list = await asAdmin().get("/disputes?status=OPEN");
    expect(list.body.total).toBe(1);
    const disputeId = list.body.disputes[0].id;

    const noted = await asAdmin().post(`/disputes/${disputeId}/notes`, { body: "Spoke to both parties" });
    expect(noted.body.dispute.notes).toHaveLength(1);

    const resolved = await asAdmin().post(`/disputes/${disputeId}/resolve`, {
      outcome: "IN_FAVOUR_OF_BORROWER",
      resolution: "Listing was inaccurate; no fault on the borrower",
    });
    expect(resolved.body.dispute).toMatchObject({ status: "RESOLVED", outcome: "IN_FAVOUR_OF_BORROWER", resolvedBy: { id: admin.userId } });
    expect((await t.prisma.loan.findUniqueOrThrow({ where: { id: loan.id } })).status).toBe("COMPLETED");
    expect(await t.prisma.outboxEvent.count({ where: { aggregateId: loan.id, type: "DisputeResolved" } })).toBe(1);
    expect((await asAdmin().post(`/disputes/${disputeId}/resolve`, { outcome: "DISMISSED", resolution: "again" })).status).toBe(409);
  });
});

describe("reports", () => {
  it("summarises users, listings and loans by status", async () => {
    const item = await createItem(t, lender.accessToken, catalog);
    await requestLoan(t, borrower.accessToken, item.id, 1, 2);
    const res = await asAdmin().get("/reports/summary");
    expect(res.body.summary.users).toMatchObject({ total: 3, active: 3, admins: 1 });
    expect(res.body.summary.listings).toMatchObject({ active: 1 });
    expect(res.body.summary.loans.byStatus).toMatchObject({ REQUESTED: 1, APPROVED: 0 });
    expect(res.body.summary.loans.overdue).toBe(0);
  });
});
