import { createHash, randomBytes } from "node:crypto";

/** URL-safe random token with 256 bits of entropy (refresh tokens, email links). */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/**
 * Tokens are stored only as SHA-256 hashes, so a database leak does not leak
 * usable tokens. A fast hash is fine here because the tokens are long and
 * random (unlike passwords, which use argon2).
 */
export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
