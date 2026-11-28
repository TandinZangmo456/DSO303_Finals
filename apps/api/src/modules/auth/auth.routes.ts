import { Router, type CookieOptions, type Request, type RequestHandler, type Response } from "express";
import { forbidden } from "../../core/errors.js";
import { parse } from "../../core/validation.js";
import { requireAuth } from "./auth.middleware.js";
import type { AuthService, ClientMeta, Session } from "./auth.service.js";
import {
  changePasswordSchema,
  emailOnlySchema,
  loginSchema,
  resetPasswordSchema,
  signupSchema,
  tokenSchema,
} from "./auth.schemas.js";

export const REFRESH_COOKIE = "bb_refresh";

export interface CookieConfig {
  secure: boolean;
  sameSite: "strict" | "lax" | "none";
  domain?: string;
  allowedOrigins: string[];
}

export function authRoutes(
  auth: AuthService,
  authenticate: RequestHandler,
  cookie: CookieConfig,
  limiter: RequestHandler,
): Router {
  const router = Router();

  // httpOnly: JavaScript (including injected XSS) cannot read it.
  // path: the browser only sends it to /api/auth/*, not on every API call.
  const baseCookie: CookieOptions = {
    httpOnly: true,
    secure: cookie.secure,
    sameSite: cookie.sameSite,
    domain: cookie.domain,
    path: "/api/auth",
  };

  const setSession = (res: Response, session: Session) => {
    res.cookie(REFRESH_COOKIE, session.refreshToken, { ...baseCookie, expires: session.refreshTokenExpiresAt });
    res.json({
      accessToken: session.accessToken,
      expiresIn: session.accessTokenExpiresIn,
      user: session.user,
    });
  };

  const meta = (req: Request): ClientMeta => ({ userAgent: req.header("user-agent"), ipAddress: req.ip });

  // Endpoints authenticated by the cookie alone get an extra CSRF guard on top
  // of SameSite: if the browser says the request came from another site, refuse.
  const sameOriginOnly: RequestHandler = (req, _res, next) => {
    const origin = req.header("origin");
    if (origin && !cookie.allowedOrigins.includes(origin)) throw forbidden("Cross-site request refused", "BAD_ORIGIN");
    next();
  };

  // Brute-forceable / email-sending endpoints are rate limited.
  router.post("/signup", limiter, async (req, res) => {
    const input = parse(signupSchema, req.body);
    const user = await auth.signup(input);
    res.status(201).json({ user, message: "Account created. Check your email to verify your address." });
  });

  router.post("/verify-email", limiter, async (req, res) => {
    const { token } = parse(tokenSchema, req.body);
    await auth.verifyEmail(token);
    res.json({ message: "Email verified. You can now log in." });
  });

  router.post("/resend-verification", limiter, async (req, res) => {
    const { email } = parse(emailOnlySchema, req.body);
    await auth.resendVerification(email);
    res.status(202).json({ message: "If that account exists and is unverified, a new email is on its way." });
  });

  router.post("/login", limiter, async (req, res) => {
    const { email, password } = parse(loginSchema, req.body);
    setSession(res, await auth.login(email, password, meta(req)));
  });

  router.post("/refresh", sameOriginOnly, async (req, res) => {
    try {
      setSession(res, await auth.refresh(req.cookies?.[REFRESH_COOKIE], meta(req)));
    } catch (err) {
      res.clearCookie(REFRESH_COOKIE, baseCookie);
      throw err;
    }
  });

  router.post("/logout", sameOriginOnly, async (req, res) => {
    await auth.logout(req.cookies?.[REFRESH_COOKIE]);
    res.clearCookie(REFRESH_COOKIE, baseCookie);
    res.status(204).end();
  });

  router.post("/forgot-password", limiter, async (req, res) => {
    const { email } = parse(emailOnlySchema, req.body);
    await auth.forgotPassword(email);
    res.status(202).json({ message: "If that account exists, a reset link is on its way." });
  });

  router.post("/reset-password", limiter, async (req, res) => {
    const { token, password } = parse(resetPasswordSchema, req.body);
    await auth.resetPassword(token, password);
    res.clearCookie(REFRESH_COOKIE, baseCookie);
    res.json({ message: "Password updated. Please log in with your new password." });
  });

  router.post("/change-password", limiter, authenticate, async (req, res) => {
    const { userId } = requireAuth(req);
    const { currentPassword, newPassword } = parse(changePasswordSchema, req.body);
    setSession(res, await auth.changePassword(userId, currentPassword, newPassword, meta(req)));
  });

  return router;
}
