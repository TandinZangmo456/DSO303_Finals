import { Router, type RequestHandler } from "express";
import { parse } from "../../core/validation.js";
import { requireAuth, requireRole } from "../auth/auth.middleware.js";
import {
  createCategoryBody,
  createLocationBody,
  disputesQuery,
  idParams,
  itemsQuery,
  noteBody,
  pageQuery,
  reasonBody,
  resolveBody,
  updateCategoryBody,
  updateLocationBody,
  usersQuery,
} from "./admin.schemas.js";
import type { AdminService } from "./admin.service.js";

/** Everything under /api/admin requires an authenticated ADMIN. */
export function adminRoutes(admin: AdminService, authenticate: RequestHandler): Router {
  const router = Router();
  router.use(authenticate, requireRole("ADMIN"));
  const me = (req: Parameters<RequestHandler>[0]) => requireAuth(req).userId;

  // users
  router.get("/users", async (req, res) => {
    const q = parse(usersQuery, req.query);
    const { users, total } = await admin.listUsers(q);
    res.json({ users, total, page: q.page, pageSize: q.pageSize, totalPages: Math.ceil(total / q.pageSize) });
  });
  router.post("/users/:id/suspend", async (req, res) => {
    const { id } = parse(idParams, req.params);
    const { reason } = parse(reasonBody, req.body);
    res.json(await admin.suspendUser(me(req), id, reason));
  });
  router.post("/users/:id/unsuspend", async (req, res) => {
    const { id } = parse(idParams, req.params);
    res.json(await admin.unsuspendUser(me(req), id));
  });

  // listings
  router.get("/items", async (req, res) => {
    const q = parse(itemsQuery, req.query);
    const { items, total } = await admin.listItems(q);
    res.json({ items, total, page: q.page, pageSize: q.pageSize, totalPages: Math.ceil(total / q.pageSize) });
  });
  router.post("/items/:id/remove", async (req, res) => {
    const { id } = parse(idParams, req.params);
    const { reason } = parse(reasonBody, req.body);
    await admin.removeItem(me(req), id, reason);
    res.status(204).end();
  });

  // categories
  router.get("/categories", async (_req, res) => {
    res.json({ categories: await admin.listCategories() });
  });
  router.post("/categories", async (req, res) => {
    res.status(201).json({ category: await admin.createCategory(me(req), parse(createCategoryBody, req.body)) });
  });
  router.patch("/categories/:id", async (req, res) => {
    const { id } = parse(idParams, req.params);
    res.json({ category: await admin.updateCategory(me(req), id, parse(updateCategoryBody, req.body)) });
  });

  // pickup locations
  router.get("/pickup-locations", async (_req, res) => {
    res.json({ pickupLocations: await admin.listPickupLocations() });
  });
  router.post("/pickup-locations", async (req, res) => {
    res.status(201).json({ pickupLocation: await admin.createPickupLocation(me(req), parse(createLocationBody, req.body)) });
  });
  router.patch("/pickup-locations/:id", async (req, res) => {
    const { id } = parse(idParams, req.params);
    res.json({ pickupLocation: await admin.updatePickupLocation(me(req), id, parse(updateLocationBody, req.body)) });
  });

  // disputes
  router.get("/disputes", async (req, res) => {
    const q = parse(disputesQuery, req.query);
    res.json(await admin.listDisputes(me(req), q.status, q.page, q.pageSize));
  });
  router.get("/disputes/:id", async (req, res) => {
    const { id } = parse(idParams, req.params);
    res.json({ dispute: await admin.getDispute(me(req), id) });
  });
  router.post("/disputes/:id/notes", async (req, res) => {
    const { id } = parse(idParams, req.params);
    const { body } = parse(noteBody, req.body);
    res.status(201).json({ dispute: await admin.addDisputeNote(me(req), id, body) });
  });
  router.post("/disputes/:id/resolve", async (req, res) => {
    const { id } = parse(idParams, req.params);
    res.json({ dispute: await admin.resolveDispute(me(req), id, parse(resolveBody, req.body)) });
  });

  // reports
  router.get("/reports/summary", async (_req, res) => {
    res.json({ summary: await admin.summary() });
  });
  router.get("/audit-log", async (req, res) => {
    const q = parse(pageQuery, req.query);
    res.json(await admin.auditLog(q.page, q.pageSize));
  });

  return router;
}
