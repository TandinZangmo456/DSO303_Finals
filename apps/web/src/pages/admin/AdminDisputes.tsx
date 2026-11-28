import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { api, qs } from "../../api/client";
import type { AdminDisputeRow, Paged } from "../../api/types";
import { dateRange, Empty, ErrorAlert, formatDateTime, Pagination, Spinner } from "../../components/ui";

export const DISPUTE_REASON_LABEL: Record<string, string> = {
  DAMAGED: "Damaged",
  NOT_RETURNED: "Not returned",
  NOT_AS_DESCRIBED: "Not as described",
  OTHER: "Other",
};

export default function AdminDisputes() {
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? "OPEN";
  const page = Number(params.get("page") ?? "1") || 1;

  const query = qs({ status: status === "ALL" ? undefined : status, page, pageSize: 25 });
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin", "disputes", query],
    queryFn: () => api.get<Paged & { disputes: AdminDisputeRow[] }>(`/api/admin/disputes${query}`),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <div className="page-head">
        <h1>Disputes</h1>
      </div>
      <div className="row" style={{ marginBottom: "1rem" }}>
        {["OPEN", "RESOLVED", "ALL"].map((s) => (
          <button key={s} className={`btn small ${status === s ? "" : "secondary"}`} onClick={() => setParams({ status: s })}>
            {s === "OPEN" ? "Open" : s === "RESOLVED" ? "Resolved" : "All"}
          </button>
        ))}
      </div>
      <ErrorAlert error={error} />
      {isLoading ? (
        <Spinner />
      ) : !data || data.disputes.length === 0 ? (
        <Empty>No disputes here. 🎉</Empty>
      ) : (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th>Item</th>
                <th>Reason</th>
                <th>Parties</th>
                <th>Opened</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.disputes.map((d) => (
                <tr key={d.id}>
                  <td>
                    <Link to={`/admin/disputes/${d.id}`}>{d.loan?.item?.title ?? "Loan"}</Link>
                    {d.loan && <div className="small muted">{dateRange(d.loan.startDate, d.loan.endDate)}</div>}
                  </td>
                  <td>{DISPUTE_REASON_LABEL[d.reason]}</td>
                  <td className="small">
                    {d.loan && (
                      <>
                        Lender: {d.loan.lender.fullName}
                        <br />
                        Borrower: {d.loan.borrower.fullName}
                      </>
                    )}
                  </td>
                  <td className="small">
                    {formatDateTime(d.createdAt)}
                    <div className="muted">by {d.openedBy?.fullName ?? "-"}</div>
                  </td>
                  <td>
                    <span className={`badge ${d.status === "OPEN" ? "amber" : "green"}`}>{d.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pagination page={data.page} totalPages={data.totalPages} onPage={(p) => setParams({ status, page: String(p) })} />}
    </>
  );
}
