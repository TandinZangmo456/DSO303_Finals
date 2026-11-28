import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Verifies a one-time link code created by the API
 * (apps/api/src/modules/users/telegram-link.ts, which documents the layout).
 * Returns the BorrowBox user id, or null if the code is invalid or expired.
 */
export function verifyLinkCode(secret: string, code: string, now = Date.now()): { userId: string; expiresAt: Date } | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(code)) return null;
  const raw = Buffer.from(code, "base64url");
  if (raw.length !== 32) return null;
  const body = raw.subarray(0, 20);
  const mac = raw.subarray(20);
  const expected = createHmac("sha256", secret).update(body).digest().subarray(0, 12);
  if (!timingSafeEqual(mac, expected)) return null;
  const expiresAt = new Date(body.readUInt32BE(16) * 1000);
  if (expiresAt.getTime() < now) return null;
  const hex = body.subarray(0, 16).toString("hex");
  const userId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return { userId, expiresAt };
}

export const hashCode = (code: string) => createHash("sha256").update(code).digest("hex");
