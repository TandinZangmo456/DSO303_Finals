import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api, ApiError } from "../api/client";
import type { Item, Loan, TrustProfile } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import {
  Alert,
  CONDITION_LABEL,
  dateRange,
  daysBetweenInclusive,
  ErrorAlert,
  Field,
  Spinner,
  Stars,
  todayYmd,
} from "../components/ui";

interface Range {
  startDate: string;
  endDate: string;
}

export default function ItemDetail() {
  const { id = "" } = useParams();
  const { user } = useAuth();

  const itemQ = useQuery({
    queryKey: ["item", id],
    queryFn: () => api.get<{ item: Item }>(`/api/items/${id}`).then((r) => r.item),
  });
  const bookedQ = useQuery({
    queryKey: ["booked", id],
    queryFn: () => api.get<{ bookedDates: Range[] }>(`/api/items/${id}/booked-dates`).then((r) => r.bookedDates),
  });
  const ownerId = itemQ.data?.owner.id;
  const trustQ = useQuery({
    queryKey: ["trust", ownerId],
    queryFn: () => api.get<{ trust: TrustProfile }>(`/api/users/${ownerId}/trust`).then((r) => r.trust),
    enabled: !!ownerId,
  });

  if (itemQ.isLoading) return <Spinner />;
  if (itemQ.error || !itemQ.data) return <ErrorAlert error={itemQ.error ?? new Error("Item not found")} />;
  const item = itemQ.data;
  const isOwner = item.owner.id === user?.id;

  return (
    <div className="two-col">
      <div className="stack">
        <Gallery item={item} />
        <div className="card">
          <h1>{item.title}</h1>
          <div className="row small" style={{ marginBottom: "0.75rem" }}>
            <span className="badge">{item.category.name}</span>
            <span className="badge blue">{CONDITION_LABEL[item.condition]}</span>
            {item.status !== "ACTIVE" && <span className="badge amber">{item.status === "PAUSED" ? "Paused" : "Removed"}</span>}
          </div>
          <p style={{ whiteSpace: "pre-wrap" }}>{item.description}</p>
          <hr />
          <p className="small">
            <strong>Pickup:</strong> {item.pickupLocation.name}
            {item.pickupLocation.description && <span className="muted"> · {item.pickupLocation.description}</span>}
          </p>
          <p className="small">
            <strong>Longest loan:</strong> {item.maxLoanDays} day{item.maxLoanDays > 1 ? "s" : ""}
          </p>
        </div>
      </div>

      <div className="stack">
        <div className="card">
          <h3>Lender</h3>
          <p>
            <Link to={`/users/${item.owner.id}`}>{item.owner.fullName}</Link>
          </p>
          {trustQ.data && (
            <p className="small">
              <Stars value={trustQ.data.averageRating} count={trustQ.data.ratingCount} />
              <br />
              <span className="muted">{trustQ.data.completedLoans} completed loans</span>
            </p>
          )}
        </div>

        <div className="card">
          <h3>Booked dates</h3>
          {bookedQ.data && bookedQ.data.length > 0 ? (
            <ul className="small" style={{ paddingLeft: "1.1rem", margin: 0 }}>
              {bookedQ.data.map((r) => (
                <li key={r.startDate}>{dateRange(r.startDate, r.endDate)}</li>
              ))}
            </ul>
          ) : (
            <p className="muted small">No upcoming bookings: it's free.</p>
          )}
        </div>

        {isOwner ? (
          <div className="card">
            <h3>This is your listing</h3>
            <p className="muted small">Borrow requests appear under Loans → Lending.</p>
            <div className="row">
              <Link className="btn" to={`/items/${item.id}/edit`}>
                Edit listing
              </Link>
              <Link className="btn secondary" to="/loans?role=LENDER">
                View requests
              </Link>
            </div>
          </div>
        ) : item.status === "ACTIVE" ? (
          <RequestForm item={item} booked={bookedQ.data ?? []} />
        ) : (
          <Alert kind="info">This item isn't available for borrowing right now.</Alert>
        )}
      </div>
    </div>
  );
}

function Gallery({ item }: { item: Item }) {
  const [index, setIndex] = useState(0);
  const photos = item.photos;
  const current = photos[Math.min(index, photos.length - 1)];
  return (
    <div className="gallery">
      <div className="main">
        {current ? <img src={current.url} alt={item.title} /> : <span className="muted">No photos</span>}
      </div>
      {photos.length > 1 && (
        <div className="thumbs">
          {photos.map((p, i) => (
            <button
              key={p.id}
              className={i === index ? "active" : ""}
              onClick={() => setIndex(i)}
              aria-label={`Photo ${i + 1}`}
            >
              <img src={p.url} alt="" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function RequestForm({ item, booked }: { item: Item; booked: Range[] }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [startDate, setStart] = useState("");
  const [endDate, setEnd] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const days = startDate && endDate && endDate >= startDate ? daysBetweenInclusive(startDate, endDate) : 0;
  const tooLong = days > item.maxLoanDays;
  // Client-side hint only: the database exclusion constraint is the real guard.
  const clash = days > 0 && booked.some((r) => startDate <= r.endDate && endDate >= r.startDate);
  const fe = error instanceof ApiError ? error.fieldErrors : {};

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { loan } = await api.post<{ loan: Loan }>("/api/loans", {
        itemId: item.id,
        startDate,
        endDate,
        message: message.trim() || null,
      });
      await queryClient.invalidateQueries({ queryKey: ["loans"] });
      navigate(`/loans/${loan.id}`);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={onSubmit}>
      <h3>Request to borrow</h3>
      <ErrorAlert error={error} />
      <div className="form-grid">
        <Field label="From" error={fe.startDate}>
          <input type="date" min={todayYmd()} value={startDate} onChange={(e) => setStart(e.target.value)} required />
        </Field>
        <Field label="Until (inclusive)" error={fe.endDate}>
          <input type="date" min={startDate || todayYmd()} value={endDate} onChange={(e) => setEnd(e.target.value)} required />
        </Field>
      </div>
      {days > 0 && (
        <p className={`small ${tooLong ? "" : "muted"}`} style={tooLong ? { color: "var(--danger)" } : undefined}>
          {days} day{days > 1 ? "s" : ""}
          {tooLong && ` (the lender allows at most ${item.maxLoanDays})`}
        </p>
      )}
      {clash && <Alert kind="warning">Those dates overlap an existing booking.</Alert>}
      <Field label="Message to the lender (optional)" error={fe.message}>
        <textarea value={message} onChange={(e) => setMessage(e.target.value)} maxLength={500} placeholder="What do you need it for?" />
      </Field>
      <button className="btn block" disabled={busy || !days || tooLong || clash}>
        {busy ? "Sending…" : "Send request"}
      </button>
    </form>
  );
}
