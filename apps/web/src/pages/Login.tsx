import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { api, ApiError } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Alert, ErrorAlert, Field } from "../components/ui";

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? "/";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [resent, setResent] = useState(false);

  const unverified = error instanceof ApiError && error.code === "EMAIL_NOT_VERIFIED";

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setResent(false);
    try {
      await login(email, password);
      navigate(from, { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    await api.post("/api/auth/resend-verification", { email }).catch(() => undefined);
    setResent(true);
  }

  return (
    <div className="narrow">
      <div className="card">
        <h1>Log in</h1>
        <p className="muted">Borrow and lend things with other students.</p>
        <ErrorAlert error={error} />
        {unverified && !resent && (
          <p>
            <button className="linklike" onClick={resend}>
              Resend the verification email
            </button>
          </p>
        )}
        {resent && <Alert kind="success">If the account is unverified, a new email is on its way.</Alert>}
        <form onSubmit={onSubmit}>
          <Field label="College email">
            <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>
          <Field label="Password">
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </Field>
          <button className="btn block" disabled={busy}>
            {busy ? "Logging in…" : "Log in"}
          </button>
        </form>
        <hr />
        <div className="row between small">
          <Link to="/forgot-password">Forgot password?</Link>
          <Link to="/signup">Create an account</Link>
        </div>
      </div>
    </div>
  );
}
