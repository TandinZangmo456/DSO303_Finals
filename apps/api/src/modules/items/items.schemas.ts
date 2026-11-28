import { z } from "zod";
import { ITEM_CONDITIONS } from "./items.types.js";

const itemFields = {
  title: z.string().trim().min(3, "Title is too short").max(100),
  description: z.string().trim().min(10, "Please describe the item (at least 10 characters)").max(2000),
  categoryId: z.uuid(),
  condition: z.enum(ITEM_CONDITIONS),
  pickupLocationId: z.uuid(),
  maxLoanDays: z.coerce.number().int().min(1).max(60),
};

export const createItemSchema = z.object(itemFields);

export const updateItemSchema = createItemSchema
  .partial()
  .extend({
    // Owners can pause/resume; removal is DELETE.
    status: z.enum(["ACTIVE", "PAUSED"]).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to update");

export const itemIdParamsSchema = z.object({ id: z.uuid() });
export const photoParamsSchema = z.object({ id: z.uuid(), photoId: z.uuid() });
export const reorderPhotosSchema = z.object({ photoIds: z.array(z.uuid()).min(1).max(12) });
