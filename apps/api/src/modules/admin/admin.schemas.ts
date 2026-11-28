import { z } from "zod";

export const idParams = z.object({ id: z.uuid() });

const pagination = {
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export const usersQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
  ...pagination,
});

export const itemsQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(["ACTIVE", "PAUSED", "REMOVED"]).optional(),
  ...pagination,
});

export const disputesQuery = z.object({ status: z.enum(["OPEN", "RESOLVED"]).optional(), ...pagination });
export const pageQuery = z.object(pagination);

export const reasonBody = z.object({ reason: z.string().trim().min(3, "Give a reason").max(500) });

const name = z.string().trim().min(2).max(80);
const description = z
  .string()
  .trim()
  .max(200)
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .optional();
const slug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and dashes")
  .max(60);

export const createCategoryBody = z.object({
  name: name.max(50),
  slug,
  description,
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
});
export const updateCategoryBody = createCategoryBody.partial().refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const createLocationBody = z.object({
  name,
  description,
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
});
export const updateLocationBody = createLocationBody.partial().refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const noteBody = z.object({ body: z.string().trim().min(1).max(2000) });
export const resolveBody = z.object({
  outcome: z.enum(["IN_FAVOUR_OF_LENDER", "IN_FAVOUR_OF_BORROWER", "SHARED_RESPONSIBILITY", "DISMISSED"]),
  resolution: z.string().trim().min(5, "Explain the decision").max(2000),
});
