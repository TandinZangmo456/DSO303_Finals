import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { api, ApiError } from "../../api/client";
import type { AdminDispute, DisputeOutcome } from "../../api/types";
import { Alert, dateRange, ErrorAlert, Field, formatDateTime, LoanStatusBadge, Spinner } from "../../components/ui";
import { DISPUTE_REASON_LABEL } from "./AdminDisputes";

const OUTCOMES: Record<DisputeOutcome, [string, string]> = {
  IN_FAVOUR_OF_LENDER: ["In favour of the lender", "Loan is marked completed."],
  IN_FAVOUR_OF_BORROWER: ["In favour of the borrower", "Loan is marked completed."],
  SHARED_RESPONSIBILITY: ["Shared responsibility", "Loan is marked completed."],
  DISMISSED: ["Dismissed", "Loan goes back to the state it was in before the dispute."],
};

export default function AdminDisputeDetail() {
  const { id = "" } = useParams();
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin", "dispute", id],
    queryFn: () => api.get<{ dispute: AdminDispute }>(`/api/admin/disputes/${id}`).then((r) => r.dispute),
  });

  const [note, setNote] = useState("");
  const [outcome, setOutcome] = useState<DisputeOutcome | "">("");
  const [resolution, setResolution] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  const fe = actionError instanceof ApiError ? actionError.fieldErrors : {};

  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorAlert error={error} />;
  const d = data;
  const loan = d.loan;

  async function post(path: string, body: object, after: () => void) {
    setBusy(true);
    setActionError(null);
    try {
      await api.post(`/api/admin/disputes/${id}/${path}`, body);
      after();
      await queryClient.invalidateQueries({ queryKey: ["admin"] });
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="two-col">
      <div className="stack">
        <div className="card">
          <div className="row between">
            <h1 style={{ margin: 0 }}>Dispute: {DISPUTE_REASON_LABEL[d.reason]}</h1>
            <span className={`badge ${d.status === "OPEN" ? "amber" : "green"}`}>{d.status}</span>
          </div>
          <p className="small muted" style={{ marginTop: "0.5rem" }}>
            Opened by {d.openedBy?.fullName ?? "-"} on {formatDateTime(d.createdAt)}
          </p>
          <p style={{ whiteSpace: "pre-wrap" }}>{d.description}</p>
        </div>

        <div className="card small">
          <h3>Loan</h3>
          <p>
            <strong>{loan.item?.title ?? "Removed item"}</strong> · {dateRange(loan.startDate, loan.endDate)}
          </p>
          <p>
            Lender: <Link to={`/users/${loan.lender.id}`}>{loan.lender.fullName}</Link>
            <br />
            Borrower: <Link to={`/users/${loan.borrower.id}`}>{loan.borrower.fullName}</Link>
          </p>
          <p>
            Current status: <LoanStatusBadge status={loan.status} /> · before dispute: <LoanStatusBadge status={d.statusBeforeDispute} />
          </p>
          {loan.wasOverdue && <p className="muted">The loan went overdue at some point.</p>}
          {loan.requestMessage && <p className="muted">Request message: {loan.requestMessage}</p>}
        </div>

        {d.status === "RESOLVED" ? (
          <div className="card">
            <h3>Resolution</h3>
            <Alert kind="success">
              <strong>{d.outcome ? OUTCOMES[d.outcome][0] : ""}</strong>
              {d.resolvedBy && ` by ${d.resolvedBy.fullName}`}
              {d.resolvedAt && ` on ${formatDateTime(d.resolvedAt)}`}
            </Alert>
            <p style={{ whiteSpace: "pre-wrap" }}>{d.resolution}</p>
          </div>
        ) : (
          <form
            className="card"
            onSubmit={(e) => {
              e.preventDefault();
              post("resolve", { outcome, resolution: resolution.trim() }, () => setResolution(""));
            }}
          >
            <h3>Resolve</h3>
            <ErrorAlert error={actionError} />
            <Field label="Outcome" error={fe.outcome} hint={outcome ? OUTCOMES[outcome][1] : undefined}>
              <select value={outcome} onChange={(e) => setOutcome(e.target.value as DisputeOutcome)} required>
                <option value="">Choose…</option>
                {(Object.keys(OUTCOMES) as DisputeOutcome[]).map((o) => (
                  <option key={o} value={o}>
                    {OUTCOMES[o][0]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Decision (sent to both parties)" error={fe.resolution}>
              <textarea value={resolution} onChange={(e) => setResolution(e.target.value)} minLength={5} maxLength={2000} required />
            </Field>
            <button className="btn" disabled={busy || !outcome || resolution.trim().length < 5}>
              Resolve dispute
            </button>
          </form>
        )}
      </div>

      <div className="card">
        <h3>Internal notes</h3>
        <p className="muted small">Visible to admins only.</p>
        {d.notes.length === 0 && <p className="muted small">No notes yet.</p>}
        <ul className="list">
          {d.notes.map((n) => (
            <li key={n.id} style={{ display: "block" }}>
              <div className="small muted">
                {n.author?.fullName ?? "Admin"} · {formatDateTime(n.createdAt)}
              </div>
              <div style={{ whiteSpace: "pre-wrap" }}>{n.body}</div>
            </li>
          ))}
        </ul>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            post("notes", { body: note.trim() }, () => setNote(""));
          }}
        >
          <Field label="Add note">
            <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} required />
          </Field>
          <button className="btn secondary" disabled={busy || !note.trim()}>
            Add note
          </button>
        </form>
      </div>
    </div>
  );
}
