import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api, qs } from "../../api/client";
import type { ItemSummary, Paged } from "../../api/types";
import { Empty, ErrorAlert, formatDate, Pagination, PromptDialog, Spinner } from "../../components/ui";

export default function AdminListings() {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? "";
  const q = params.get("q") ?? "";
  const page = Number(params.get("page") ?? "1") || 1;
  const [search, setSearch] = useState(q);
  const [removing, setRemoving] = useState<ItemSummary | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      if (search.trim() !== q) setParams(clean({ q: search.trim(), status }), { replace: true });
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const query = qs({ q, status, page, pageSize: 25 });
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin", "items", query],
    queryFn: () => api.get<Paged & { items: ItemSummary[] }>(`/api/admin/items${query}`),
    placeholderData: keepPreviousData,
  });

  const badge = (s: string) => (s === "ACTIVE" ? "green" : s === "PAUSED" ? "amber" : "red");

  return (
    <>
      <div className="page-head">
        <h1>Listings</h1>
      </div>
      <div className="row" style={{ marginBottom: "1rem" }}>
        <input
          type="search"
          placeholder="Search title"
          aria-label="Search listings"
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
          <option value="PAUSED">Paused</option>
          <option value="REMOVED">Removed</option>
        </select>
      </div>
      <ErrorAlert error={error} />
      {isLoading ? (
        <Spinner />
      ) : !data || data.items.length === 0 ? (
        <Empty>No listings found.</Empty>
      ) : (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th>Item</th>
                <th>Owner</th>
                <th>Category</th>
                <th>Status</th>
                <th>Listed</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.items.map((i) => (
                <tr key={i.id}>
                  <td>
                    <Link to={`/items/${i.id}`}>{i.title}</Link>
                  </td>
                  <td>
                    <Link to={`/users/${i.owner.id}`}>{i.owner.fullName}</Link>
                  </td>
                  <td className="small">{i.category.name}</td>
                  <td>
                    <span className={`badge ${badge(i.status)}`}>{i.status}</span>
                    {i.removalReason && <div className="small muted">{i.removalReason}</div>}
                  </td>
                  <td className="small">{formatDate(i.createdAt)}</td>
                  <td>
                    {i.status !== "REMOVED" && (
                      <button className="btn danger small" onClick={() => setRemoving(i)}>
                        Remove
                      </button>
                    )}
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

      {removing && (
        <PromptDialog
          title={`Remove "${removing.title}"?`}
          label="Reason (shown to the owner and recorded in the audit log). Pending and approved loans will be cancelled."
          confirmLabel="Remove listing"
          required
          danger
          onClose={() => setRemoving(null)}
          onConfirm={async (reason) => {
            await api.post(`/api/admin/items/${removing.id}/remove`, { reason });
            await queryClient.invalidateQueries({ queryKey: ["admin"] });
          }}
        />
      )}
    </>
  );
}

function clean(o: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v));
}
