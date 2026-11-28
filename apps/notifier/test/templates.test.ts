import { describe, expect, it } from "vitest";
import { render } from "../src/notifications/templates.js";
import { backoffSeconds } from "../src/notifications/backoff.js";
import { BORROWER, LENDER, loanEvent } from "./helpers.js";

const WEB = "https://borrowbox.example";

describe("templates", () => {
  it("notifies the right people for each event", () => {
    const who = (type: Parameters<typeof loanEvent>[0], extra = {}) =>
      render(loanEvent(type, extra), WEB).map((n) => (n.userId === LENDER.id ? "lender" : n.userId === BORROWER.id ? "borrower" : "?"));
    expect(who("LoanRequested", { message: null })).toEqual(["lender"]);
    expect(who("LoanApproved", { note: null })).toEqual(["borrower"]);
    expect(who("LoanRejected", { reason: null, automatic: false })).toEqual(["borrower"]);
    expect(who("LoanCancelled", { cancelledBy: "BORROWER", reason: null })).toEqual(["lender"]);
    expect(who("LoanCancelled", { cancelledBy: "LENDER", reason: null })).toEqual(["borrower"]);
    expect(who("LoanCancelled", { cancelledBy: "SYSTEM", reason: "expired" }).sort()).toEqual(["borrower", "lender"]);
    expect(who("ItemHandedOver").sort()).toEqual(["borrower", "lender"]);
    expect(who("ItemReturned").sort()).toEqual(["borrower", "lender"]);
    expect(who("LoanDueSoon", { daysLeft: 1 })).toEqual(["borrower"]);
    expect(who("LoanOverdue", { daysOverdue: 2 }).sort()).toEqual(["borrower", "lender"]);
    expect(who("LoanCompleted", { automatic: false }).sort()).toEqual(["borrower", "lender"]);
    expect(who("LoanDisputed", { openedBy: "LENDER", reason: "DAMAGED" }).sort()).toEqual(["borrower", "lender"]);
  });

  it("escapes user-supplied text for Telegram HTML and links to the loan", () => {
    const e = loanEvent("LoanRequested", { message: "<script>hi</script>" });
    const [n] = render(e, WEB);
    expect(n!.text).toContain("Tent &amp; poles");
    expect(n!.text).toContain("&lt;script&gt;hi&lt;/script&gt;");
    expect(n!.text).not.toContain("<script>");
    expect(n!.text).toContain(`${WEB}/loans/${e.payload.loanId}`);
    expect(n!.text).toContain("Thu 3 Dec – Sat 5 Dec");
  });

  it("phrases reminders naturally", () => {
    const text = (daysLeft: number) => render(loanEvent("LoanDueSoon", { daysLeft }), WEB)[0]!.text;
    expect(text(0)).toContain("due back <b>today</b>");
    expect(text(1)).toContain("<b>tomorrow</b>");
    expect(text(3)).toContain("in 3 days");
  });
});

describe("backoff", () => {
  it("grows exponentially, is capped at an hour, and is jittered ±20%", () => {
    const mid = () => 0.5;
    expect(backoffSeconds(1, 5, mid)).toBe(5);
    expect(backoffSeconds(2, 5, mid)).toBe(10);
    expect(backoffSeconds(4, 5, mid)).toBe(40);
    expect(backoffSeconds(30, 5, mid)).toBe(3600);
    expect(backoffSeconds(1, 5, () => 0)).toBeCloseTo(4);
    expect(backoffSeconds(1, 5, () => 1)).toBeCloseTo(6);
  });
});
