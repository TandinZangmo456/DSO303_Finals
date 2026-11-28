import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { makeTestApp, registerUser, resetDb } from "./helpers.js";

const t = makeTestApp();

beforeEach(async () => {
  await resetDb(t.prisma);
  t.email.clear();
});
afterAll(() => t.prisma.$disconnect());

describe("profiles", () => {
  it("lets a user edit their own profile", async () => {
    const u = await registerUser(t, "a@college.edu", "Old Name");
    const res = await request(t.app)
      .patch("/api/users/me")
      .set("Authorization", `Bearer ${u.accessToken}`)
      .send({ fullName: "New Name", bio: "Engineering, 2nd year", phone: "+975 17 123 456" });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ fullName: "New Name", bio: "Engineering, 2nd year" });

    // Empty string clears a field
    const cleared = await request(t.app)
      .patch("/api/users/me")
      .set("Authorization", `Bearer ${u.accessToken}`)
      .send({ bio: "" });
    expect(cleared.body.user.bio).toBeNull();
  });

  it("ignores attempts to change protected fields", async () => {
    const u = await registerUser(t, "a@college.edu");
    const res = await request(t.app)
      .patch("/api/users/me")
      .set("Authorization", `Bearer ${u.accessToken}`)
      .send({ fullName: "Sneaky", role: "ADMIN", status: "ACTIVE", email: "x@college.edu" });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ role: "STUDENT", email: "a@college.edu" });
  });

  it("validates profile input", async () => {
    const u = await registerUser(t, "a@college.edu");
    const res = await request(t.app)
      .patch("/api/users/me")
      .set("Authorization", `Bearer ${u.accessToken}`)
      .send({ phone: "call me maybe" });
    expect(res.status).toBe(400);
  });

  it("public profiles hide email and phone", async () => {
    const a = await registerUser(t, "a@college.edu", "Alice");
    const b = await registerUser(t, "b@college.edu", "Bob");
    const res = await request(t.app).get(`/api/users/${b.userId}`).set("Authorization", `Bearer ${a.accessToken}`);
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({
      id: b.userId,
      fullName: "Bob",
      bio: null,
      memberSince: expect.any(String),
    });
  });

  it("returns 400 for a malformed id and 404 for an unknown one", async () => {
    const a = await registerUser(t, "a@college.edu");
    await request(t.app).get("/api/users/nope").set("Authorization", `Bearer ${a.accessToken}`).expect(400);
    await request(t.app)
      .get("/api/users/00000000-0000-4000-8000-000000000000")
      .set("Authorization", `Bearer ${a.accessToken}`)
      .expect(404);
  });
});
