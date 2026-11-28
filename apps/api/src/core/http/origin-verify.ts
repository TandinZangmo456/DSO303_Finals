import { timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";

/**
 * CloudFront adds `X-Origin-Verify: <secret>` to every request it forwards.
 * The ALB security group already only accepts CloudFront's IP ranges, but
 * those ranges are shared by ALL CloudFront customers, so someone could point
 * their own distribution at our ALB. This header proves the request came
 * through OUR distribution (where HTTPS, caching and headers are enforced).
 */
export function originVerify(secret: string): RequestHandler {
  const expected = Buffer.from(secret);
  return (req, res, next) => {
    const given = Buffer.from(req.get("x-origin-verify") ?? "");
    if (given.length === expected.length && timingSafeEqual(given, expected)) return next();
    res.status(403).json({ error: { code: "FORBIDDEN", message: "Direct origin access is not allowed" } });
  };
}
