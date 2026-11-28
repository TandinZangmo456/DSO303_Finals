import type { Logger } from "pino";
import { addDays, daysInclusive, todayInTimezone } from "../../core/dates.js";
import type { Loan } from "../../core/db.js";
import type { LoansRepository } from "./loans.repository.js";
import { ConcurrentUpdateError, type LoanWriter } from "./loans.writer.js";

export interface LoanJobsConfig {
  timeZone: string;
  /** Send the "due soon" reminder this many days before the end date (0 = on the due day). */
  reminderDaysBefore: number;
  /** Re-send overdue alerts this often while a loan stays overdue. */
  overdueRepeatHours: number;
  /** After both confirm the return, the lender has this long to report damage before auto-completion. */
  returnInspectionHours: number;
}

export interface JobResult {
  dueSoonReminders: number;
  markedOverdue: number;
  overdueAlerts: number;
  expiredRequests: number;
  autoCompleted: number;
}

/**
 * Time-based loan transitions, run by the scheduler process (src/scheduler.ts).
 *
 * Every job is idempotent and safe to run concurrently: each loan is changed
 * through LoanWriter's version check, so if two scheduler runs overlap, the
 * second simply loses the race for that loan and skips it. No event is ever
 * published twice for the same change.
 */
export class LoanJobs {
  constructor(
    private readonly repo: LoansRepository,
    private readonly writer: LoanWriter,
    private readonly config: LoanJobsConfig,
    private readonly logger: Logger,
  ) {}

  async runAll(now = new Date()): Promise<JobResult> {
    const today = todayInTimezone(this.config.timeZone, now);
    // Order matters: mark overdue first so a loan that just became overdue
    // doesn't also get a "due soon" reminder.
    const markedOverdue = await this.markOverdue(today, now);
    const dueSoonReminders = await this.sendDueSoonReminders(today, now);
    const overdueAlerts = await this.repeatOverdueAlerts(today, now);
    const expiredRequests = await this.expireStaleRequests(today, now);
    const autoCompleted = await this.autoCompleteReturned(now);
    return { dueSoonReminders, markedOverdue, overdueAlerts, expiredRequests, autoCompleted };
  }

  /** HANDED_OVER loans whose end date has passed become OVERDUE. */
  async markOverdue(today: Date, now: Date): Promise<number> {
    const loans = await this.repo.findMany({ status: "HANDED_OVER", endDate: { lt: today } });
    return this.each(loans, (loan) =>
      this.writer.apply(loan, {
        to: "OVERDUE",
        actorId: null,
        note: "Not returned by the due date",
        data: { overdueAt: now, wasOverdue: true, lastOverdueAlertAt: now },
        events: [{ type: "LoanOverdue", extra: { daysOverdue: daysInclusive(loan.endDate, today) - 1 } }],
      }),
    );
  }

  /** One reminder per loan, sent when the due date is within reminderDaysBefore days. */
  async sendDueSoonReminders(today: Date, now: Date): Promise<number> {
    const loans = await this.repo.findMany({
      status: "HANDED_OVER",
      dueReminderSentAt: null,
      endDate: { gte: today, lte: addDays(today, this.config.reminderDaysBefore) },
    });
    return this.each(loans, (loan) =>
      this.writer.apply(loan, {
        actorId: null,
        data: { dueReminderSentAt: now },
        events: [{ type: "LoanDueSoon", extra: { daysLeft: daysInclusive(today, loan.endDate) - 1 } }],
      }),
    );
  }

  async repeatOverdueAlerts(today: Date, now: Date): Promise<number> {
    const cutoff = new Date(now.getTime() - this.config.overdueRepeatHours * 3600_000);
    const loans = await this.repo.findMany({
      status: "OVERDUE",
      OR: [{ lastOverdueAlertAt: null }, { lastOverdueAlertAt: { lte: cutoff } }],
    });
    return this.each(loans, (loan) =>
      this.writer.apply(loan, {
        actorId: null,
        data: { lastOverdueAlertAt: now },
        events: [{ type: "LoanOverdue", extra: { daysOverdue: daysInclusive(loan.endDate, today) - 1 } }],
      }),
    );
  }

  /** Requests nobody answered before the start date are cancelled. */
  async expireStaleRequests(today: Date, now: Date): Promise<number> {
    const reason = "The request expired because it wasn't answered before the start date";
    const loans = await this.repo.findMany({ status: "REQUESTED", startDate: { lt: today } });
    return this.each(loans, (loan) =>
      this.writer.apply(loan, {
        to: "CANCELLED",
        actorId: null,
        note: reason,
        data: { cancelledAt: now, cancelReason: reason },
        events: [{ type: "LoanCancelled", extra: { cancelledBy: "SYSTEM", reason } }],
      }),
    );
  }

  /** Returned loans the lender didn't dispute within the inspection window are completed. */
  async autoCompleteReturned(now: Date): Promise<number> {
    const cutoff = new Date(now.getTime() - this.config.returnInspectionHours * 3600_000);
    const loans = await this.repo.findMany({ status: "RETURNED", returnedAt: { lte: cutoff } });
    return this.each(loans, (loan) =>
      this.writer.apply(loan, {
        to: "COMPLETED",
        actorId: null,
        note: "Completed automatically after the inspection period",
        data: { completedAt: now },
        events: [{ type: "LoanCompleted", extra: { automatic: true } }],
      }),
    );
  }

  private async each(loans: Loan[], fn: (loan: Loan) => Promise<unknown>): Promise<number> {
    let done = 0;
    for (const loan of loans) {
      try {
        await fn(loan);
        done++;
      } catch (err) {
        if (err instanceof ConcurrentUpdateError) continue; // someone else got there first
        this.logger.error({ err, loanId: loan.id }, "Scheduled loan job failed for one loan");
      }
    }
    return done;
  }
}
