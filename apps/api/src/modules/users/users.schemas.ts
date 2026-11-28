import { z } from "zod";

export const fullNameSchema = z.string().trim().min(2, "Name is too short").max(100);

// Empty string clears the field.
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();

export const updateProfileSchema = z
  .object({
    fullName: fullNameSchema.optional(),
    bio: optionalText(500),
    phone: optionalText(30).refine((v) => v == null || /^\+?[0-9 ()-]{6,30}$/.test(v), "Invalid phone number"),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const userIdParamsSchema = z.object({ id: z.uuid() });
