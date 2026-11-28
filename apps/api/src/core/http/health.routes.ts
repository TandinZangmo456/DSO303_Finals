import { Router } from "express";
import type { PrismaClient } from "../db.js";

/**
 * /health/live  - the process is up and the event loop responds. A load
 *                 balancer or orchestrator restarts the instance if this fails.
 * /health/ready - the instance can serve traffic (database reachable). Traffic
 *                 is routed away while this fails, without restarting.
 */
export function healthRoutes(prisma: PrismaClient): Router {
  const router = Router();

  router.get("/live", (_req, res) => {
    res.json({ status: "ok" });
  });

  router.get("/ready", async (_req, res) => {
    try {
      await withTimeout(prisma.$queryRaw`SELECT 1`, 2000);
      res.json({ status: "ok", checks: { database: "ok" } });
    } catch {
      res.status(503).json({ status: "unavailable", checks: { database: "unreachable" } });
    }
  });

  return router;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}
