import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * One-time Telegram link codes.
 *
 * The API never talks to Telegram, and the notifier owns the Telegram links,
 * so the API can't store a code for the notifier to look up. Instead the code
 * is SIGNED: both services share TELEGRAM_LINK_SECRET, and the notifier
 * verifies the signature when the user sends "/start <code>" to the bot.
 *
 * Layout (32 bytes, base64url = 43 chars; Telegram allows up to 64 in a
 * deep link): userId (16 bytes) | expiry, unix seconds (4) | HMAC-SHA256 (first 12).
 * The notifier records used codes, so each code works only once.
 *
 * NOTE: apps/notifier/src/telegram/link-code.ts contains the matching verifier.
 */
export function createLinkCode(secret: string, userId: string, ttlSeconds: number, now = Date.now()): { code: string; expiresAt: Date } {
  const id = Buffer.from(userId.replace(/-/g, ""), "hex");
  if (id.length !== 16) throw new Error("userId must be a UUID");
  const exp = Math.floor(now / 1000) + ttlSeconds;
  const expBuf = Buffer.alloc(4);
  expBuf.writeUInt32BE(exp);
  const body = Buffer.concat([id, expBuf]);
  const mac = createHmac("sha256", secret).update(body).digest().subarray(0, 12);
  return { code: Buffer.concat([body, mac]).toString("base64url"), expiresAt: new Date(exp * 1000) };
}

/** Mirror of the notifier's verifier; used by tests. */
export function verifyLinkCode(secret: string, code: string, now = Date.now()): string | null {
  const raw = Buffer.from(code, "base64url");
  if (raw.length !== 32) return null;
  const body = raw.subarray(0, 20);
  const mac = raw.subarray(20);
  const expected = createHmac("sha256", secret).update(body).digest().subarray(0, 12);
  if (!timingSafeEqual(mac, expected)) return null;
  if (body.readUInt32BE(16) * 1000 < now) return null;
  const hex = body.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
