import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { api, ApiError } from "../api/client";
import type { DisputeReason, LoanAction, LoanDetail as LoanDetailT, Review } from "../api/types";
import {
  Alert,
  dateRange,
  daysBetweenInclusive,
  Dialog,
  ErrorAlert,
  Field,
  formatDateTime,
  LoanStatusBadge,
  PromptDialog,
  Spinner,
  StarInput,
  Stars,
} from "../components/ui";

const DISPUTE_REASONS: Record<DisputeReason, string> = {
  DAMAGED: "Item was damaged",
  NOT_RETURNED: "Item was not returned",
  NOT_AS_DESCRIBED: "Item not as described",
  OTHER: "Something else",
};

const OUTCOME_LABEL: Record<string, string> = {
  IN_FAVOUR_OF_LENDER: "In favour of the lender",
  IN_FAVOUR_OF_BORROWER: "In favour of the borrower",
  SHARED_RESPONSIBILITY: "Shared responsibility",
  DISMISSED: "Dismissed",
};

// The buttons shown come from loan.allowedActions, computed by the server's
// state machine for *this* viewer, so the UI never offers an illegal move.

export default function LoanDetail() {
  const { id = "" } = useParams();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<LoanAction | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const loanQ = useQuery({
    queryKey: ["loan", id],
    queryFn: () => api.get<{ loan: LoanDetailT }>(`/api/loans/${id}`).then((r) => r.loan),
  });

  if (loanQ.isLoading) return <Spinner />;
  if (loanQ.error || !loanQ.data) return <ErrorAlert error={loanQ.error} />;
  const loan = loanQ.data;
  const isLender = loan.myRole === "LENDER";
  const other = isLender ? loan.borrower : loan.lender;
  const c = loan.confirmations;

  async function act(path: string, body?: object) {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/loans/${id}/${path}`, body);
      await queryClient.invalidateQueries({ queryKey: ["loan", id] });
      queryClient.invalidateQueries({ queryKey: ["loans"] });
      queryClient.invalidateQueries({ queryKey: ["booked"] });
    } catch (err) {
      setError(err);
      // Someone else changed the loan meanwhile: show the fresh state.
      if (err instanceof ApiError && err.status === 409) queryClient.invalidateQueries({ queryKey: ["loan", id] });
      throw err;
    } finally {
      setBusy(false);
    }
  }
  const quiet = (p: Promise<unknown>) => p.catch(() => undefined);

  const actions = loan.allowedActions;

  return (
    <div className="two-col">
      <div className="stack">
        <div className="card">
          <div className="row between">
            <h1 style={{ margin: 0 }}>{loan.item ? <Link to={`/items/${loan.item.id}`}>{loan.item.title}</Link> : "Removed item"}</h1>
            <LoanStatusBadge status={loan.status} />
          </div>
          <p className="muted" style={{ marginTop: "0.5rem" }}>
            {dateRange(loan.startDate, loan.endDate)} · {daysBetweenInclusive(loan.startDate, loan.endDate)} days
            {loan.item && <> · pickup at {loan.item.pickupLocation}</>}
          </p>
          <p className="small">
            {isLender ? "Borrower" : "Lender"}: <Link to={`/users/${other.id}`}>{other.fullName}</Link>
          </p>
          {loan.requestMessage && (
            <p className="small">
              <strong>Request message:</strong> {loan.requestMessage}
            </p>
          )}
          {loan.decisionNote && (
            <p className="small">
              <strong>Lender's note:</strong> {loan.decisionNote}
            </p>
          )}
          {loan.cancelReason && (
            <p className="small">
              <strong>Cancellation reason:</strong> {loan.cancelReason}
            </p>
          )}
          {loan.wasOverdue && loan.status !== "OVERDUE" && <p className="small muted">This loan was returned late.</p>}
        </div>

        <StatusHelp loan={loan} />

        {actions.length > 0 && (
          <div className="card">
            <h3>Actions</h3>
            <ErrorAlert error={error} />
            <div className="row">
              {actions.includes("APPROVE") && (
                <button className="btn" disabled={busy} onClick={() => setDialog("APPROVE")}>
                  Approve
                </button>
              )}
              {actions.includes("REJECT") && (
                <button className="btn secondary" disabled={busy} onClick={() => setDialog("REJECT")}>
                  Decline
                </button>
              )}
              {actions.includes("CONFIRM_HANDOVER") && (
                <button className="btn" disabled={busy} onClick={() => quiet(act("confirm-handover"))}>
                  {isLender ? "I handed it over" : "I received it"}
                </button>
              )}
              {actions.includes("CONFIRM_RETURN") && (
                <button className="btn" disabled={busy} onClick={() => quiet(act("confirm-return"))}>
                  {isLender ? "I got it back" : "I returned it"}
                </button>
              )}
              {actions.includes("COMPLETE") && (
                <button className="btn" disabled={busy} onClick={() => quiet(act("complete"))}>
                  Item is fine, complete loan
                </button>
              )}
              {actions.includes("CANCEL") && (
                <button className="btn secondary" disabled={busy} onClick={() => setDialog("CANCEL")}>
                  Cancel {loan.status === "REQUESTED" ? "request" : "loan"}
                </button>
              )}
              {actions.includes("DISPUTE") && (
                <button className="btn danger" disabled={busy} onClick={() => setDialog("DISPUTE")}>
                  Report a problem
                </button>
              )}
            </div>
          </div>
        )}

        {(loan.status === "APPROVED" || loan.status === "HANDED_OVER" || loan.status === "OVERDUE") && (
          <div className="card small">
            <h3>Confirmations</h3>
            <p className="muted">Both of you confirm each step, so neither side can mark it alone.</p>
            <table>
              <tbody>
                <tr>
                  <th>Handover</th>
                  <td>Lender {c.lenderHandoverAt ? "✅" : "⏳"}</td>
                  <td>Borrower {c.borrowerHandoverAt ? "✅" : "⏳"}</td>
                </tr>
                {loan.status !== "APPROVED" && (
                  <tr>
                    <th>Return</th>
                    <td>Lender {c.lenderReturnAt ? "✅" : "⏳"}</td>
                    <td>Borrower {c.borrowerReturnAt ? "✅" : "⏳"}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {loan.dispute && (
          <div className="card">
            <div className="row between">
              <h3 style={{ margin: 0 }}>Dispute</h3>
              <span className={`badge ${loan.dispute.status === "OPEN" ? "amber" : "green"}`}>{loan.dispute.status}</span>
            </div>
            <p className="small" style={{ marginTop: "0.5rem" }}>
              <strong>{DISPUTE_REASONS[loan.dispute.reason]}</strong>, opened by {loan.dispute.openedBy?.fullName ?? "a user"} on{" "}
              {formatDateTime(loan.dispute.createdAt)}
            </p>
            <p style={{ whiteSpace: "pre-wrap" }}>{loan.dispute.description}</p>
            {loan.dispute.status === "OPEN" ? (
              <p className="muted small">An administrator will review this and contact you both.</p>
            ) : (
              <Alert kind="info">
                <strong>Outcome:</strong> {OUTCOME_LABEL[loan.dispute.outcome ?? ""] ?? loan.dispute.outcome}
                <br />
                {loan.dispute.resolution}
              </Alert>
            )}
          </div>
        )}

        <ReviewsSection loanId={loan.id} status={loan.status} />
      </div>

      <div className="card">
        <h3>Timeline</h3>
        <ol className="timeline">
          {loan.history.map((h, i) => (
            <li key={i}>
              <LoanStatusBadge status={h.toStatus} />{" "}
              <span className="small muted">{formatDateTime(h.createdAt)}</span>
              <div className="small">
                {h.actor ? h.actor.fullName : "System"}
                {h.note && <span className="muted">: {h.note}</span>}
              </div>
            </li>
          ))}
        </ol>
      </div>

      {dialog === "APPROVE" && (
        <PromptDialog
          title="Approve request"
          label="Note for the borrower (optional), e.g. when to meet"
          confirmLabel="Approve"
          onClose={() => setDialog(null)}
          onConfirm={(note) => act("approve", { note: note || null })}
        />
      )}
      {dialog === "REJECT" && (
        <PromptDialog
          title="Decline request"
          label="Reason (optional)"
          confirmLabel="Decline"
          danger
          onClose={() => setDialog(null)}
          onConfirm={(reason) => act("reject", { reason: reason || null })}
        />
      )}
      {dialog === "CANCEL" && (
        <PromptDialog
          title={loan.status === "REQUESTED" ? "Cancel request" : "Cancel loan"}
          label="Reason (optional)"
          confirmLabel="Cancel it"
          danger
          onClose={() => setDialog(null)}
          onConfirm={(reason) => act("cancel", { reason: reason || null })}
        />
      )}
      {dialog === "DISPUTE" && (
        <DisputeDialog onClose={() => setDialog(null)} onSubmit={(body) => act("dispute", body)} />
      )}
    </div>
  );
}

function StatusHelp({ loan }: { loan: LoanDetailT }) {
  const lender = loan.myRole === "LENDER";
  const text: Partial<Record<LoanDetailT["status"], string>> = {
    REQUESTED: lender
      ? "Approve to reserve these dates for the borrower. Other overlapping requests will be declined automatically."
      : "Waiting for the lender to respond.",
    APPROVED: "Dates are reserved. Meet at the pickup spot; once you're both there, each confirm the handover.",
    HANDED_OVER: lender ? "The item is with the borrower." : `Please return it by ${loan.endDate}.`,
    OVERDUE: lender
      ? "The return date has passed. If something went wrong you can report a problem."
      : "This loan is overdue. Please return the item as soon as possible.",
    RETURNED: lender
      ? "Check the item. Complete the loan if it's fine, or report damage. It completes automatically after a while."
      : "Returned. Waiting for the lender to check the item.",
    COMPLETED: "All done. Leave a review to help build trust.",
    DISPUTED: "An administrator is reviewing this loan.",
  };
  const t = text[loan.status];
  return t ? <Alert kind={loan.status === "OVERDUE" ? "warning" : "info"}>{t}</Alert> : null;
}

function DisputeDialog({ onClose, onSubmit }: { onClose: () => void; onSubmit: (b: object) => Promise<unknown> }) {
  const [reason, setReason] = useState<DisputeReason>("DAMAGED");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog title="Report a problem" onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await onSubmit({ reason, description: description.trim() });
            onClose();
          } catch (err) {
            setError(err);
          } finally {
            setBusy(false);
          }
        }}
      >
        <ErrorAlert error={error} />
        <Field label="What happened?">
          <select value={reason} onChange={(e) => setReason(e.target.value as DisputeReason)}>
            {(Object.keys(DISPUTE_REASONS) as DisputeReason[]).map((r) => (
              <option key={r} value={r}>
                {DISPUTE_REASONS[r]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Details" hint="At least 10 characters. An administrator will read this.">
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} minLength={10} maxLength={2000} required />
        </Field>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn secondary" onClick={onClose}>
            Back
          </button>
          <button className="btn danger" disabled={busy || description.trim().length < 10}>
            Open dispute
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function ReviewsSection({ loanId, status }: { loanId: string; status: string }) {
  const queryClient = useQueryClient();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const q = useQuery({
    queryKey: ["loan-reviews", loanId, status],
    queryFn: () => api.get<{ reviews: Review[]; myReview: Review | null; canReview: boolean }>(`/api/loans/${loanId}/reviews`),
    enabled: status === "COMPLETED",
  });
  if (status !== "COMPLETED" || !q.data) return null;
  const { reviews, canReview } = q.data;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/loans/${loanId}/reviews`, { rating, comment: comment.trim() });
      await queryClient.invalidateQueries({ queryKey: ["loan-reviews", loanId] });
      queryClient.invalidateQueries({ queryKey: ["trust"] });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <h3>Reviews</h3>
      {reviews.length === 0 && !canReview && <p className="muted small">No reviews yet.</p>}
      {reviews.map((r) => (
        <div key={r.id} style={{ marginBottom: "0.75rem" }}>
          <Stars value={r.rating} /> <span className="small muted">by {r.reviewer.fullName}</span>
          <p className="small" style={{ margin: "0.25rem 0 0" }}>
            {r.comment}
          </p>
        </div>
      ))}
      {canReview && (
        <form onSubmit={submit}>
          <hr />
          <ErrorAlert error={error} />
          <p className="small">
            <strong>How did it go?</strong>
          </p>
          <StarInput value={rating} onChange={setRating} />
          <Field label="Comment">
            <textarea value={comment} onChange={(e) => setComment(e.target.value)} minLength={3} maxLength={500} required />
          </Field>
          <button className="btn" disabled={busy || rating === 0 || comment.trim().length < 3}>
            Submit review
          </button>
        </form>
      )}
    </div>
  );
}
