import path from "node:path";
import express, { type Express } from "express";

/**
 * Serves the built React app (apps/web/dist) from the API process, so the
 * whole product is one origin behind CloudFront: no CORS, and SameSite=Strict
 * cookies just work.
 *
 *  - /assets/* have content hashes in their names -> cached for a year
 *    (CloudFront caches them too).
 *  - Any other GET that isn't /api or /health returns index.html so the
 *    client-side router can handle deep links like /items/123.
 */
export function serveWebApp(app: Express, distDir: string): void {
  const root = path.resolve(distDir);
  app.use("/assets", express.static(path.join(root, "assets"), { immutable: true, maxAge: "365d", fallthrough: false }));
  app.use(express.static(root, { index: false, maxAge: "1h" }));
  app.get(/^\/(?!api\/|api$|health).*/, (_req, res) => {
    res.set("Cache-Control", "no-cache");
    res.sendFile(path.join(root, "index.html"));
  });
}
