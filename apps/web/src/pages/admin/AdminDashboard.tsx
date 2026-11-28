import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { api } from "../../api/client";
import type { LoanStatus, ReportSummary } from "../../api/types";
import { ErrorAlert, formatDateTime, LoanStatusBadge, Spinner } from "../../components/ui";

function Stat({ label, value, to }: { label: string; value: number; to?: string }) {
  const body = (
    <>
      <div className="value">{value}</div>
      <div className="label">{label}</div>
    </>
  );
  return to ? (
    <Link to={to} className="stat" style={{ color: "inherit" }}>
      {body}
    </Link>
  ) : (
    <div className="stat">{body}</div>
  );
}

export default function AdminDashboard() {
  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ["admin", "summary"],
    queryFn: () => api.get<{ summary: ReportSummary }>("/api/admin/reports/summary").then((r) => r.summary),
  });

  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorAlert error={error} />;
  const { users, listings, loans } = data;

  return (
    <div className="stack">
      <div className="page-head">
        <h1>Reports</h1>
        <button className="btn secondary small" onClick={() => refetch()} disabled={isFetching}>
          Refresh
        </button>
      </div>
      <p className="muted small">Generated {formatDateTime(data.generatedAt)}</p>

      <h2>Needs attention</h2>
      <div className="stats">
        <Stat label="Open disputes" value={loans.openDisputes} to="/admin/disputes" />
        <Stat label="Overdue loans" value={loans.overdue} />
        <Stat label="Suspended users" value={users.suspended} to="/admin/users?status=SUSPENDED" />
      </div>

      <h2>Users</h2>
      <div className="stats">
        <Stat label="Total" value={users.total} to="/admin/users" />
        <Stat label="Active" value={users.active} />
        <Stat label="Verified" value={users.verified} />
        <Stat label="Admins" value={users.admins} />
        <Stat label="New (30 days)" value={users.newLast30Days} />
      </div>

      <h2>Listings</h2>
      <div className="stats">
        <Stat label="Active" value={listings.active} to="/admin/listings?status=ACTIVE" />
        <Stat label="Paused" value={listings.paused} />
        <Stat label="Removed" value={listings.removed} to="/admin/listings?status=REMOVED" />
        <Stat label="New (30 days)" value={listings.createdLast30Days} />
      </div>

      <h2>Loans</h2>
      <div className="stats">
        <Stat label="Requested (30 days)" value={loans.createdLast30Days} />
        <Stat label="Completed (30 days)" value={loans.completedLast30Days} />
      </div>
      <div className="card">
        <h3>By status</h3>
        <div className="table-wrap">
          <table>
            <tbody>
              {(Object.entries(loans.byStatus) as [LoanStatus, number][]).map(([status, n]) => (
                <tr key={status}>
                  <td>
                    <LoanStatusBadge status={status} />
                  </td>
                  <td style={{ textAlign: "right", fontWeight: 600 }}>{n}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
