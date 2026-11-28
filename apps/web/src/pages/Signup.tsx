import { useState } from "react";
import { Link } from "react-router";
import { api, ApiError } from "../api/client";
import { Alert, ErrorAlert, Field } from "../components/ui";

// Display/UX only: the API's ALLOWED_EMAIL_DOMAIN is what actually enforces this.
const ALLOWED_DOMAINS = (import.meta.env.VITE_ALLOWED_EMAIL_DOMAIN ?? "rub.edu.bt")
  .split(",")
  .map((d: string) => d.trim().toLowerCase())
  .filter(Boolean);

function domainOk(email: string): boolean {
  const domain = email.trim().toLowerCase().split("@").pop() ?? "";
  return ALLOWED_DOMAINS.includes(domain);
}

export default function Signup() {
  const [form, setForm] = useState({ fullName: "", email: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState<string | null>(null);
  const fe = error instanceof ApiError ? error.fieldErrors : {};

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  const showDomainError = form.email.includes("@") && !domainOk(form.email);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!domainOk(form.email)) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ message: string }>("/api/auth/signup", form);
      setDone(res.message);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="narrow">
        <div className="card">
          <h1>Check your inbox</h1>
          <Alert kind="success">{done}</Alert>
          <p className="muted">
            We sent a verification link to <strong>{form.email}</strong>. Open it to activate your account.
          </p>
          <Link to="/login" className="btn block">
            Go to login
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="narrow">
      <div className="card">
        <h1>Create your account</h1>
        <p className="muted">
          Only students with a {ALLOWED_DOMAINS.map((d: string) => `@${d}`).join(" or ")} email address can join.
        </p>
        <ErrorAlert error={error} />
        <form onSubmit={onSubmit}>
          <Field label="Full name" error={fe.fullName}>
            <input autoComplete="name" value={form.fullName} onChange={set("fullName")} required minLength={2} maxLength={100} />
          </Field>
          <Field
            label="College email"
            error={showDomainError ? `Use your @${ALLOWED_DOMAINS[0]} address` : fe.email}
            hint={`e.g. 0223xxxx.cst@${ALLOWED_DOMAINS[0]}`}
          >
            <input
              type="email"
              autoComplete="email"
              placeholder={`you@${ALLOWED_DOMAINS[0]}`}
              value={form.email}
              onChange={set("email")}
              required
            />
          </Field>
          <Field label="Password" error={fe.password} hint="At least 8 characters, with a letter and a number.">
            <input
              type="password"
              autoComplete="new-password"
              value={form.password}
              onChange={set("password")}
              required
              minLength={8}
              maxLength={128}
            />
          </Field>
          <button className="btn block" disabled={busy || showDomainError}>
            {busy ? "Creating…" : "Sign up"}
          </button>
        </form>
        <hr />
        <p className="small center">
          Already have an account? <Link to="/login">Log in</Link>
        </p>
      </div>
    </div>
  );
}
