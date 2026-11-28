import { AsyncLocalStorage } from "node:async_hooks";

/** Carries the correlation id from the event being processed into every log line. */
const storage = new AsyncLocalStorage<{ correlationId?: string; eventId?: string }>();

export const runWithContext = <T>(ctx: { correlationId?: string; eventId?: string }, fn: () => T): T => storage.run(ctx, fn);
export const getContext = () => storage.getStore();
