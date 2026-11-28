import { SignJWT, jwtVerify } from "jose";
import type { Role } from "../users/users.types.js";

// Short-lived JWT access tokens (default 15 min), sent by the SPA in the
// Authorization header and kept only in memory there. Being stateless means
// any API instance can verify them without a DB lookup for the token itself.
// The long-lived credential is the refresh token in an httpOnly cookie.

export interface AccessTokenClaims {
  sub: string;
  role: Role;
}

const ISSUER = "borrowbox-api";
const AUDIENCE = "borrowbox-web";

export class AccessTokens {
  private readonly key: Uint8Array;

  constructor(
    secret: string,
    private readonly ttlSeconds: number,
  ) {
    this.key = new TextEncoder().encode(secret);
  }

  async sign(claims: AccessTokenClaims): Promise<string> {
    return new SignJWT({ role: claims.role })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(claims.sub)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${this.ttlSeconds}s`)
      .sign(this.key);
  }

  /** Returns null for any invalid, expired or tampered token. */
  async verify(token: string): Promise<AccessTokenClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        issuer: ISSUER,
        audience: AUDIENCE,
        algorithms: ["HS256"],
      });
      if (typeof payload.sub !== "string") return null;
      const role = payload.role === "ADMIN" ? "ADMIN" : "STUDENT";
      return { sub: payload.sub, role };
    } catch {
      return null;
    }
  }

  get expiresInSeconds(): number {
    return this.ttlSeconds;
  }
}
