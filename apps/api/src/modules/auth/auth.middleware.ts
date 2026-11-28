import type { Request, RequestHandler } from "express";
import { forbidden, unauthorized } from "../../core/errors.js";
import { setContextUser } from "../../core/request-context.js";
import type { Role, UsersService } from "../users/users.types.js";
import type { AccessTokens } from "./access-tokens.js";

export interface AuthContext {
  userId: string;
  role: Role;
}

/**
 * Verifies the Bearer access token, then loads the user's CURRENT role and
 * status from the database. That one indexed lookup is what makes "suspended
 * users are blocked everywhere" take effect immediately, instead of after the
 * access token expires.
 */
export function createAuthenticate(tokens: AccessTokens, users: UsersService): RequestHandler {
  return async (req, _res, next) => {
    const header = req.header("authorization");
    const match = header?.match(/^Bearer (.+)$/i);
    if (!match) throw unauthorized();

    const claims = await tokens.verify(match[1]!);
    if (!claims) throw unauthorized("Invalid or expired token", "INVALID_TOKEN");

    const user = await users.getAuthUser(claims.sub);
    if (!user) throw unauthorized("Invalid or expired token", "INVALID_TOKEN");
    if (user.status === "SUSPENDED") throw forbidden("Your account is suspended", "ACCOUNT_SUSPENDED");

    req.auth = { userId: user.id, role: user.role };
    setContextUser(user.id);
    next();
  };
}

/** Role-based access control. Use after authenticate. */
export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) throw unauthorized();
    if (!roles.includes(req.auth.role)) throw forbidden();
    next();
  };
}

/** Typed accessor for handlers behind authenticate. */
export function requireAuth(req: Request): AuthContext {
  if (!req.auth) throw unauthorized();
  return req.auth;
}
