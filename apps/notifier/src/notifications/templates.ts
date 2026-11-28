import type { AnyDomainEvent, LoanFacts } from "@borrowbox/shared";

/** One message for one recipient. `template` is part of the idempotency key. */
export interface RenderedNotification {
  userId: string;
  template: string;
  text: string;
}

// Telegram HTML parse mode: only <b>, <i>, <a> etc. are allowed and all
// user-supplied text (names, item titles, notes) must be escaped.
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const fmtDate = (ymd: string) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${ymd}T00:00:00Z`),
  );

const range = (f: LoanFacts) => (f.startDate === f.endDate ? fmtDate(f.startDate) : `${fmtDate(f.startDate)} – ${fmtDate(f.endDate)}`);
const item = (f: LoanFacts) => `<b>${esc(f.itemTitle)}</b>`;
const quote = (label: string, s: string | null) => (s ? `\n${label}: <i>${esc(s)}</i>` : "");
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/**
 * Turns a domain event into the Telegram messages it should produce.
 * Pure function: no I/O, so it's trivially unit-testable.
 */
export function render(event: AnyDomainEvent, webAppUrl: string): RenderedNotification[] {
  const p = event.payload;
  const link = `\n\n<a href="${esc(`${webAppUrl.replace(/\/$/, "")}/loans/${p.loanId}`)}">Open in BorrowBox</a>`;
  const toLender = (template: string, text: string) => ({ userId: p.lender.id, template, text: text + link });
  const toBorrower = (template: string, text: string) => ({ userId: p.borrower.id, template, text: text + link });

  switch (event.type) {
    case "LoanRequested": {
      const e = event.payload;
      return [
        toLender(
          "loan-requested",
          `📥 <b>New borrow request</b>\n${esc(e.borrower.name)} wants to borrow ${item(e)} for ${range(e)}.${quote("Message", e.message)}\nPlease approve or decline.`,
        ),
      ];
    }
    case "LoanApproved": {
      const e = event.payload;
      return [
        toBorrower(
          "loan-approved",
          `✅ <b>Request approved</b>\n${esc(e.lender.name)} approved your request for ${item(e)} (${range(e)}).\nPickup: ${esc(e.pickupLocation)}${quote("Note", e.note)}`,
        ),
      ];
    }
    case "LoanRejected": {
      const e = event.payload;
      const why = e.automatic ? "\nThe item was booked by someone else for those dates." : quote("Reason", e.reason);
      return [toBorrower("loan-rejected", `❌ <b>Request declined</b>\nYour request for ${item(e)} (${range(e)}) was declined.${why}`)];
    }
    case "LoanCancelled": {
      const e = event.payload;
      const text = (who: string) => `🚫 <b>Loan cancelled</b>\nThe loan of ${item(e)} (${range(e)}) was cancelled${who}.${quote("Reason", e.reason)}`;
      if (e.cancelledBy === "LENDER") return [toBorrower("loan-cancelled", text(` by ${esc(e.lender.name)}`))];
      if (e.cancelledBy === "BORROWER") return [toLender("loan-cancelled", text(` by ${esc(e.borrower.name)}`))];
      return [toLender("loan-cancelled", text("")), toBorrower("loan-cancelled", text(""))];
    }
    case "ItemHandedOver": {
      const e = event.payload;
      return [
        toBorrower("handed-over", `🤝 <b>Handover confirmed</b>\nEnjoy ${item(e)}! Please return it by <b>${fmtDate(e.endDate)}</b>.`),
        toLender("handed-over", `🤝 <b>Handover confirmed</b>\n${esc(e.borrower.name)} now has ${item(e)}. Due back ${fmtDate(e.endDate)}.`),
      ];
    }
    case "ItemReturned": {
      const e = event.payload;
      return [
        toLender(
          "returned",
          `📦 <b>Item returned</b>\n${item(e)} is back. Check it over, then mark the loan complete, or report a problem if something is wrong.`,
        ),
        toBorrower("returned", `📦 <b>Return confirmed</b>\nThanks for returning ${item(e)} to ${esc(e.lender.name)}.`),
      ];
    }
    case "LoanCompleted": {
      const e = event.payload;
      const text = (other: string) => `⭐ <b>Loan completed</b>\nThe loan of ${item(e)} is complete. Leave a quick rating for ${esc(other)} to help build trust.`;
      return [toLender("completed", text(e.borrower.name)), toBorrower("completed", text(e.lender.name))];
    }
    case "LoanDueSoon": {
      const e = event.payload;
      const when = e.daysLeft <= 0 ? "today" : e.daysLeft === 1 ? "tomorrow" : `in ${plural(e.daysLeft, "day")}`;
      return [
        toBorrower(
          "due-soon",
          `⏰ <b>Return reminder</b>\n${item(e)} is due back <b>${when}</b> (${fmtDate(e.endDate)}). Please arrange the return with ${esc(e.lender.name)}.`,
        ),
      ];
    }
    case "LoanOverdue": {
      const e = event.payload;
      const late = e.daysOverdue <= 0 ? "" : ` (${plural(e.daysOverdue, "day")} late)`;
      return [
        toBorrower(
          "overdue",
          `⚠️ <b>Overdue</b>\n${item(e)} was due back on ${fmtDate(e.endDate)}${late}. Please return it to ${esc(e.lender.name)} as soon as possible.`,
        ),
        toLender("overdue", `⚠️ <b>Overdue</b>\n${esc(e.borrower.name)} hasn't returned ${item(e)} yet (due ${fmtDate(e.endDate)}${late}).`),
      ];
    }
    case "LoanDisputed": {
      const e = event.payload;
      const opener = e.openedBy === "LENDER" ? e.lender.name : e.borrower.name;
      const text = `🚩 <b>Problem reported</b>\n${esc(opener)} reported a problem with the loan of ${item(e)}. An admin will review it.`;
      return [toLender("disputed", text), toBorrower("disputed", text)];
    }
    case "DisputeResolved": {
      const e = event.payload;
      const outcome = e.outcome.toLowerCase().replace(/_/g, " ");
      const text = `⚖️ <b>Dispute resolved</b>\nThe dispute about ${item(e)} was resolved (${esc(outcome)}).${quote("Decision", e.resolution)}`;
      return [toLender("dispute-resolved", text), toBorrower("dispute-resolved", text)];
    }
    default:
      return [];
  }
}
