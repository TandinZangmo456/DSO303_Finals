// BorrowBox notification Lambda: SQS (events.fifo) -> SES email.
//
// Each SQS message body is one domain event published by the API's outbox
// relay, enriched with the recipients' email addresses:
//
//   { id, type, occurredAt, correlationId, aggregateId, payload: LoanFacts & {...},
//     recipients: { "<userId>": { email, name } } }
//
// Design:
//  - Pure render step (event -> list of emails) + a send step, so the logic is
//    easy to read and to test locally (`node --test` friendly, no AWS needed).
//  - Partial batch failures: we return only the failed message ids, so SQS
//    retries just those instead of the whole batch. After maxReceiveCount
//    attempts SQS moves a poison message to the DLQ (alarmed in CloudWatch).
//  - Permanent SES errors (e.g. sandbox recipient not verified) are logged and
//    NOT retried: retrying can never succeed, it would only fill the DLQ.
//  - Structured JSON logs carry the API's correlation id, so one user action
//    can be traced API -> SQS -> Lambda in CloudWatch Logs Insights.
//
// The AWS SDK v3 ships with the nodejs22.x runtime, so this file has no
// dependencies and no build step.

import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";

const ses = new SESv2Client({});
const SENDER = process.env.SENDER_EMAIL;
const WEB_APP_URL = (process.env.WEB_APP_URL ?? "").replace(/\/$/, "");

const log = (level, msg, fields = {}) =>
  console.log(JSON.stringify({ level, msg, time: new Date().toISOString(), ...fields }));

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const fmtDate = (ymd) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${ymd}T00:00:00Z`),
  );

const range = (p) => (p.startDate === p.endDate ? fmtDate(p.startDate) : `${fmtDate(p.startDate)} – ${fmtDate(p.endDate)}`);
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

/**
 * Turns one event into the emails it should produce.
 * Returns [{ to: userId, subject, lines: string[] (already HTML-escaped) }].
 */
export function render(event) {
  const p = event.payload;
  const item = `<b>${esc(p.itemTitle)}</b>`;
  const quote = (label, s) => (s ? [`${label}: <i>${esc(s)}</i>`] : []);
  const lender = (subject, lines) => ({ to: p.lender.id, subject, lines });
  const borrower = (subject, lines) => ({ to: p.borrower.id, subject, lines });

  switch (event.type) {
    case "LoanRequested":
      return [
        lender(`New borrow request: ${p.itemTitle}`, [
          `${esc(p.borrower.name)} wants to borrow ${item} for ${range(p)}.`,
          ...quote("Message", p.message),
          "Please approve or decline the request.",
        ]),
      ];
    case "LoanApproved":
      return [
        borrower(`Request approved: ${p.itemTitle}`, [
          `${esc(p.lender.name)} approved your request for ${item} (${range(p)}).`,
          `Pickup location: ${esc(p.pickupLocation)}`,
          ...quote("Note", p.note),
        ]),
      ];
    case "LoanRejected":
      return [
        borrower(`Request declined: ${p.itemTitle}`, [
          `Your request for ${item} (${range(p)}) was declined.`,
          ...(p.automatic ? ["The item was booked by someone else for those dates."] : quote("Reason", p.reason)),
        ]),
      ];
    case "LoanCancelled": {
      const by = p.cancelledBy === "LENDER" ? ` by ${esc(p.lender.name)}` : p.cancelledBy === "BORROWER" ? ` by ${esc(p.borrower.name)}` : "";
      const lines = [`The loan of ${item} (${range(p)}) was cancelled${by}.`, ...quote("Reason", p.reason)];
      const subject = `Loan cancelled: ${p.itemTitle}`;
      if (p.cancelledBy === "LENDER") return [borrower(subject, lines)];
      if (p.cancelledBy === "BORROWER") return [lender(subject, lines)];
      return [lender(subject, lines), borrower(subject, lines)];
    }
    case "ItemHandedOver":
      return [
        borrower(`Handover confirmed: ${p.itemTitle}`, [`Enjoy ${item}! Please return it by <b>${fmtDate(p.endDate)}</b>.`]),
        lender(`Handover confirmed: ${p.itemTitle}`, [`${esc(p.borrower.name)} now has ${item}. Due back ${fmtDate(p.endDate)}.`]),
      ];
    case "ItemReturned":
      return [
        lender(`Item returned: ${p.itemTitle}`, [
          `${item} is back. Check it over, then mark the loan complete, or report a problem if something is wrong.`,
        ]),
        borrower(`Return confirmed: ${p.itemTitle}`, [`Thanks for returning ${item} to ${esc(p.lender.name)}.`]),
      ];
    case "LoanCompleted":
      return [
        lender(`Loan completed: ${p.itemTitle}`, [`The loan is complete. Leave a rating for ${esc(p.borrower.name)} to help build trust.`]),
        borrower(`Loan completed: ${p.itemTitle}`, [`The loan is complete. Leave a rating for ${esc(p.lender.name)} to help build trust.`]),
      ];
    case "LoanDueSoon": {
      const when = p.daysLeft <= 0 ? "today" : p.daysLeft === 1 ? "tomorrow" : `in ${plural(p.daysLeft, "day")}`;
      return [
        borrower(`Return reminder: ${p.itemTitle} is due ${when}`, [
          `${item} is due back <b>${when}</b> (${fmtDate(p.endDate)}).`,
          `Please arrange the return with ${esc(p.lender.name)} at ${esc(p.pickupLocation)}.`,
        ]),
      ];
    }
    case "LoanOverdue": {
      const late = p.daysOverdue > 0 ? ` (${plural(p.daysOverdue, "day")} late)` : "";
      return [
        borrower(`Overdue: ${p.itemTitle}`, [
          `${item} was due back on ${fmtDate(p.endDate)}${late}. Please return it to ${esc(p.lender.name)} as soon as possible.`,
        ]),
        lender(`Overdue: ${p.itemTitle}`, [`${esc(p.borrower.name)} hasn't returned ${item} yet (due ${fmtDate(p.endDate)}${late}).`]),
      ];
    }
    case "LoanDisputed": {
      const opener = p.openedBy === "LENDER" ? p.lender.name : p.borrower.name;
      const lines = [`${esc(opener)} reported a problem with the loan of ${item}. An administrator will review it.`];
      return [lender(`Problem reported: ${p.itemTitle}`, lines), borrower(`Problem reported: ${p.itemTitle}`, lines)];
    }
    case "DisputeResolved": {
      const lines = [
        `The dispute about ${item} was resolved (${esc(String(p.outcome).toLowerCase().replace(/_/g, " "))}).`,
        ...quote("Decision", p.resolution),
      ];
      return [lender(`Dispute resolved: ${p.itemTitle}`, lines), borrower(`Dispute resolved: ${p.itemTitle}`, lines)];
    }
    default:
      return [];
  }
}

function toHtml(lines, loanId) {
  const link = `${WEB_APP_URL}/loans/${encodeURIComponent(loanId)}`;
  return `<!doctype html><html><body style="font-family:system-ui,Arial,sans-serif;color:#172033;line-height:1.5">
<h2 style="margin:0 0 12px">BorrowBox</h2>
${lines.map((l) => `<p style="margin:0 0 8px">${l}</p>`).join("\n")}
<p style="margin:16px 0"><a href="${esc(link)}" style="background:#1d4ed8;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Open in BorrowBox</a></p>
<p style="color:#5d6680;font-size:12px">You receive this because you lend or borrow items on BorrowBox.</p>
</body></html>`;
}

const toText = (lines, loanId) =>
  `${lines.map((l) => l.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")).join("\n")}\n\nOpen in BorrowBox: ${WEB_APP_URL}/loans/${loanId}\n`;

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

// SES errors that will never succeed on retry.
const PERMANENT = new Set(["MessageRejected", "MailFromDomainNotVerifiedException", "BadRequestException", "NotFoundException"]);

async function sendOne(event, email, recipient) {
  await ses.send(
    new SendEmailCommand({
      FromEmailAddress: SENDER,
      Destination: { ToAddresses: [recipient.email] },
      Content: {
        Simple: {
          Subject: { Data: email.subject, Charset: "UTF-8" },
          Body: {
            Html: { Data: toHtml(email.lines, event.aggregateId), Charset: "UTF-8" },
            Text: { Data: toText(email.lines, event.aggregateId), Charset: "UTF-8" },
          },
        },
      },
      // Tags show up in SES event publishing / metrics if a configuration set is added later.
      EmailTags: [{ Name: "event_type", Value: event.type }],
    }),
  );
}

async function handleRecord(record) {
  const event = JSON.parse(record.body);
  const ctx = { eventId: event.id, eventType: event.type, correlationId: event.correlationId, messageId: record.messageId };
  const emails = render(event);
  if (emails.length === 0) {
    log("warn", "no template for event type, skipping", ctx);
    return;
  }
  for (const email of emails) {
    const recipient = event.recipients?.[email.to];
    if (!recipient?.email) {
      log("warn", "recipient has no email address, skipping", { ...ctx, userId: email.to });
      continue;
    }
    try {
      await sendOne(event, email, recipient);
      log("info", "email sent", { ...ctx, userId: email.to, subject: email.subject });
    } catch (err) {
      if (PERMANENT.has(err?.name)) {
        // e.g. SES sandbox: recipient address not verified. Retrying won't help.
        log("error", "permanent SES failure, not retrying", { ...ctx, userId: email.to, error: err.name, detail: err.message });
        continue;
      }
      throw err; // throttling / transient: let SQS retry this message
    }
  }
}

export async function handler(sqsEvent) {
  const batchItemFailures = [];
  for (const record of sqsEvent.Records ?? []) {
    try {
      await handleRecord(record);
    } catch (err) {
      log("error", "failed to process message, will retry", {
        messageId: record.messageId,
        receiveCount: record.attributes?.ApproximateReceiveCount,
        error: err?.name,
        detail: err?.message,
      });
      batchItemFailures.push({ itemIdentifier: record.messageId });
      // FIFO ordering: once one message in the batch fails, the later ones
      // (possibly the same loan) must not be processed ahead of it.
      const rest = sqsEvent.Records.slice(sqsEvent.Records.indexOf(record) + 1);
      for (const r of rest) batchItemFailures.push({ itemIdentifier: r.messageId });
      break;
    }
  }
  return { batchItemFailures };
}
