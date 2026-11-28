import { AsyncLocalStorage } from "node:async_hooks";

// Per-request context that follows async calls automatically (no need to pass
// it through every function). The logger reads it to stamp every line with the
// correlation id; the event publisher (Phase 5) copies it into each event so the
// notification worker logs the same id.

export interface RequestContext {
  correlationId: string;
  userId?: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithContext<T>(ctx: RequestContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

export function getContext(): RequestContext | undefined {
  return storage.getStore();
}

export function getCorrelationId(): string | undefined {
  return storage.getStore()?.correlationId;
}

export function setContextUser(userId: string): void {
  const ctx = storage.getStore();
  if (ctx) ctx.userId = userId;
}
