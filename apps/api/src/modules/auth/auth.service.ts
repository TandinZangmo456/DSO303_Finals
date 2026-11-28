import { randomUUID } from "node:crypto";
import type { Logger } from "pino";
import { randomToken, sha256 } from "../../core/crypto.js";
import type { EmailSender, EmailMessage } from "../../core/email/email-sender.js";
import { AppError, badRequest, forbidden, unauthorized } from "../../core/errors.js";
import type { UserProfile, UsersService } from "../users/users.types.js";
import type { AccessTokens } from "./access-tokens.js";
import type { AuthRepository } from "./auth.repository.js";
import { passwordResetEmail, verificationEmail } from "./auth.emails.js";
import { burnPasswordCheck, hashPassword, verifyPassword } from "./password.js";

const VERIFY_TTL_HOURS = 24;
const RESET_TTL_MINUTES = 60;

export interface AuthConfig {
  allowedEmailDomains: string[];
  webAppUrl: string;
  refreshTokenTtlDays: number;
}

export interface ClientMeta {
  userAgent?: string;
  ipAddress?: string;
}

/** Returned after login/refresh. The route puts refreshToken into the cookie. */
export interface Session {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
  user: UserProfile;
}

export class AuthService {
  constructor(
    private readonly repo: AuthRepository,
    private readonly users: UsersService,
    private readonly accessTokens: AccessTokens,
    private readonly email: EmailSender,
    private readonly config: AuthConfig,
    private readonly logger: Logger,
  ) {}

  // ───────────── sign-up + email verification ─────────────

  isAllowedEmail(email: string): boolean {
    const domain = email.split("@").pop()?.toLowerCase() ?? "";
    return this.config.allowedEmailDomains.includes(domain);
  }

  async signup(input: { email: string; password: string; fullName: string }): Promise<UserProfile> {
    if (!this.isAllowedEmail(input.email)) {
      throw new AppError(
        400,
        "EMAIL_DOMAIN_NOT_ALLOWED",
        `Only ${this.config.allowedEmailDomains.map((d) => "@" + d).join(", ")} email addresses can sign up`,
      );
    }
    const passwordHash = await hashPassword(input.password);
    const user = await this.users.createStudent({ email: input.email, fullName: input.fullName, passwordHash });
    await this.sendVerification(user.id, user.email, user.fullName);
    return user;
  }

  async verifyEmail(token: string): Promise<void> {
    const userId = await this.repo.consumeEmailToken(sha256(token), "EMAIL_VERIFICATION");
    if (!userId) throw badRequest("This verification link is invalid or has expired");
    await this.users.markEmailVerified(userId);
  }

  /** Always succeeds from the caller's view, so it can't be used to discover accounts. */
  async resendVerification(email: string): Promise<void> {
    const user = await this.users.findCredentialsByEmail(email);
    if (!user || user.emailVerified || user.status !== "ACTIVE") return;
    await this.sendVerification(user.id, user.email, user.fullName);
  }

  private async sendVerification(userId: string, email: string, name: string) {
    const token = randomToken();
    await this.repo.replaceEmailToken({
      userId,
      type: "EMAIL_VERIFICATION",
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + VERIFY_TTL_HOURS * 3600_000),
    });
    const link = `${this.config.webAppUrl}/verify-email?token=${encodeURIComponent(token)}`;
    await this.safeSend(verificationEmail(email, name, link, VERIFY_TTL_HOURS));
  }

  // ───────────── login / refresh / logout ─────────────

  async login(email: string, password: string, meta: ClientMeta): Promise<Session> {
    const user = await this.users.findCredentialsByEmail(email);
    if (!user) {
      await burnPasswordCheck(password);
      throw unauthorized("Incorrect email or password", "INVALID_CREDENTIALS");
    }
    if (!(await verifyPassword(user.passwordHash, password))) {
      throw unauthorized("Incorrect email or password", "INVALID_CREDENTIALS");
    }
    // Checked only after the password, so these states aren't revealed to strangers.
    if (user.status === "SUSPENDED") throw forbidden("Your account is suspended", "ACCOUNT_SUSPENDED");
    if (!user.emailVerified) throw forbidden("Please verify your email before logging in", "EMAIL_NOT_VERIFIED");

    return this.issueSession(user.id, randomUUID(), meta);
  }

  /**
   * Refresh-token rotation with reuse detection:
   * - every refresh revokes the presented token and issues a new one (same family)
   * - presenting an already-revoked token means a copy was stolen and used,
   *   so the whole family (attacker's and victim's sessions) is revoked.
   */
  async refresh(rawToken: string | undefined, meta: ClientMeta): Promise<Session> {
    if (!rawToken) throw unauthorized("No session", "NO_SESSION");
    const token = await this.repo.findRefreshToken(sha256(rawToken));
    if (!token) throw unauthorized("Session not found", "INVALID_SESSION");

    if (token.revokedAt) {
      // Tolerate a tiny race (two tabs refreshing at the same moment) without
      // nuking the family; anything older is treated as theft.
      if (Date.now() - token.revokedAt.getTime() > 10_000) {
        await this.repo.revokeFamily(token.familyId);
        this.logger.warn({ familyId: token.familyId, userId: token.userId }, "Refresh token reuse detected");
        throw unauthorized("Session was revoked, please log in again", "REFRESH_TOKEN_REUSED");
      }
      throw unauthorized("Session already refreshed", "INVALID_SESSION");
    }
    if (token.expiresAt <= new Date()) throw unauthorized("Session expired", "SESSION_EXPIRED");

    const user = await this.users.getAuthUser(token.userId);
    if (!user || user.status === "SUSPENDED") {
      await this.repo.revokeFamily(token.familyId);
      throw forbidden("Your account is suspended", "ACCOUNT_SUSPENDED");
    }

    if (!(await this.repo.revokeIfActive(token.id))) {
      throw unauthorized("Session already refreshed", "INVALID_SESSION");
    }
    return this.issueSession(token.userId, token.familyId, meta);
  }

  async logout(rawToken: string | undefined): Promise<void> {
    if (!rawToken) return;
    const token = await this.repo.findRefreshToken(sha256(rawToken));
    if (token) await this.repo.revokeFamily(token.familyId);
  }

  /** Used when an admin suspends a user: every device is logged out. */
  async revokeAllSessions(userId: string): Promise<void> {
    await this.repo.revokeAllForUser(userId);
  }

  private async issueSession(userId: string, familyId: string, meta: ClientMeta): Promise<Session> {
    const user = await this.users.getProfile(userId);
    if (!user) throw unauthorized();
    const refreshToken = randomToken();
    const refreshTokenExpiresAt = new Date(Date.now() + this.config.refreshTokenTtlDays * 86_400_000);
    await this.repo.createRefreshToken({
      userId,
      familyId,
      tokenHash: sha256(refreshToken),
      expiresAt: refreshTokenExpiresAt,
      userAgent: meta.userAgent?.slice(0, 255),
      ipAddress: meta.ipAddress?.slice(0, 45),
    });
    const accessToken = await this.accessTokens.sign({ sub: user.id, role: user.role });
    return {
      accessToken,
      accessTokenExpiresIn: this.accessTokens.expiresInSeconds,
      refreshToken,
      refreshTokenExpiresAt,
      user,
    };
  }

  // ───────────── password reset / change ─────────────

  /** Always succeeds from the caller's view (no account enumeration). */
  async forgotPassword(email: string): Promise<void> {
    const user = await this.users.findCredentialsByEmail(email);
    if (!user || user.status !== "ACTIVE") return;
    const token = randomToken();
    await this.repo.replaceEmailToken({
      userId: user.id,
      type: "PASSWORD_RESET",
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + RESET_TTL_MINUTES * 60_000),
    });
    const link = `${this.config.webAppUrl}/reset-password?token=${encodeURIComponent(token)}`;
    await this.safeSend(passwordResetEmail(user.email, user.fullName, link, RESET_TTL_MINUTES));
  }

  async resetPassword(token: string, newPassword: string): Promise<void> {
    const userId = await this.repo.consumeEmailToken(sha256(token), "PASSWORD_RESET");
    if (!userId) throw badRequest("This reset link is invalid or has expired");
    await this.users.setPasswordHash(userId, await hashPassword(newPassword));
    // Receiving the email proves they own the inbox.
    await this.users.markEmailVerified(userId);
    // Log out every device: the old password may have been compromised.
    await this.repo.revokeAllForUser(userId);
  }

  async changePassword(userId: string, current: string, next: string, meta: ClientMeta): Promise<Session> {
    const user = await this.users.findCredentialsById(userId);
    if (!user) throw unauthorized();
    if (!(await verifyPassword(user.passwordHash, current))) {
      throw new AppError(400, "INVALID_CURRENT_PASSWORD", "Current password is incorrect");
    }
    await this.users.setPasswordHash(userId, await hashPassword(next));
    await this.repo.revokeAllForUser(userId);
    return this.issueSession(userId, randomUUID(), meta);
  }

  /**
   * An SMTP outage must not turn sign-up into a 500 after the account was
   * already created; the user can request the email again.
   */
  private async safeSend(message: EmailMessage): Promise<void> {
    try {
      await this.email.send(message);
    } catch (err) {
      this.logger.error({ err, subject: message.subject }, "Failed to send email");
    }
  }
}
