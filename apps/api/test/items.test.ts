import { existsSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createItem, makeTestApp, registerUser, resetDb, seedCatalog, type Catalog } from "./helpers.js";

const t = makeTestApp({ MAX_PHOTOS_PER_ITEM: "3", MAX_PHOTO_MB: "1" });
let catalog: Catalog;

beforeEach(async () => {
  await resetDb(t.prisma);
  catalog = await seedCatalog(t.prisma);
});
afterAll(() => t.prisma.$disconnect());

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

/** A small JPEG that carries EXIF metadata (like a phone photo would). */
function jpegWithExif(width = 2400, height = 1200) {
  return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 50, b: 50 } } })
    .jpeg()
    .withExif({ IFD0: { Copyright: "secret-location-data" } })
    .toBuffer();
}

describe("listings", () => {
  it("creates a listing with category, pickup location and owner", async () => {
    const owner = await registerUser(t, "owner@college.edu", "Owner");
    const item = await createItem(t, owner.accessToken, catalog);
    const res = await request(t.app).get(`/api/items/${item.id}`).set(auth(owner.accessToken));
    expect(res.body.item).toMatchObject({
      title: "Casio fx-991EX calculator",
      status: "ACTIVE",
      condition: "GOOD",
      maxLoanDays: 7,
      category: { id: catalog.electronicsId, name: "Electronics" },
      pickupLocation: { id: catalog.libraryId, name: "Library" },
      owner: { id: owner.userId, fullName: "Owner" },
      photos: [],
    });
  });

  it("validates input and rejects inactive or unknown categories", async () => {
    const owner = await registerUser(t, "owner@college.edu");
    const bad = await request(t.app)
      .post("/api/items")
      .set(auth(owner.accessToken))
      .send({ title: "x", description: "short", condition: "BROKEN", maxLoanDays: 999 });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("VALIDATION_ERROR");

    const inactive = await request(t.app).post("/api/items").set(auth(owner.accessToken)).send({
      title: "Old thing",
      description: "This category is no longer active",
      categoryId: catalog.retiredCategoryId,
      condition: "FAIR",
      pickupLocationId: catalog.libraryId,
      maxLoanDays: 3,
    });
    expect(inactive.body.error.code).toBe("INVALID_CATEGORY");
  });

  it("only the owner can edit, pause or remove", async () => {
    const owner = await registerUser(t, "owner@college.edu");
    const other = await registerUser(t, "other@college.edu");
    const item = await createItem(t, owner.accessToken, catalog);

    const edit = await request(t.app).patch(`/api/items/${item.id}`).set(auth(other.accessToken)).send({ title: "Hijacked" });
    expect(edit.status).toBe(403);
    expect(edit.body.error.code).toBe("NOT_ITEM_OWNER");
    await request(t.app).delete(`/api/items/${item.id}`).set(auth(other.accessToken)).expect(403);

    const ok = await request(t.app)
      .patch(`/api/items/${item.id}`)
      .set(auth(owner.accessToken))
      .send({ title: "Casio calculator (updated)", maxLoanDays: 3 });
    expect(ok.body.item).toMatchObject({ title: "Casio calculator (updated)", maxLoanDays: 3 });
  });

  it("owners cannot set REMOVED via PATCH (only DELETE)", async () => {
    const owner = await registerUser(t, "owner@college.edu");
    const item = await createItem(t, owner.accessToken, catalog);
    const res = await request(t.app).patch(`/api/items/${item.id}`).set(auth(owner.accessToken)).send({ status: "REMOVED" });
    expect(res.status).toBe(400);
  });

  it("paused items stay visible to others; removed items disappear", async () => {
    const owner = await registerUser(t, "owner@college.edu");
    const other = await registerUser(t, "other@college.edu");
    const item = await createItem(t, owner.accessToken, catalog);

    await request(t.app).patch(`/api/items/${item.id}`).set(auth(owner.accessToken)).send({ status: "PAUSED" }).expect(200);
    const paused = await request(t.app).get(`/api/items/${item.id}`).set(auth(other.accessToken));
    expect(paused.body.item.status).toBe("PAUSED");

    await request(t.app).delete(`/api/items/${item.id}`).set(auth(owner.accessToken)).expect(204);
    await request(t.app).get(`/api/items/${item.id}`).set(auth(other.accessToken)).expect(404);
    // Removed listings drop out of "my listings" and can't be edited any more.
    const mine = await request(t.app).get("/api/items/mine").set(auth(owner.accessToken));
    expect(mine.body.items).toHaveLength(0);
    await request(t.app).patch(`/api/items/${item.id}`).set(auth(owner.accessToken)).send({ title: "Back" }).expect(404);
  });

  it("hides listings of suspended users from others", async () => {
    const owner = await registerUser(t, "owner@college.edu");
    const other = await registerUser(t, "other@college.edu");
    const item = await createItem(t, owner.accessToken, catalog);
    await t.prisma.user.update({ where: { id: owner.userId }, data: { status: "SUSPENDED" } });
    await request(t.app).get(`/api/items/${item.id}`).set(auth(other.accessToken)).expect(404);
  });
});

describe("photos", () => {
  it("re-encodes uploads to WebP, strips EXIF, caps dimensions, and serves them", async () => {
    const owner = await registerUser(t, "owner@college.edu");
    const item = await createItem(t, owner.accessToken, catalog);

    const res = await request(t.app)
      .post(`/api/items/${item.id}/photos`)
      .set(auth(owner.accessToken))
      .attach("photos", await jpegWithExif(), { filename: "tent.jpg", contentType: "image/jpeg" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.photos).toHaveLength(1);

    const photo = await t.prisma.itemPhoto.findFirstOrThrow({ where: { itemId: item.id } });
    expect(photo.storageKey).toMatch(new RegExp(`^items/${item.id}/[0-9a-f-]+\\.webp$`));
    const file = path.join(t.storage.root, photo.storageKey);
    const meta = await sharp(file).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.width).toBe(1600);
    expect(meta.exif).toBeUndefined();

    // Served by the dev-only /files route
    const url = new URL(res.body.photos[0].url);
    const served = await request(t.app).get(url.pathname);
    expect(served.status).toBe(200);
    expect(served.headers["content-type"]).toBe("image/webp");
  });

  it("rejects files that are not really images, whatever their declared type", async () => {
    const owner = await registerUser(t, "owner@college.edu");
    const item = await createItem(t, owner.accessToken, catalog);

    const fake = await request(t.app)
      .post(`/api/items/${item.id}/photos`)
      .set(auth(owner.accessToken))
      .attach("photos", Buffer.from("MZ this is not an image"), { filename: "x.jpg", contentType: "image/jpeg" });
    expect(fake.status).toBe(400);
    expect(fake.body.error.code).toBe("INVALID_IMAGE");

    const svg = await request(t.app)
      .post(`/api/items/${item.id}/photos`)
      .set(auth(owner.accessToken))
      .attach("photos", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"), {
        filename: "x.svg",
        contentType: "image/svg+xml",
      });
    expect(svg.status).toBe(400);
    expect(svg.body.error.code).toBe("UNSUPPORTED_FILE_TYPE");
  });

  it("enforces the size limit and the photo count limit", async () => {
    const owner = await registerUser(t, "owner@college.edu");
    const item = await createItem(t, owner.accessToken, catalog);

    const big = Buffer.alloc(1.5 * 1024 * 1024, 1);
    const tooBig = await request(t.app)
      .post(`/api/items/${item.id}/photos`)
      .set(auth(owner.accessToken))
      .attach("photos", big, { filename: "big.jpg", contentType: "image/jpeg" });
    expect(tooBig.status).toBe(413);
    expect(tooBig.body.error.code).toBe("FILE_TOO_LARGE");

    const small = await jpegWithExif(200, 200);
    let req = request(t.app).post(`/api/items/${item.id}/photos`).set(auth(owner.accessToken));
    for (let i = 0; i < 2; i++) req = req.attach("photos", small, { filename: `${i}.jpg`, contentType: "image/jpeg" });
    await req.expect(201);

    let over = request(t.app).post(`/api/items/${item.id}/photos`).set(auth(owner.accessToken));
    for (let i = 0; i < 2; i++) over = over.attach("photos", small, { filename: `${i}.jpg`, contentType: "image/jpeg" });
    const res = await over;
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("TOO_MANY_PHOTOS");
    expect(await t.prisma.itemPhoto.count({ where: { itemId: item.id } })).toBe(2);
  });

  it("reorders and deletes photos (owner only); deleting removes the file", async () => {
    const owner = await registerUser(t, "owner@college.edu");
    const other = await registerUser(t, "other@college.edu");
    const item = await createItem(t, owner.accessToken, catalog);
    const small = await jpegWithExif(200, 200);
    const up = await request(t.app)
      .post(`/api/items/${item.id}/photos`)
      .set(auth(owner.accessToken))
      .attach("photos", small, { filename: "a.jpg", contentType: "image/jpeg" })
      .attach("photos", small, { filename: "b.jpg", contentType: "image/jpeg" })
      .expect(201);
    const [a, b] = up.body.photos as { id: string }[];

    const reordered = await request(t.app)
      .put(`/api/items/${item.id}/photos/order`)
      .set(auth(owner.accessToken))
      .send({ photoIds: [b!.id, a!.id] })
      .expect(200);
    expect(reordered.body.photos.map((p: { id: string }) => p.id)).toEqual([b!.id, a!.id]);

    await request(t.app).delete(`/api/items/${item.id}/photos/${a!.id}`).set(auth(other.accessToken)).expect(403);

    const row = await t.prisma.itemPhoto.findUniqueOrThrow({ where: { id: a!.id } });
    await request(t.app).delete(`/api/items/${item.id}/photos/${a!.id}`).set(auth(owner.accessToken)).expect(204);
    expect(existsSync(path.join(t.storage.root, row.storageKey))).toBe(false);
  });
});

describe("catalog", () => {
  it("lists only active categories and pickup locations", async () => {
    const u = await registerUser(t, "u@college.edu");
    const cats = await request(t.app).get("/api/categories").set(auth(u.accessToken));
    expect(cats.body.categories.map((c: { slug: string }) => c.slug)).toEqual(["camping", "electronics"]);
    const locs = await request(t.app).get("/api/pickup-locations").set(auth(u.accessToken));
    expect(locs.body.pickupLocations).toHaveLength(2);
  });
});
