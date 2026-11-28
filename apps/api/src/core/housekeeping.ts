import type { PrismaClient } from "./db.js";

/** Deletes expired rows. Shared by the CLI scheduler and the SQS jobs consumer. */
export async function housekeeping(prisma: PrismaClient) {
  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const [buckets, tokens, outbox] = await prisma.$transaction([
    prisma.rateLimitBucket.deleteMany({ where: { resetAt: { lt: now } } }),
    prisma.refreshToken.deleteMany({ where: { expiresAt: { lt: weekAgo } } }),
    // Processed events are kept a week for debugging; DEAD ones are kept until someone looks at them.
    prisma.outboxEvent.deleteMany({ where: { status: "PROCESSED", processedAt: { lt: weekAgo } } }),
  ]);
  return { rateLimitBuckets: buckets.count, refreshTokens: tokens.count, outboxEvents: outbox.count };
}
