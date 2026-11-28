import type { PrismaClient } from "../../core/db.js";

// Data access for refresh_tokens and auth_tokens. Only the auth module uses it.

export type EmailTokenType = "EMAIL_VERIFICATION" | "PASSWORD_RESET";

export class AuthRepository {
  constructor(private readonly prisma: PrismaClient) {}

  // ── refresh tokens ──

  createRefreshToken(data: {
    userId: string;
    familyId: string;
    tokenHash: string;
    expiresAt: Date;
    userAgent?: string;
    ipAddress?: string;
  }) {
    return this.prisma.refreshToken.create({ data });
  }

  findRefreshToken(tokenHash: string) {
    return this.prisma.refreshToken.findUnique({ where: { tokenHash } });
  }

  /** Revoke one token only if still active. Returns false if someone else revoked it first. */
  async revokeIfActive(id: string): Promise<boolean> {
    const { count } = await this.prisma.refreshToken.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return count === 1;
  }

  async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async revokeAllForUser(userId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  // ── single-use email tokens ──

  /** Issuing a new token invalidates any older unused token of the same type. */
  async replaceEmailToken(data: { userId: string; type: EmailTokenType; tokenHash: string; expiresAt: Date }) {
    await this.prisma.$transaction([
      this.prisma.authToken.deleteMany({ where: { userId: data.userId, type: data.type, usedAt: null } }),
      this.prisma.authToken.create({ data }),
    ]);
  }

  /**
   * Atomically marks a valid token as used and returns its owner. A second
   * attempt with the same token (double click, replay) finds nothing.
   */
  async consumeEmailToken(tokenHash: string, type: EmailTokenType): Promise<string | null> {
    const token = await this.prisma.authToken.findUnique({ where: { tokenHash } });
    if (!token || token.type !== type || token.usedAt || token.expiresAt <= new Date()) return null;
    const { count } = await this.prisma.authToken.updateMany({
      where: { id: token.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    return count === 1 ? token.userId : null;
  }
}
