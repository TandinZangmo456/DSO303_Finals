import type { User } from "./types";

// Thin fetch wrapper.
//  - The access token lives only in memory (never localStorage), so injected
//    scripts can't steal a long-lived credential from storage.
//  - The refresh token is an httpOnly cookie the browser sends to /api/auth/*.
//  - On a 401 the client refreshes once (single-flight: parallel requests
//    share one refresh) and retries the original request.

const BASE = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: { path: string; message: string }[],
  ) {
    super(message);
  }

  /** Field → message map for form validation errors. */
  get fieldErrors(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of this.details ?? []) if (d.path && !out[d.path]) out[d.path] = d.message;
    return out;
  }
}

let accessToken: string | null = null;
let refreshing: Promise<boolean> | null = null;
let onSessionChange: (user: User | null) => void = () => {};

export function setSessionListener(fn: (user: User | null) => void) {
  onSessionChange = fn;
}

export function setAccessToken(token: string | null) {
  accessToken = token;
}

interface SessionResponse {
  accessToken: string;
  user: User;
}

let refreshInFlight: Promise<User | null> | null = null;

/**
 * Uses the refresh cookie to obtain a new access token.
 * Single-flight: refresh tokens rotate and the server treats a re-used token
 * as theft (revoking the whole session), so two concurrent refreshes with the
 * same cookie must never be sent. Callers share one in-flight request.
 */
export function refreshSession(): Promise<User | null> {
  refreshInFlight ??= (async () => {
    try {
      const res = await fetch(`${BASE}/api/auth/refresh`, { method: "POST", credentials: "include" });
      if (!res.ok) {
        accessToken = null;
        return null;
      }
      const body = (await res.json()) as SessionResponse;
      accessToken = body.accessToken;
      return body.user;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

async function tryRefresh(): Promise<boolean> {
  refreshing ??= refreshSession()
    .then((user) => {
      onSessionChange(user);
      return user !== null;
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

type Body = object | FormData | undefined;

async function request<T>(method: string, path: string, body?: Body, retry = true): Promise<T> {
  const headers: Record<string, string> = {};
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }

  const res = await fetch(`${BASE}${path}`, { method, headers, body: payload, credentials: "include" });

  if (res.status === 401 && retry && !path.startsWith("/api/auth/")) {
    if (await tryRefresh()) return request<T>(method, path, body, false);
  }
  if (res.status === 204) return undefined as T;

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string; details?: unknown } }).error;
    throw new ApiError(
      res.status,
      err?.code ?? "HTTP_ERROR",
      err?.message ?? `Request failed (${res.status})`,
      Array.isArray(err?.details) ? (err.details as { path: string; message: string }[]) : undefined,
    );
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body?: Body) => request<T>("POST", path, body ?? {}),
  patch: <T>(path: string, body: Body) => request<T>("PATCH", path, body),
  put: <T>(path: string, body: Body) => request<T>("PUT", path, body),
  delete: <T>(path: string) => request<T>("DELETE", path),
};

/** Builds a query string, skipping empty values. */
export function qs(params: Record<string, string | number | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
}
