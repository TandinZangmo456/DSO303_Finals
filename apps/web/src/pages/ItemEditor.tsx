import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { api, ApiError } from "../api/client";
import { useCategories, usePickupLocations } from "../api/hooks";
import type { Item, ItemCondition, Photo } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { Alert, CONDITION_LABEL, ConfirmDialog, ErrorAlert, Field, Spinner } from "../components/ui";

const ACCEPT = "image/jpeg,image/png,image/webp";
// Display hint only; the API enforces MAX_PHOTOS_PER_ITEM. Keep the two in sync.
const MAX_PHOTOS = Number(import.meta.env.VITE_MAX_PHOTOS_PER_ITEM ?? 6) || 6;

interface FormState {
  title: string;
  description: string;
  categoryId: string;
  condition: ItemCondition | "";
  pickupLocationId: string;
  maxLoanDays: string;
}

const EMPTY: FormState = { title: "", description: "", categoryId: "", condition: "", pickupLocationId: "", maxLoanDays: "7" };

export default function ItemEditor() {
  const { id } = useParams();
  const editing = !!id;
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { data: categories } = useCategories();
  const { data: locations } = usePickupLocations();

  const itemQ = useQuery({
    queryKey: ["item", id],
    queryFn: () => api.get<{ item: Item }>(`/api/items/${id}`).then((r) => r.item),
    enabled: editing,
  });

  const [form, setForm] = useState<FormState>(EMPTY);
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(() => {
    const msg = (location.state as { uploadError?: string } | null)?.uploadError;
    return msg ? new Error(`Listing created, but the photo upload failed: ${msg}`) : null;
  });
  const [saved, setSaved] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fe = error instanceof ApiError ? error.fieldErrors : {};

  useEffect(() => {
    const it = itemQ.data;
    if (it) {
      setForm({
        title: it.title,
        description: it.description,
        categoryId: it.category.id,
        condition: it.condition,
        pickupLocationId: it.pickupLocation.id,
        maxLoanDays: String(it.maxLoanDays),
      });
    }
  }, [itemQ.data]);

  const set = (k: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm({ ...form, [k]: e.target.value });

  if (editing && itemQ.isLoading) return <Spinner />;
  if (editing && itemQ.error) return <ErrorAlert error={itemQ.error} />;
  const item = itemQ.data;
  if (item && item.owner.id !== user?.id) return <Alert>You can only edit your own listings.</Alert>;
  if (item?.status === "REMOVED") return <Alert>This listing has been removed and can no longer be edited.</Alert>;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    const body = { ...form, maxLoanDays: Number(form.maxLoanDays) };
    try {
      if (editing) {
        await api.patch<{ item: Item }>(`/api/items/${id}`, body);
        await queryClient.invalidateQueries({ queryKey: ["item", id] });
        setSaved(true);
      } else {
        const { item: created } = await api.post<{ item: Item }>("/api/items", body);
        if (newFiles.length > 0) {
          try {
            await uploadPhotos(created.id, newFiles);
          } catch (err) {
            // The item exists; send the user to the editor to retry the upload.
            navigate(`/items/${created.id}/edit`, { replace: true, state: { uploadError: (err as Error).message } });
            return;
          }
        }
        queryClient.invalidateQueries({ queryKey: ["my-items"] });
        navigate(`/items/${created.id}`, { replace: true });
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(status: "ACTIVE" | "PAUSED") {
    setError(null);
    try {
      await api.patch(`/api/items/${id}`, { status });
      await queryClient.invalidateQueries({ queryKey: ["item", id] });
      queryClient.invalidateQueries({ queryKey: ["my-items"] });
    } catch (err) {
      setError(err);
    }
  }

  return (
    <div className="stack" style={{ maxWidth: 760, margin: "0 auto" }}>
      <div className="page-head">
        <h1>{editing ? "Edit listing" : "List an item"}</h1>
        {item && (
          <Link to={`/items/${item.id}`} className="btn secondary small">
            View listing
          </Link>
        )}
      </div>

      <form className="card" onSubmit={onSubmit}>
        <ErrorAlert error={error} />
        {saved && <Alert kind="success">Changes saved.</Alert>}
        <div className="form-grid">
          <Field label="Title" error={fe.title} className="span-2">
            <input value={form.title} onChange={set("title")} required minLength={3} maxLength={100} />
          </Field>
          <Field label="Description" error={fe.description} className="span-2" hint="Include size, what's included, any quirks.">
            <textarea value={form.description} onChange={set("description")} required minLength={10} maxLength={2000} />
          </Field>
          <Field label="Category" error={fe.categoryId}>
            <select value={form.categoryId} onChange={set("categoryId")} required>
              <option value="">Choose…</option>
              {categories?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Condition" error={fe.condition}>
            <select value={form.condition} onChange={set("condition")} required>
              <option value="">Choose…</option>
              {(Object.keys(CONDITION_LABEL) as ItemCondition[]).map((c) => (
                <option key={c} value={c}>
                  {CONDITION_LABEL[c]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Pickup location" error={fe.pickupLocationId}>
            <select value={form.pickupLocationId} onChange={set("pickupLocationId")} required>
              <option value="">Choose…</option>
              {locations?.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Max loan period (days)" error={fe.maxLoanDays}>
            <input type="number" min={1} max={60} value={form.maxLoanDays} onChange={set("maxLoanDays")} required />
          </Field>
          {!editing && (
            <Field label="Photos (optional)" className="span-2" hint={`JPEG, PNG or WebP, up to ${MAX_PHOTOS}.`}>
              <input
                type="file"
                accept={ACCEPT}
                multiple
                onChange={(e) => setNewFiles(Array.from(e.target.files ?? []).slice(0, MAX_PHOTOS))}
              />
            </Field>
          )}
        </div>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button className="btn" disabled={busy}>
            {busy ? "Saving…" : editing ? "Save changes" : "Publish listing"}
          </button>
        </div>
      </form>

      {item && <PhotoManager item={item} />}

      {item && (
        <div className="card">
          <h3>Availability</h3>
          <p className="muted small">
            Pausing hides the item from search and blocks new requests. Existing approved loans are unaffected.
          </p>
          <div className="row">
            {item.status === "ACTIVE" ? (
              <button className="btn secondary" onClick={() => setStatus("PAUSED")}>
                Pause listing
              </button>
            ) : (
              <button className="btn" onClick={() => setStatus("ACTIVE")}>
                Resume listing
              </button>
            )}
            <button className="btn danger" onClick={() => setConfirmDelete(true)}>
              Remove listing
            </button>
          </div>
        </div>
      )}

      {confirmDelete && item && (
        <ConfirmDialog
          title="Remove this listing?"
          message="This can't be undone. Pending requests for this item will be declined. If a loan is already approved or under way, finish or cancel it first."
          confirmLabel="Remove"
          onClose={() => setConfirmDelete(false)}
          onConfirm={async () => {
            await api.delete(`/api/items/${item.id}`);
            queryClient.invalidateQueries({ queryKey: ["my-items"] });
            navigate("/my-listings", { replace: true });
          }}
        />
      )}
    </div>
  );
}

async function uploadPhotos(itemId: string, files: File[]): Promise<Photo[]> {
  const fd = new FormData();
  for (const f of files) fd.append("photos", f);
  const res = await api.post<{ photos: Photo[] }>(`/api/items/${itemId}/photos`, fd);
  return res.photos;
}

function PhotoManager({ item }: { item: Item }) {
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const photos = item.photos;
  const remaining = MAX_PHOTOS - photos.length;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["item", item.id] });

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await refresh();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  function move(index: number, delta: number) {
    const ids = photos.map((p) => p.id);
    const target = index + delta;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target]!, ids[index]!];
    return run(() => api.put(`/api/items/${item.id}/photos/order`, { photoIds: ids }));
  }

  return (
    <div className="card">
      <div className="row between">
        <h3>Photos</h3>
        <span className="muted small">
          {photos.length}/{MAX_PHOTOS} · first photo is the cover
        </span>
      </div>
      <ErrorAlert error={error} />
      {photos.length === 0 && <p className="muted small">No photos yet. Listings with photos get more requests.</p>}
      <div className="photo-grid">
        {photos.map((p, i) => (
          <figure key={p.id}>
            <img src={p.url} alt={`Photo ${i + 1}`} />
            <div className="tools">
              <button className="btn ghost small" disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label="Move earlier">
                ←
              </button>
              <button
                className="btn ghost small"
                disabled={busy}
                onClick={() => run(() => api.delete(`/api/items/${item.id}/photos/${p.id}`))}
                aria-label="Delete photo"
              >
                🗑
              </button>
              <button
                className="btn ghost small"
                disabled={busy || i === photos.length - 1}
                onClick={() => move(i, 1)}
                aria-label="Move later"
              >
                →
              </button>
            </div>
          </figure>
        ))}
      </div>
      {remaining > 0 && (
        <div style={{ marginTop: "0.75rem" }}>
          <input
            ref={fileInput}
            type="file"
            accept={ACCEPT}
            multiple
            hidden
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []).slice(0, remaining);
              e.target.value = "";
              if (files.length) run(() => uploadPhotos(item.id, files));
            }}
          />
          <button className="btn secondary" disabled={busy} onClick={() => fileInput.current?.click()}>
            {busy ? "Working…" : "Add photos"}
          </button>
        </div>
      )}
    </div>
  );
}
