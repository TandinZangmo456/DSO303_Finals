import { rateLimit, type Store, type Options, type ClientRateLimitInfo } from "express-rate-limit";
import type { PrismaClient } from "../db.js";

/**
 * express-rate-limit store backed by PostgreSQL.
 *
 * The default in-memory store would give each API instance its own counters,
 * so with 3 instances a client would get 3x the limit, and a restart resets
 * everything. Keeping counters in the shared database keeps the API stateless.
 *
 * One atomic upsert per request: start a new window if the old one expired,
 * otherwise increment. The SQL is a parameterised tagged template, never a
 * concatenated string.
 */
export class PostgresRateLimitStore implements Store {
  private windowMs = 60_000;
  readonly localKeys = false;

  constructor(
    private readonly prisma: PrismaClient,
    readonly prefix: string,
  ) {}

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  private key(k: string) {
    return `${this.prefix}:${k}`.slice(0, 200);
  }

  async increment(k: string): Promise<ClientRateLimitInfo> {
    const key = this.key(k);
    const windowMs = this.windowMs;
    const rows = await this.prisma.$queryRaw<{ hits: number; reset_at: Date }[]>`
      INSERT INTO rate_limit_buckets (key, hits, reset_at)
      VALUES (${key}, 1, now() + ${windowMs} * interval '1 millisecond')
      ON CONFLICT (key) DO UPDATE SET
        hits = CASE WHEN rate_limit_buckets.reset_at <= now() THEN 1 ELSE rate_limit_buckets.hits + 1 END,
        reset_at = CASE WHEN rate_limit_buckets.reset_at <= now()
                        THEN now() + ${windowMs} * interval '1 millisecond'
                        ELSE rate_limit_buckets.reset_at END
      RETURNING hits, reset_at`;
    const row = rows[0]!;
    return { totalHits: row.hits, resetTime: row.reset_at };
  }

  async decrement(k: string): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE rate_limit_buckets SET hits = GREATEST(hits - 1, 0) WHERE key = ${this.key(k)}`;
  }

  async resetKey(k: string): Promise<void> {
    await this.prisma.$executeRaw`DELETE FROM rate_limit_buckets WHERE key = ${this.key(k)}`;
  }
}

export function createRateLimiter(opts: {
  prisma: PrismaClient;
  name: string;
  windowMs: number;
  limit: number;
}) {
  return rateLimit({
    windowMs: opts.windowMs,
    limit: opts.limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    store: new PostgresRateLimitStore(opts.prisma, opts.name),
    // If the DB is briefly unavailable, let requests through rather than
    // locking every user out (the request itself will likely fail anyway).
    passOnStoreError: true,
    handler: (_req, res) => {
      res.status(429).json({ error: { code: "RATE_LIMITED", message: "Too many requests, try again later" } });
    },
  });
}
