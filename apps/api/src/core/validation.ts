import type { z } from "zod";
import { validationError } from "./errors.js";

// Every endpoint parses its input with a Zod schema before touching it.
// Unknown keys are stripped (z.object default), wrong types return 400 with
// per-field messages.
export function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw validationError(
      result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    );
  }
  return result.data;
}
