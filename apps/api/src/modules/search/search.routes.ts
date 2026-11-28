import { Router, type RequestHandler } from "express";
import { parse } from "../../core/validation.js";
import { searchQuerySchema } from "./search.schemas.js";
import type { SearchService } from "./search.service.js";

/**
 * GET /api/search/items?q=tent&categoryId=..&condition=GOOD,LIKE_NEW
 *     &pickupLocationId=..&availableFrom=2026-12-03&availableTo=2026-12-05
 *     &sort=newest&page=1&pageSize=20
 */
export function searchRoutes(search: SearchService, authenticate: RequestHandler): Router {
  const router = Router();
  router.use(authenticate);
  router.get("/items", async (req, res) => {
    const query = parse(searchQuerySchema, req.query);
    res.json(await search.searchItems(query));
  });
  return router;
}
