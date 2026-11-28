import { Router } from "express";
import type { S3Storage } from "../storage/s3-storage.js";

/**
 * GET /api/photos/items/<itemId>/<uuid>.webp?exp=..&sig=..
 *
 * Verifies the HMAC-signed link from an API response, then redirects the
 * browser to a short-lived S3 presigned URL. The bucket is never public.
 */
export function photosRoute(storage: S3Storage): Router {
  const router = Router();
  router.get(/^\/(.+)$/, async (req, res, next) => {
    try {
      const key = (req.params as Record<string, string>)[0]!;
      const { exp, sig } = req.query as { exp?: string; sig?: string };
      if (!storage.verifyLink(key, exp, sig)) {
        res.status(403).json({ error: { code: "FORBIDDEN", message: "Invalid or expired photo link" } });
        return;
      }
      const url = await storage.presignedGetUrl(key);
      // Let the browser reuse the redirect briefly, but never beyond the presign lifetime.
      res.set("Cache-Control", "private, max-age=240");
      res.redirect(302, url);
    } catch (err) {
      next(err);
    }
  });
  return router;
}
