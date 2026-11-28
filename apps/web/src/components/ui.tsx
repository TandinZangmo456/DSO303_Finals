import { useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError } from "../api/client";
import type { ItemCondition, LoanStatus } from "../api/types";

export function Spinner() {
  return <div className="spinner" role="status" aria-label="Loading" />;
}

export function Alert({ kind = "error", children }: { kind?: "error" | "success" | "info" | "warning"; children: ReactNode }) {
  return (
    <div className={`alert ${kind}`} role={kind === "error" ? "alert" : "status"}>
      {children}
    </div>
  );
}

export function ErrorAlert({ error }: { error: unknown }) {
  if (!error) return null;
  const message = error instanceof ApiError ? error.message : error instanceof Error ? error.message : "Something went wrong";
  return <Alert>{message}</Alert>;
}

export function Field({
  label,
  error,
  hint,
  children,
  className,
}: {
  label: string;
  error?: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`field ${className ?? ""}`}>
      <label>
        {label}
        {children}
      </label>
      {hint && !error && <span className="hint">{hint}</span>}
      {error && <span className="error">{error}</span>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Pagination({ page, totalPages, onPage }: { page: number; totalPages: number; onPage: (p: number) => void }) {
  if (totalPages <= 1) return null;
  return (
    <nav className="pagination" aria-label="Pagination">
      <button className="btn secondary small" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        ← Prev
      </button>
      <span className="muted small">
        Page {page} of {totalPages}
      </span>
      <button className="btn secondary small" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>
        Next →
      </button>
    </nav>
  );
}

const STATUS_LABEL: Record<LoanStatus, [string, string]> = {
  REQUESTED: ["Requested", "blue"],
  APPROVED: ["Approved", "blue"],
  REJECTED: ["Declined", ""],
  CANCELLED: ["Cancelled", ""],
  HANDED_OVER: ["On loan", "green"],
  RETURNED: ["Returned", "green"],
  COMPLETED: ["Completed", "green"],
  OVERDUE: ["Overdue", "red"],
  DISPUTED: ["Disputed", "amber"],
};

export function LoanStatusBadge({ status }: { status: LoanStatus }) {
  const [label, color] = STATUS_LABEL[status];
  return <span className={`badge ${color}`}>{label}</span>;
}

export const CONDITION_LABEL: Record<ItemCondition, string> = {
  NEW: "New",
  LIKE_NEW: "Like new",
  GOOD: "Good",
  FAIR: "Fair",
  WORN: "Worn",
};

export function Stars({ value, count }: { value: number | null; count?: number }) {
  if (value === null) return <span className="muted small">No ratings yet</span>;
  const full = Math.round(value);
  return (
    <span>
      <span className="stars" aria-label={`${value} out of 5`}>
        {"★".repeat(full)}
        {"☆".repeat(5 - full)}
      </span>{" "}
      <strong>{value.toFixed(1)}</strong>
      {count !== undefined && <span className="muted small"> ({count})</span>}
    </span>
  );
}

export function StarInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <div className="star-input" role="radiogroup" aria-label="Rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} star${n > 1 ? "s" : ""}`}
          className={n <= value ? "on" : ""}
          onClick={() => onChange(n)}
        >
          ★
        </button>
      ))}
    </div>
  );
}

/** Small modal dialog with focus on open and Escape to close. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("textarea, input, select, button")?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** Asks for an optional/required text before running an action. */
export function PromptDialog({
  title,
  label,
  confirmLabel,
  required = false,
  danger = false,
  onConfirm,
  onClose,
}: {
  title: string;
  label: string;
  confirmLabel: string;
  required?: boolean;
  danger?: boolean;
  onConfirm: (text: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog title={title} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await onConfirm(text.trim());
            onClose();
          } catch (err) {
            setError(err);
          } finally {
            setBusy(false);
          }
        }}
      >
        <ErrorAlert error={error} />
        <Field label={label}>
          <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={500} required={required} />
        </Field>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn secondary" onClick={onClose}>
            Back
          </button>
          <button className={`btn ${danger ? "danger" : ""}`} disabled={busy || (required && !text.trim())}>
            {confirmLabel}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Yes/no confirmation before a destructive action. */
export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => Promise<unknown>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog title={title} onClose={onClose}>
      <ErrorAlert error={error} />
      <p>{message}</p>
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <button type="button" className="btn secondary" onClick={onClose}>
          Back
        </button>
        <button
          className="btn danger"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await onConfirm();
              onClose();
            } catch (err) {
              setError(err);
              setBusy(false);
            }
          }}
        >
          {confirmLabel}
        </button>
      </div>
    </Dialog>
  );
}

// ── formatting helpers ──

export function formatDate(ymd: string): string {
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${ymd.slice(0, 10)}T00:00:00Z`),
  );
}

export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
}

export function dateRange(start: string, end: string): string {
  return start === end ? formatDate(start) : `${formatDate(start)} – ${formatDate(end)}`;
}

/** Local "today" as YYYY-MM-DD (for date input minimums). */
export function todayYmd(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function daysBetweenInclusive(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
}
