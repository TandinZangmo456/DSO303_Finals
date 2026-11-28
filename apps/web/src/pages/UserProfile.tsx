import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";
import { api } from "../api/client";
import type { Paged, Review, TrustProfile } from "../api/types";
import { Empty, ErrorAlert, formatDate, Pagination, Spinner, Stars } from "../components/ui";

export default function UserProfile() {
  const { id = "" } = useParams();
  const [page, setPage] = useState(1);

  const trustQ = useQuery({
    queryKey: ["trust", id],
    queryFn: () => api.get<{ trust: TrustProfile }>(`/api/users/${id}/trust`).then((r) => r.trust),
  });
  const reviewsQ = useQuery({
    queryKey: ["user-reviews", id, page],
    queryFn: () => api.get<Paged & { reviews: Review[] }>(`/api/users/${id}/reviews?page=${page}&pageSize=10`),
    placeholderData: keepPreviousData,
  });

  if (trustQ.isLoading) return <Spinner />;
  if (trustQ.error || !trustQ.data) return <ErrorAlert error={trustQ.error} />;
  const t = trustQ.data;

  return (
    <div className="stack" style={{ maxWidth: 820, margin: "0 auto" }}>
      <div className="card">
        <h1>{t.fullName}</h1>
        <p className="muted small">Member since {formatDate(t.memberSince)}</p>
        {t.bio && <p style={{ whiteSpace: "pre-wrap" }}>{t.bio}</p>}
        <Stars value={t.averageRating} count={t.ratingCount} />
      </div>

      <div className="stats">
        <div className="stat">
          <div className="value">{t.completedLoans}</div>
          <div className="label">Completed loans</div>
        </div>
        <div className="stat">
          <div className="value">{t.onTimeReturnRate === null ? "-" : `${Math.round(t.onTimeReturnRate * 100)}%`}</div>
          <div className="label">On-time returns{t.returnsAsBorrower ? ` (of ${t.returnsAsBorrower})` : ""}</div>
        </div>
        <div className="stat">
          <div className="value">{t.ratingAsLender?.toFixed(1) ?? "-"}</div>
          <div className="label">As lender · {t.completedAsLender} loans</div>
        </div>
        <div className="stat">
          <div className="value">{t.ratingAsBorrower?.toFixed(1) ?? "-"}</div>
          <div className="label">As borrower · {t.completedAsBorrower} loans</div>
        </div>
      </div>

      <div className="card">
        <h2>Reviews</h2>
        {reviewsQ.data && reviewsQ.data.reviews.length > 0 ? (
          <ul className="list">
            {reviewsQ.data.reviews.map((r) => (
              <li key={r.id} style={{ display: "block" }}>
                <div className="row between">
                  <Stars value={r.rating} />
                  <span className="small muted">{formatDate(r.createdAt)}</span>
                </div>
                <p style={{ margin: "0.3rem 0" }}>{r.comment}</p>
                <span className="small muted">
                  {r.reviewer.fullName}, as {r.reviewerRole === "LENDER" ? "lender" : "borrower"}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>No reviews yet.</Empty>
        )}
        {reviewsQ.data && <Pagination page={reviewsQ.data.page} totalPages={reviewsQ.data.totalPages} onPage={setPage} />}
      </div>
    </div>
  );
}
