import { z } from "zod";
import { dateOnlySchema } from "../../core/dates.js";
import { ITEM_CONDITIONS } from "../items/items.types.js";

// Query-string parameters arrive as strings; coerce and validate them.
// condition accepts a comma list: ?condition=NEW,LIKE_NEW
export const searchQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    categoryId: z.uuid().optional(),
    pickupLocationId: z.uuid().optional(),
    condition: z
      .string()
      .transform((s) => s.split(",").map((c) => c.trim()).filter(Boolean))
      .pipe(z.array(z.enum(ITEM_CONDITIONS)).min(1).max(ITEM_CONDITIONS.length))
      .optional(),
    availableFrom: dateOnlySchema.optional(),
    availableTo: dateOnlySchema.optional(),
    sort: z.enum(["newest", "oldest", "title"]).default("newest"),
    page: z.coerce.number().int().min(1).max(1000).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .refine((v) => (v.availableFrom === undefined) === (v.availableTo === undefined), {
    message: "Provide both availableFrom and availableTo",
    path: ["availableTo"],
  })
  .refine((v) => !v.availableFrom || !v.availableTo || v.availableTo >= v.availableFrom, {
    message: "availableTo must be on or after availableFrom",
    path: ["availableTo"],
  });

export type SearchQuery = z.output<typeof searchQuerySchema>;
