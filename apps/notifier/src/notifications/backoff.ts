/**
 * Exponential backoff with jitter: 1x, 2x, 4x, 8x ... the base delay, capped
 * at one hour, randomised ±20% so many failed messages don't all retry at
 * the same instant (which would hammer Telegram right after an outage).
 */
export function backoffSeconds(attempt: number, baseSeconds: number, random = Math.random): number {
  const raw = Math.min(baseSeconds * 2 ** Math.max(0, attempt - 1), 3600);
  return raw * (0.8 + random() * 0.4);
}
