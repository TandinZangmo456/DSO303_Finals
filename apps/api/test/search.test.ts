import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, formatDateOnly, todayInTimezone } from "../src/core/dates.js";
import { createItem, makeTestApp, registerUser, resetDb, seedCatalog, type Catalog } from "./helpers.js";

const t = makeTestApp();
let catalog: Catalog;
let owner: Awaited<ReturnType<typeof registerUser>>;
let searcher: Awaited<ReturnType<typeof registerUser>>;

const day = (offset: number) => formatDateOnly(addDays(todayInTimezone("UTC"), offset));

async function search(query: Record<string, string>) {
  const res = await request(t.app)
    .get("/api/search/items")
    .query(query)
    .set("Authorization", `Bearer ${searcher.accessToken}`);
  return res;
}
const titles = (res: request.Response) => res.body.items.map((i: { title: string }) => i.title).sort();

beforeEach(async () => {
  await resetDb(t.prisma);
  catalog = await seedCatalog(t.prisma);
  owner = await registerUser(t, "owner@college.edu", "Owner");
  searcher = await registerUser(t, "searcher@college.edu", "Searcher");
});
afterAll(() => t.prisma.$disconnect());

describe("keyword search and filters", () => {
  beforeEach(async () => {
    await createItem(t, owner.accessToken, catalog, { title: "Casio scientific calculator" });
    await createItem(t, owner.accessToken, catalog, {
      title: "Two-person tent",
      description: "Lightweight dome tent, waterproof, fits two people.",
      categoryId: catalog.campingId,
      condition: "LIKE_NEW",
      pickupLocationId: catalog.gateId,
    });
    await createItem(t, owner.accessToken, catalog, {
      title: "Extension cord 5m",
      description: "Four sockets with surge protection, ideal for hostel rooms.",
      condition: "FAIR",
    });
  });

  it("matches keywords in title or description, case-insensitively, all terms required", async () => {
    expect(titles(await search({ q: "TENT" }))).toEqual(["Two-person tent"]);
    expect(titles(await search({ q: "hostel" }))).toEqual(["Extension cord 5m"]);
    expect(titles(await search({ q: "tent waterproof" }))).toEqual(["Two-person tent"]);
    expect(titles(await search({ q: "tent calculator" }))).toEqual([]);
  });

  it("treats SQL wildcards and quotes as plain text", async () => {
    const res = await search({ q: "'; DROP TABLE items; --" });
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(0);
  });

  it("filters by category, condition list and pickup location", async () => {
    expect(titles(await search({ categoryId: catalog.campingId }))).toEqual(["Two-person tent"]);
    expect(titles(await search({ condition: "GOOD,FAIR" }))).toEqual(["Casio scientific calculator", "Extension cord 5m"]);
    expect(titles(await search({ pickupLocationId: catalog.gateId }))).toEqual(["Two-person tent"]);
  });

  it("paginates and reports totals", async () => {
    const res = await search({ pageSize: "2", page: "2", sort: "title" });
    expect(res.body).toMatchObject({ page: 2, pageSize: 2, total: 3, totalPages: 2 });
    expect(res.body.items.map((i: { title: string }) => i.title)).toEqual(["Two-person tent"]);
  });

  it("rejects malformed query parameters", async () => {
    expect((await search({ condition: "SHINY" })).status).toBe(400);
    expect((await search({ availableFrom: day(1) })).status).toBe(400);
    expect((await search({ availableFrom: day(5), availableTo: day(1) })).status).toBe(400);
    expect((await search({ availableFrom: "2026-02-30", availableTo: "2026-03-01" })).status).toBe(400);
    expect((await search({ availableFrom: day(-3), availableTo: day(1) })).status).toBe(400);
  });
});

describe("visibility", () => {
  it("excludes paused and removed items and items of suspended owners", async () => {
    const paused = await createItem(t, owner.accessToken, catalog, { title: "Paused thing" });
    const removed = await createItem(t, owner.accessToken, catalog, { title: "Removed thing" });
    await createItem(t, owner.accessToken, catalog, { title: "Visible thing" });
    await t.prisma.item.update({ where: { id: paused.id }, data: { status: "PAUSED" } });
    await t.prisma.item.update({ where: { id: removed.id }, data: { status: "REMOVED" } });
    expect(titles(await search({ q: "thing" }))).toEqual(["Visible thing"]);

    await t.prisma.user.update({ where: { id: owner.userId }, data: { status: "SUSPENDED" } });
    expect(titles(await search({ q: "thing" }))).toEqual([]);
  });
});

describe("availability for dates", () => {
  async function addLoan(itemId: string, start: number, end: number, status: string) {
    await t.prisma.loan.create({
      data: {
        itemId,
        lenderId: owner.userId,
        borrowerId: searcher.userId,
        startDate: new Date(`${day(start)}T00:00:00Z`),
        endDate: new Date(`${day(end)}T00:00:00Z`),
        status: status as never,
      },
    });
  }

  it("excludes items booked on any overlapping day (inclusive ranges)", async () => {
    const tent = await createItem(t, owner.accessToken, catalog, { title: "Tent" });
    await createItem(t, owner.accessToken, catalog, { title: "Calculator" });
    await addLoan(tent.id, 10, 12, "APPROVED");

    const window = (from: number, to: number) => search({ availableFrom: day(from), availableTo: day(to) });
    expect(titles(await window(5, 9))).toEqual(["Calculator", "Tent"]); // ends the day before
    expect(titles(await window(12, 14))).toEqual(["Calculator"]); // shares the last day
    expect(titles(await window(8, 10))).toEqual(["Calculator"]); // shares the first day
    expect(titles(await window(11, 11))).toEqual(["Calculator"]); // inside
    expect(titles(await window(13, 15))).toEqual(["Calculator", "Tent"]); // starts the day after
  });

  it("only date-holding loans block availability; pending requests do not", async () => {
    const tent = await createItem(t, owner.accessToken, catalog, { title: "Tent" });
    await addLoan(tent.id, 3, 4, "REQUESTED");
    await addLoan(tent.id, 3, 4, "REJECTED");
    await addLoan(tent.id, 3, 4, "CANCELLED");
    expect(titles(await search({ availableFrom: day(3), availableTo: day(4) }))).toEqual(["Tent"]);

    await addLoan(tent.id, 4, 5, "HANDED_OVER");
    expect(titles(await search({ availableFrom: day(3), availableTo: day(4) }))).toEqual([]);
  });

  it("excludes items whose max loan period is shorter than the requested range", async () => {
    await createItem(t, owner.accessToken, catalog, { title: "Short loan", maxLoanDays: 2 });
    await createItem(t, owner.accessToken, catalog, { title: "Long loan", maxLoanDays: 14 });
    expect(titles(await search({ availableFrom: day(1), availableTo: day(3) }))).toEqual(["Long loan"]);
  });
});
