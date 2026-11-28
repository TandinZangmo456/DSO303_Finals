import { z } from "zod";

// Loan dates are whole calendar days ("2026-12-03"), stored as Postgres DATE.
// In JS they are represented as a Date at 00:00 UTC of that day, which is how
// Prisma reads and writes @db.Date columns. Never use local-time Date methods
// on them; use the helpers below.

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export const dateOnlySchema = z
  .string()
  .regex(DATE_ONLY, "Use the format YYYY-MM-DD")
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
  }, "Invalid calendar date");

export function parseDateOnly(s: string): Date {
  return new Date(`${s}T00:00:00Z`);
}

export function formatDateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** "Today" as a calendar date in the college's timezone. */
export function todayInTimezone(timeZone: string, now: Date = new Date()): Date {
  // en-CA formats as YYYY-MM-DD
  const s = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return parseDateOnly(s);
}

export function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * 86_400_000);
}

/** Inclusive number of days: 3 Dec to 5 Dec = 3 days. */
export function daysInclusive(start: Date, end: Date): number {
  return Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
}
