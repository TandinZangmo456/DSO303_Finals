import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createPrisma } from "../src/core/db.js";
import { makeTestApp } from "./helpers.js";

const t = makeTestApp();
afterAll(() => t.prisma.$disconnect());

describe("health and cross-cutting HTTP behaviour", () => {
  it("live and ready are OK when the DB is up", async () => {
    await request(t.app).get("/health/live").expect(200, { status: "ok" });
    const ready = await request(t.app).get("/health/ready");
    expect(ready.status).toBe(200);
    expect(ready.body.checks.database).toBe("ok");
  });

  it("ready returns 503 when the DB is unreachable", async () => {
    const broken = makeTestApp({}, createPrisma("postgresql://nobody:x@127.0.0.1:1/none"));
    const res = await request(broken.app).get("/health/ready");
    expect(res.status).toBe(503);
    await request(broken.app).get("/health/live").expect(200);
  });

  it("generates a correlation id, or echoes a valid incoming one", async () => {
    const generated = await request(t.app).get("/health/live");
    expect(generated.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    const echoed = await request(t.app).get("/health/live").set("X-Request-Id", "client-abc-12345");
    expect(echoed.headers["x-request-id"]).toBe("client-abc-12345");
  });

  it("sets secure headers and restricts CORS to the web origin", async () => {
    const res = await request(t.app).get("/health/live").set("Origin", "http://localhost:5173");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
    const evil = await request(t.app).get("/health/live").set("Origin", "https://evil.example");
    expect(evil.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("returns JSON errors for unknown routes and malformed bodies", async () => {
    const missing = await request(t.app).get("/api/nope");
    expect(missing.status).toBe(404);
    const bad = await request(t.app)
      .post("/api/auth/login")
      .set("Content-Type", "application/json")
      .send("{not json");
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("INVALID_JSON");
  });
});
