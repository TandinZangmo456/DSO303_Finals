import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { parse } from "../../core/validation.js";
import { requireAuth } from "../auth/auth.middleware.js";
import type { ReviewsService } from "./reviews.service.js";

const idParams = z.object({ id: z.uuid() });
const createReviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().min(3, "Write a short review (at least 3 characters)").max(500),
});
const pageQuery = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
});

/**
 *   POST /api/loans/:id/reviews   rate the other party of a completed loan
 *   GET  /api/loans/:id/reviews   reviews on that loan + whether I can still review
 *   GET  /api/users/:id/trust     public trust profile
 *   GET  /api/users/:id/reviews   reviews a user has received
 * Mounted at /api, so authenticate is applied per route.
 */
export function reviewsRoutes(reviews: ReviewsService, authenticate: RequestHandler): Router {
  const router = Router();

  router.post("/loans/:id/reviews", authenticate, async (req, res) => {
    const { id } = parse(idParams, req.params);
    const review = await reviews.create(id, requireAuth(req).userId, parse(createReviewSchema, req.body));
    res.status(201).json({ review });
  });

  router.get("/loans/:id/reviews", authenticate, async (req, res) => {
    const { id } = parse(idParams, req.params);
    res.json(await reviews.forLoan(id, requireAuth(req)));
  });

  router.get("/users/:id/trust", authenticate, async (req, res) => {
    const { id } = parse(idParams, req.params);
    res.json({ trust: await reviews.trustProfile(id) });
  });

  router.get("/users/:id/reviews", authenticate, async (req, res) => {
    const { id } = parse(idParams, req.params);
    const { page, pageSize } = parse(pageQuery, req.query);
    res.json(await reviews.received(id, page, pageSize));
  });

  return router;
}
