import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { buildContainer, type Container, type InfraDeps } from "./container.js";
import { errorHandler, notFoundHandler } from "./core/http/error-handler.js";
import { healthRoutes } from "./core/http/health.routes.js";
import { createRateLimiter } from "./core/http/rate-limit.js";
import { requestContext } from "./core/http/request-context.middleware.js";
import { getCorrelationId } from "./core/request-context.js";
import { LocalDiskStorage, S3Storage } from "./core/storage/index.js";
import { originVerify } from "./core/http/origin-verify.js";
import { photosRoute } from "./core/http/photos.routes.js";
import { serveWebApp } from "./core/http/web-app.js";
import { adminRoutes } from "./modules/admin/admin.routes.js";
import { authRoutes } from "./modules/auth/auth.routes.js";
import { catalogRoutes, itemsRoutes } from "./modules/items/items.routes.js";
import { bookedDatesRoute, loansRoutes } from "./modules/loans/loans.routes.js";
import { reviewsRoutes } from "./modules/reviews/reviews.routes.js";
import { searchRoutes } from "./modules/search/search.routes.js";
import { usersRoutes } from "./modules/users/users.routes.js";

/**
 * Builds the Express app without starting a server, so tests can drive it
 * with Supertest. Holds no per-process state: sessions, rate limits and files
 * all live in external stores, so any number of instances can run.
 */
export function createApp(deps: InfraDeps | Container): Express {
  const c = "loans" in deps ? deps : buildContainer(deps);
  const { env, logger, prisma } = c;

  const app = express();
  app.set("trust proxy", env.TRUST_PROXY);
  app.disable("x-powered-by");

  // Order matters: context first so every later log line has the correlation id.
  app.use(requestContext);
  app.use(
    pinoHttp({
      logger,
      genReqId: () => getCorrelationId() ?? "unknown",
      autoLogging: { ignore: (req) => req.url?.startsWith("/health") ?? false },
      serializers: {
        req: (req) => ({ method: req.method, url: req.url }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
      customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info"),
    }),
  );
  // same-site: lets the web app (e.g. localhost:5173 vs :4000, or app.x vs api.x)
  // load images served by the API, while still blocking other sites.
  // Private S3 photos are loaded from the bucket's own host via presigned URLs.
  const photoOrigin = c.storage instanceof S3Storage && c.storage.isPrivate ? [c.storage.objectOrigin] : [];
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "same-site" },
      contentSecurityPolicy: {
        directives: { "img-src": ["'self'", "data:", "blob:", ...photoOrigin] },
      },
    }),
  );
  app.use(cors({ origin: env.CORS_ORIGINS, credentials: true, exposedHeaders: ["x-request-id"] }));
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());

  // Load balancer health checks reach instances directly (no CloudFront header).
  app.use("/health", healthRoutes(prisma));

  // On AWS: reject anything that didn't come through our CloudFront distribution.
  if (env.ORIGIN_VERIFY_SECRET) app.use(originVerify(env.ORIGIN_VERIFY_SECRET));

  // Private bucket: signed /api/photos/<key> links -> 302 to a presigned S3 URL.
  if (c.storage instanceof S3Storage && c.storage.isPrivate) {
    app.use("/api/photos", photosRoute(c.storage));
  }

  // Development only: serve locally stored photos. In production photos are
  // served by object storage / CDN and this route does not exist.
  if (c.storage instanceof LocalDiskStorage) {
    app.use(
      "/files",
      express.static(c.storage.root, { fallthrough: false, dotfiles: "deny", index: false, maxAge: "7d", immutable: true }),
    );
  }

  app.use(
    "/api",
    createRateLimiter({ prisma, name: "api", windowMs: 60_000, limit: env.API_RATE_LIMIT_PER_MINUTE }),
  );
  const authLimiter = createRateLimiter({
    prisma,
    name: "auth",
    windowMs: env.AUTH_RATE_LIMIT_WINDOW_MINUTES * 60_000,
    limit: env.AUTH_RATE_LIMIT_MAX,
  });

  app.use(
    "/api/auth",
    authRoutes(
      c.auth,
      c.authenticate,
      {
        secure: env.COOKIE_SECURE,
        sameSite: env.COOKIE_SAMESITE,
        domain: env.COOKIE_DOMAIN,
        allowedOrigins: env.CORS_ORIGINS,
      },
      authLimiter,
    ),
  );
  // reviews router first: it owns /api/users/:id/trust and /api/users/:id/reviews
  app.use("/api", reviewsRoutes(c.reviews, c.authenticate));
  app.use("/api/users", usersRoutes(c.users, c.telegram, c.authenticate));
  app.use(
    "/api/items",
    itemsRoutes(c.items, c.authenticate, { maxPhotoMb: env.MAX_PHOTO_MB, maxPhotosPerItem: env.MAX_PHOTOS_PER_ITEM }),
  );
  app.use("/api", catalogRoutes(c.catalog, c.authenticate));
  app.use("/api/search", searchRoutes(c.search, c.authenticate));
  app.use("/api", bookedDatesRoute(c.loans, c.authenticate));
  app.use("/api/loans", loansRoutes(c.loans, c.authenticate));
  app.use("/api/admin", adminRoutes(c.admin, c.authenticate));

  // Production on AWS: the built React app is served from the same origin.
  if (env.WEB_DIST_DIR) serveWebApp(app, env.WEB_DIST_DIR);

  app.use(notFoundHandler);
  app.use(errorHandler(logger));
  return app;
}
