import { z } from "zod";
import { dateOnlySchema } from "../../core/dates.js";
import { LOAN_STATUSES } from "./loan-states.js";

const optionalNote = z
  .string()
  .trim()
  .max(500)
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .optional();

export const createLoanSchema = z.object({
  itemId: z.uuid(),
  startDate: dateOnlySchema,
  endDate: dateOnlySchema,
  message: optionalNote,
});

export const noteSchema = z.object({ note: optionalNote }).default({});
export const reasonSchema = z.object({ reason: optionalNote }).default({});

export const disputeSchema = z.object({
  reason: z.enum(["DAMAGED", "NOT_RETURNED", "NOT_AS_DESCRIBED", "OTHER"]),
  description: z.string().trim().min(10, "Please describe what happened (at least 10 characters)").max(2000),
});

export const listLoansQuerySchema = z.object({
  role: z.enum(["BORROWER", "LENDER", "ALL"]).default("ALL"),
  scope: z.enum(["active", "past", "all"]).default("all"),
  status: z.enum(LOAN_STATUSES).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

export const loanIdParamsSchema = z.object({ id: z.uuid() });
