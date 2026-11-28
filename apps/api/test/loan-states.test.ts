import { describe, expect, it } from "vitest";
import {
  allowedActions,
  assertTransition,
  canTransition,
  FINAL_STATUSES,
  LOAN_STATUSES,
  type LoanActionState,
  type LoanStatus,
} from "../src/modules/loans/loan-states.js";

// Pure unit tests of the state machine: no database, no HTTP.

const legal: [LoanStatus, LoanStatus][] = [
  ["REQUESTED", "APPROVED"],
  ["REQUESTED", "REJECTED"],
  ["REQUESTED", "CANCELLED"],
  ["APPROVED", "HANDED_OVER"],
  ["APPROVED", "CANCELLED"],
  ["HANDED_OVER", "RETURNED"],
  ["HANDED_OVER", "OVERDUE"],
  ["HANDED_OVER", "DISPUTED"],
  ["OVERDUE", "RETURNED"],
  ["OVERDUE", "DISPUTED"],
  ["RETURNED", "COMPLETED"],
  ["RETURNED", "DISPUTED"],
  ["DISPUTED", "COMPLETED"],
];

describe("loan transitions", () => {
  it("allows exactly the documented transitions (all 81 pairs checked)", () => {
    for (const from of LOAN_STATUSES) {
      for (const to of LOAN_STATUSES) {
        const expected = legal.some(([f, t]) => f === from && t === to);
        expect(canTransition(from, to), `${from} -> ${to}`).toBe(expected);
      }
    }
  });

  it("final states have no way out", () => {
    for (const s of FINAL_STATUSES) {
      for (const to of LOAN_STATUSES) expect(canTransition(s, to)).toBe(false);
    }
  });

  it("cannot skip steps", () => {
    expect(() => assertTransition("REQUESTED", "HANDED_OVER")).toThrow(/cannot go from REQUESTED to HANDED_OVER/);
    expect(() => assertTransition("APPROVED", "RETURNED")).toThrow();
    expect(() => assertTransition("REQUESTED", "COMPLETED")).toThrow();
    expect(() => assertTransition("COMPLETED", "DISPUTED")).toThrow();
  });
});

describe("allowed actions per party", () => {
  const base = (status: LoanStatus, extra: Partial<LoanActionState> = {}): LoanActionState => ({
    status,
    lenderHandoverConfirmedAt: null,
    borrowerHandoverConfirmedAt: null,
    lenderReturnConfirmedAt: null,
    borrowerReturnConfirmedAt: null,
    ...extra,
  });

  it("requested: lender decides, borrower can withdraw", () => {
    expect(allowedActions(base("REQUESTED"), "LENDER")).toEqual(["APPROVE", "REJECT"]);
    expect(allowedActions(base("REQUESTED"), "BORROWER")).toEqual(["CANCEL"]);
  });

  it("approved: both confirm handover once, either can cancel", () => {
    expect(allowedActions(base("APPROVED"), "BORROWER")).toEqual(["CONFIRM_HANDOVER", "CANCEL"]);
    expect(allowedActions(base("APPROVED", { lenderHandoverConfirmedAt: new Date() }), "LENDER")).toEqual(["CANCEL"]);
  });

  it("handed over / overdue: confirm return once, or dispute", () => {
    for (const s of ["HANDED_OVER", "OVERDUE"] as const) {
      expect(allowedActions(base(s), "LENDER")).toEqual(["CONFIRM_RETURN", "DISPUTE"]);
      expect(allowedActions(base(s, { borrowerReturnConfirmedAt: new Date() }), "BORROWER")).toEqual(["DISPUTE"]);
    }
  });

  it("returned: only the lender acts (accept or report damage)", () => {
    expect(allowedActions(base("RETURNED"), "LENDER")).toEqual(["COMPLETE", "DISPUTE"]);
    expect(allowedActions(base("RETURNED"), "BORROWER")).toEqual([]);
  });

  it("nobody can act on final or disputed loans, and strangers never can", () => {
    for (const s of ["REJECTED", "CANCELLED", "COMPLETED", "DISPUTED"] as const) {
      expect(allowedActions(base(s), "LENDER")).toEqual([]);
      expect(allowedActions(base(s), "BORROWER")).toEqual([]);
    }
    expect(allowedActions(base("REQUESTED"), null)).toEqual([]);
  });
});
