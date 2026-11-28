import { Router, type RequestHandler } from "express";
import { parse } from "../../core/validation.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { itemIdParamsSchema } from "../items/items.schemas.js";
import {
  createLoanSchema,
  disputeSchema,
  listLoansQuerySchema,
  loanIdParamsSchema,
  noteSchema,
  reasonSchema,
} from "./loans.schemas.js";
import type { DefaultLoansService } from "./loans.service.js";

/**
 *   POST /api/loans                          request to borrow (borrower)
 *   GET  /api/loans?role=&scope=&status=     my lending/borrowing history
 *   GET  /api/loans/:id                      detail with status history
 *   POST /api/loans/:id/approve | reject     lender
 *   POST /api/loans/:id/cancel               borrower (requested/approved) or lender (approved)
 *   POST /api/loans/:id/confirm-handover     each party, once
 *   POST /api/loans/:id/confirm-return       each party, once
 *   POST /api/loans/:id/complete             lender: returned item is fine
 *   POST /api/loans/:id/dispute              report a problem
 */
export function loansRoutes(loans: DefaultLoansService, authenticate: RequestHandler): Router {
  const router = Router();
  router.use(authenticate);

  router.post("/", async (req, res) => {
    const { userId } = requireAuth(req);
    const loan = await loans.request(userId, parse(createLoanSchema, req.body));
    res.status(201).location(`/api/loans/${loan.id}`).json({ loan });
  });

  router.get("/", async (req, res) => {
    const { userId } = requireAuth(req);
    res.json(await loans.list(userId, parse(listLoansQuerySchema, req.query)));
  });

  router.get("/:id", async (req, res) => {
    const { id } = parse(loanIdParamsSchema, req.params);
    res.json({ loan: await loans.get(id, requireAuth(req)) });
  });

  router.post("/:id/approve", async (req, res) => {
    const { id } = parse(loanIdParamsSchema, req.params);
    const { note } = parse(noteSchema, req.body ?? {});
    res.json({ loan: await loans.approve(id, requireAuth(req).userId, note) });
  });

  router.post("/:id/reject", async (req, res) => {
    const { id } = parse(loanIdParamsSchema, req.params);
    const { reason } = parse(reasonSchema, req.body ?? {});
    res.json({ loan: await loans.reject(id, requireAuth(req).userId, reason) });
  });

  router.post("/:id/cancel", async (req, res) => {
    const { id } = parse(loanIdParamsSchema, req.params);
    const { reason } = parse(reasonSchema, req.body ?? {});
    res.json({ loan: await loans.cancel(id, requireAuth(req).userId, reason) });
  });

  router.post("/:id/confirm-handover", async (req, res) => {
    const { id } = parse(loanIdParamsSchema, req.params);
    res.json({ loan: await loans.confirmHandover(id, requireAuth(req).userId) });
  });

  router.post("/:id/confirm-return", async (req, res) => {
    const { id } = parse(loanIdParamsSchema, req.params);
    res.json({ loan: await loans.confirmReturn(id, requireAuth(req).userId) });
  });

  router.post("/:id/complete", async (req, res) => {
    const { id } = parse(loanIdParamsSchema, req.params);
    res.json({ loan: await loans.complete(id, requireAuth(req).userId) });
  });

  router.post("/:id/dispute", async (req, res) => {
    const { id } = parse(loanIdParamsSchema, req.params);
    const input = parse(disputeSchema, req.body);
    res.status(201).json({ loan: await loans.openDispute(id, requireAuth(req).userId, input) });
  });

  return router;
}

/** GET /api/items/:id/booked-dates - for the date picker on the item page. */
export function bookedDatesRoute(loans: DefaultLoansService, authenticate: RequestHandler): Router {
  const router = Router();
  router.get("/items/:id/booked-dates", authenticate, async (req, res) => {
    const { id } = parse(itemIdParamsSchema, req.params);
    res.json({ bookedDates: await loans.bookedDates(id) });
  });
  return router;
}
