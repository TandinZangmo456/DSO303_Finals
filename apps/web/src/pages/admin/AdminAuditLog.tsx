import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../api/client";
import type { AuditEntry, Paged } from "../../api/types";
import { Empty, ErrorAlert, formatDateTime, Pagination, Spinner } from "../../components/ui";

export default function AdminAuditLog() {
  const [page, setPage] = useState(1);
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin", "audit", page],
    queryFn: () => api.get<Paged & { entries: AuditEntry[] }>(`/api/admin/audit-log?page=${page}&pageSize=50`),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <div className="page-head">
        <h1>Audit log</h1>
      </div>
      <p className="muted small">Every admin action is recorded here and can't be edited.</p>
      <ErrorAlert error={error} />
      {isLoading ? (
        <Spinner />
      ) : !data || data.entries.length === 0 ? (
        <Empty>No admin actions yet.</Empty>
      ) : (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>Admin</th>
                <th>Action</th>
                <th>Target</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {data.entries.map((e) => (
                <tr key={e.id}>
                  <td className="small">{formatDateTime(e.createdAt)}</td>
                  <td>{e.admin?.fullName ?? "-"}</td>
                  <td>
                    <code>{e.action}</code>
                  </td>
                  <td className="small">
                    {e.targetType}
                    {e.targetId && <div className="muted truncate" style={{ maxWidth: 140 }}>{e.targetId}</div>}
                  </td>
                  <td className="small muted">
                    {e.details ? <code style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{JSON.stringify(e.details)}</code> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pagination page={data.page} totalPages={data.totalPages} onPage={setPage} />}
    </>
  );
}
