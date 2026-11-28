import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { PostgresOutboxConsumer } from "../src/bus/postgres-outbox-consumer.js";
import { BUS_TEST_DB } from "./env.js";
import { loanEvent, logger } from "./helpers.js";

const db = new pg.Pool({ connectionString: BUS_TEST_DB });
const dead: { id: string; error: string; attempts: number }[] = [];
const makeConsumer = () =>
  new PostgresOutboxConsumer(BUS_TEST_DB, { batchSize: 10, maxAttempts: 3, retryBaseSeconds: 1 }, async (e, error, attempts) => {
    dead.push({ id: e.id, error, attempts });
  }, logger);
const consumer = makeConsumer();

async function insertEvent() {
  const e = loanEvent("LoanApproved", { note: null });
  await db.query(
    `INSERT INTO outbox_events (id, type, aggregate_type, aggregate_id, payload, correlation_id) VALUES ($1,$2,'loan',$3,$4,$5)`,
    [e.id, e.type, e.aggregateId, JSON.stringify(e), e.correlationId],
  );
  return e;
}
const status = async (id: string) => (await db.query("SELECT status, attempts, available_at FROM outbox_events WHERE id=$1", [id])).rows[0];

beforeEach(async () => {
  await db.query("TRUNCATE outbox_events");
  dead.length = 0;
});
afterAll(async () => {
  await consumer.close();
  await db.end();
});

describe("Postgres outbox consumer (local event bus)", () => {
  it("delivers pending events to the handler and marks them processed", async () => {
    const e = await insertEvent();
    const seen: string[] = [];
    expect(await consumer.poll(async (ev) => void seen.push(ev.id))).toBe(1);
    expect(seen).toEqual([e.id]);
    expect((await status(e.id)).status).toBe("PROCESSED");
    expect(await consumer.poll(async () => undefined)).toBe(0);
  });

  it("retries a failing handler later, then dead-letters after max attempts", async () => {
    const e = await insertEvent();
    const fail = async () => {
      throw new Error("notify DB down");
    };
    await consumer.poll(fail);
    const s1 = await status(e.id);
    expect(s1).toMatchObject({ status: "PENDING", attempts: 1 });
    expect(new Date(s1.available_at).getTime()).toBeGreaterThan(Date.now());
    expect(await consumer.poll(fail)).toBe(0); // backoff: not available yet

    for (let i = 0; i < 2; i++) {
      await db.query("UPDATE outbox_events SET available_at = now() - interval '1 second'");
      await consumer.poll(fail);
    }
    expect((await status(e.id)).status).toBe("DEAD");
    expect(dead).toEqual([{ id: e.id, error: "notify DB down", attempts: 3 }]);
  });

  it("multiple consumers split the work without processing any event twice", async () => {
    const ids = await Promise.all(Array.from({ length: 30 }, insertEvent)).then((es) => es.map((e) => e.id));
    const others = [makeConsumer(), makeConsumer()];
    const seen: string[] = [];
    const handle = async (ev: { id: string }) => {
      await new Promise((r) => setTimeout(r, 5));
      seen.push(ev.id);
    };
    const drain = async (c: PostgresOutboxConsumer) => {
      while ((await c.poll(handle)) > 0);
    };
    await Promise.all([drain(consumer), ...others.map(drain)]);
    await Promise.all(others.map((c) => c.close()));
    expect(seen.sort()).toEqual(ids.sort());
  });

  it("reclaims events abandoned by a crashed worker", async () => {
    const e = await insertEvent();
    await db.query(`UPDATE outbox_events SET status='PROCESSING', locked_at = now() - interval '10 minutes', locked_by='dead-worker' WHERE id=$1`, [e.id]);
    const seen: string[] = [];
    await consumer.poll(async (ev) => void seen.push(ev.id));
    expect(seen).toEqual([e.id]);
  });

});
