import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api, qs } from "../../api/client";
import type { AdminUser, Paged } from "../../api/types";
import { useAuth } from "../../auth/AuthContext";
import { ConfirmDialog, Empty, ErrorAlert, formatDate, Pagination, PromptDialog, Spinner } from "../../components/ui";

export default function AdminUsers() {
  const { user: me } = useAuth();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? "";
  const q = params.get("q") ?? "";
  const page = Number(params.get("page") ?? "1") || 1;
  const [search, setSearch] = useState(q);
  const [suspending, setSuspending] = useState<AdminUser | null>(null);
  const [unsuspending, setUnsuspending] = useState<AdminUser | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      if (search.trim() !== q) setParams(clean({ q: search.trim(), status }), { replace: true });
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const query = qs({ q, status, page, pageSize: 25 });
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin", "users", query],
    queryFn: () => api.get<Paged & { users: AdminUser[] }>(`/api/admin/users${query}`),
    placeholderData: keepPreviousData,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["admin"] });

  return (
    <>
      <div className="page-head">
        <h1>Users</h1>
      </div>
      <div className="row" style={{ marginBottom: "1rem" }}>
        <input
          type="search"
          placeholder="Search name or email"
          aria-label="Search users"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ maxWidth: 320 }}
        />
        <select
          aria-label="Status"
          value={status}
          onChange={(e) => setParams(clean({ q, status: e.target.value }), { replace: true })}
          style={{ maxWidth: 180 }}
        >
          <option value="">All statuses</option>
          <option value="ACTIVE">Active</option>
          <option value="SUSPENDED">Suspended</option>
        </select>
      </div>
      <ErrorAlert error={error} />
      {isLoading ? (
        <Spinner />
      ) : !data || data.users.length === 0 ? (
        <Empty>No users found.</Empty>
      ) : (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
                <th>Joined</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.users.map((u) => (
                <tr key={u.id}>
                  <td>
                    <Link to={`/users/${u.id}`}>{u.fullName}</Link>
                  </td>
                  <td className="small">
                    {u.email}
                    {!u.emailVerified && <span className="badge amber"> unverified</span>}
                  </td>
                  <td>{u.role === "ADMIN" ? <span className="badge blue">Admin</span> : "Student"}</td>
                  <td>
                    {u.status === "SUSPENDED" ? (
                      <span title={u.suspensionReason ?? ""} className="badge red">
                        Suspended
                      </span>
                    ) : (
                      <span className="badge green">Active</span>
                    )}
                    {u.suspensionReason && <div className="small muted">{u.suspensionReason}</div>}
                  </td>
                  <td className="small">{formatDate(u.createdAt)}</td>
                  <td>
                    {u.id !== me?.id &&
                      u.role !== "ADMIN" &&
                      (u.status === "ACTIVE" ? (
                        <button className="btn danger small" onClick={() => setSuspending(u)}>
                          Suspend
                        </button>
                      ) : (
                        <button className="btn secondary small" onClick={() => setUnsuspending(u)}>
                          Unsuspend
                        </button>
                      ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && (
        <Pagination page={data.page} totalPages={data.totalPages} onPage={(p) => setParams(clean({ q, status, page: String(p) }))} />
      )}

      {suspending && (
        <PromptDialog
          title={`Suspend ${suspending.fullName}?`}
          label="Reason (recorded in the audit log). They're signed out and their pending loans are cancelled."
          confirmLabel="Suspend"
          required
          danger
          onClose={() => setSuspending(null)}
          onConfirm={async (reason) => {
            await api.post(`/api/admin/users/${suspending.id}/suspend`, { reason });
            await refresh();
          }}
        />
      )}
      {unsuspending && (
        <ConfirmDialog
          title={`Unsuspend ${unsuspending.fullName}?`}
          message="They will be able to log in and use BorrowBox again."
          confirmLabel="Unsuspend"
          onClose={() => setUnsuspending(null)}
          onConfirm={async () => {
            await api.post(`/api/admin/users/${unsuspending.id}/unsuspend`);
            await refresh();
          }}
        />
      )}
    </>
  );
}

function clean(o: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v));
}
