import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, ApiError } from "../../api/client";
import { ErrorAlert, Field, Spinner } from "../../components/ui";

interface Row {
  id: string;
  name: string;
  slug?: string;
  description: string | null;
  isActive: boolean;
  sortOrder: number;
}

// Categories and pickup locations are never deleted (existing items point at
// them); admins deactivate them instead, which hides them from new listings.

export default function AdminCatalog() {
  return (
    <div className="stack">
      <h1>Categories & pickup locations</h1>
      <CatalogTable kind="categories" title="Categories" />
      <CatalogTable kind="pickup-locations" title="Pickup locations" />
    </div>
  );
}

function slugify(s: string) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

function CatalogTable({ kind, title }: { kind: "categories" | "pickup-locations"; title: string }) {
  const queryClient = useQueryClient();
  const isCategory = kind === "categories";
  const key = isCategory ? "categories" : "pickupLocations";
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin", kind],
    queryFn: () => api.get<Record<string, Row[]>>(`/api/admin/${kind}`).then((r) => r[key] ?? []),
  });

  const [form, setForm] = useState({ name: "", slug: "", description: "" });
  const [editing, setEditing] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<unknown>(null);
  const fe = formError instanceof ApiError ? formError.fieldErrors : {};

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["admin", kind] });
    // The public dropdowns are cached separately.
    queryClient.invalidateQueries({ queryKey: [kind] });
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    const body: Record<string, unknown> = { name: form.name, description: form.description };
    if (isCategory) body.slug = form.slug || slugify(form.name);
    try {
      if (editing) await api.patch(`/api/admin/${kind}/${editing.id}`, body);
      else await api.post(`/api/admin/${kind}`, body);
      setForm({ name: "", slug: "", description: "" });
      setEditing(null);
      await refresh();
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  }

  async function toggle(row: Row) {
    try {
      await api.patch(`/api/admin/${kind}/${row.id}`, { isActive: !row.isActive });
      await refresh();
    } catch (err) {
      setFormError(err);
    }
  }

  function startEdit(row: Row) {
    setEditing(row);
    setFormError(null);
    setForm({ name: row.name, slug: row.slug ?? "", description: row.description ?? "" });
  }

  return (
    <div className="card">
      <h2>{title}</h2>
      <ErrorAlert error={error} />
      {isLoading ? (
        <Spinner />
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                {isCategory && <th>Slug</th>}
                <th>Description</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data?.map((r) => (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  {isCategory && <td className="small muted">{r.slug}</td>}
                  <td className="small">{r.description}</td>
                  <td>{r.isActive ? <span className="badge green">Active</span> : <span className="badge">Hidden</span>}</td>
                  <td>
                    <div className="row" style={{ flexWrap: "nowrap" }}>
                      <button className="btn ghost small" onClick={() => startEdit(r)}>
                        Edit
                      </button>
                      <button className="btn secondary small" onClick={() => toggle(r)}>
                        {r.isActive ? "Deactivate" : "Activate"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <form onSubmit={save} style={{ marginTop: "1rem" }}>
        <h3>{editing ? `Edit "${editing.name}"` : `Add ${isCategory ? "category" : "pickup location"}`}</h3>
        <ErrorAlert error={formError} />
        <div className="form-grid">
          <Field label="Name" error={fe.name}>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required minLength={2} maxLength={80} />
          </Field>
          {isCategory ? (
            <Field label="Slug" error={fe.slug} hint="Leave empty to generate from the name.">
              <input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} maxLength={60} />
            </Field>
          ) : (
            <span />
          )}
          <Field label="Description (optional)" error={fe.description} className="span-2">
            <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={200} />
          </Field>
        </div>
        <div className="row">
          <button className="btn" disabled={busy}>
            {editing ? "Save" : "Add"}
          </button>
          {editing && (
            <button
              type="button"
              className="btn secondary"
              onClick={() => {
                setEditing(null);
                setForm({ name: "", slug: "", description: "" });
              }}
            >
              Cancel
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
