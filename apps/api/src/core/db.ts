import { Prisma, PrismaClient } from "../../generated/prisma/index.js";

export function createPrisma(databaseUrl: string): PrismaClient {
  return new PrismaClient({ datasourceUrl: databaseUrl });
}

/** Postgres SQLSTATE codes we translate into domain errors. */
export const PG = {
  UNIQUE_VIOLATION: "23505",
  EXCLUSION_VIOLATION: "23P01",
  CHECK_VIOLATION: "23514",
} as const;

export function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

export { Prisma, PrismaClient };
export type DbClient = PrismaClient | Prisma.TransactionClient;

export type { Loan, Dispute } from "../../generated/prisma/index.js";

/** True when PostgreSQL rejected a write because of the loan overlap EXCLUDE constraint. */
export function isExclusionViolation(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const meta = (err as { meta?: Record<string, unknown> }).meta;
  const text = `${err.message} ${JSON.stringify(meta ?? {})}`;
  return text.includes(PG.EXCLUSION_VIOLATION) || text.includes("loans_no_overlapping_bookings");
}
