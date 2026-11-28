import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { api, qs } from "../api/client";
import type { Loan, Paged } from "../api/types";
import { dateRange, Empty, ErrorAlert, LoanStatusBadge, Pagination, Spinner } from "../components/ui";

type Role = "BORROWER" | "LENDER";
type Scope = "active" | "past";

export default function Loans() {
  const [params, setParams] = useSearchParams();
  const role: Role = params.get("role") === "LENDER" ? "LENDER" : "BORROWER";
  const scope: Scope = params.get("scope") === "past" ? "past" : "active";
  const page = Number(params.get("page") ?? "1") || 1;

  const query = qs({ role, scope, page, pageSize: 20 });
  const { data, isLoading, error } = useQuery({
    queryKey: ["loans", query],
    queryFn: () => api.get<Paged & { loans: Loan[] }>(`/api/loans${query}`),
    placeholderData: keepPreviousData,
  });

  const go = (patch: Record<string, string>) => setParams({ role, scope, ...patch }, { replace: true });

  return (
    <>
      <div className="page-head">
        <h1>Loans</h1>
      </div>
      <div className="tabs" role="tablist" aria-label="Role">
        <button role="tab" aria-selected={role === "BORROWER"} className={role === "BORROWER" ? "active" : ""} onClick={() => go({ role: "BORROWER" })}>
          Borrowing
        </button>
        <button role="tab" aria-selected={role === "LENDER"} className={role === "LENDER" ? "active" : ""} onClick={() => go({ role: "LENDER" })}>
          Lending
        </button>
      </div>
      <div className="row" style={{ marginBottom: "1rem" }}>
        <button className={`btn small ${scope === "active" ? "" : "secondary"}`} onClick={() => go({ scope: "active" })}>
          Active
        </button>
        <button className={`btn small ${scope === "past" ? "" : "secondary"}`} onClick={() => go({ scope: "past" })}>
          History
        </button>
      </div>

      <ErrorAlert error={error} />
      {isLoading ? (
        <Spinner />
      ) : !data || data.loans.length === 0 ? (
        <Empty>
          {scope === "active"
            ? role === "BORROWER"
              ? "You're not borrowing anything right now."
              : "No one is borrowing your items right now."
            : "No past loans yet."}
          {role === "BORROWER" && scope === "active" && (
            <p>
              <Link to="/">Browse items</Link>
            </p>
          )}
        </Empty>
      ) : (
        <div className="card">
          <ul className="list">
            {data.loans.map((loan) => {
              const other = role === "BORROWER" ? loan.lender : loan.borrower;
              const needsMe = loan.allowedActions.some((a) => a !== "CANCEL" && a !== "DISPUTE");
              return (
                <li key={loan.id}>
                  {loan.item?.coverPhotoUrl ? (
                    <img className="thumb-sm" src={loan.item.coverPhotoUrl} alt="" />
                  ) : (
                    <div className="thumb-sm" />
                  )}
                  <div className="grow">
                    <Link to={`/loans/${loan.id}`} className="truncate" style={{ display: "block", fontWeight: 600 }}>
                      {loan.item?.title ?? "Removed item"}
                    </Link>
                    <div className="small muted">
                      {dateRange(loan.startDate, loan.endDate)} · {role === "BORROWER" ? "from" : "to"} {other.fullName}
                    </div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <LoanStatusBadge status={loan.status} />
                    {needsMe && (
                      <div className="small" style={{ color: "var(--primary)", marginTop: 4 }}>
                        Action needed
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {data && <Pagination page={data.page} totalPages={data.totalPages} onPage={(p) => go({ page: String(p) })} />}
    </>
  );
}
