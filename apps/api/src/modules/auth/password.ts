import argon2 from "argon2";

// argon2id: the current OWASP-recommended password hash. It is deliberately
// slow and memory-hard, so stolen hashes are expensive to brute-force.
// Parameters are embedded in the hash string, so they can be raised later
// without breaking existing hashes.
const OPTIONS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, OPTIONS);
}

export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

// Used when the email does not exist, so "unknown email" and "wrong password"
// take the same time and can't be told apart by timing.
let dummyHash: Promise<string> | undefined;
export async function burnPasswordCheck(plain: string): Promise<void> {
  dummyHash ??= hashPassword("timing-equaliser-not-a-real-password");
  await verifyPassword(await dummyHash, plain);
}
