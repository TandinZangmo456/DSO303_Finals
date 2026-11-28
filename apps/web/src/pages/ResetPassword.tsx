import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api, ApiError } from "../api/client";
import { Alert, ErrorAlert, Field } from "../components/ui";

export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState(false);
  const fe = error instanceof ApiError ? error.fieldErrors : {};

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (password !== confirm) {
      setError(new Error("Passwords don't match"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.post("/api/auth/reset-password", { token, password });
      setDone(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="narrow">
      <div className="card">
        <h1>Choose a new password</h1>
        {!token && <Alert>This link is missing its token. Request a new one.</Alert>}
        {done ? (
          <>
            <Alert kind="success">Password updated. All other sessions were signed out.</Alert>
            <Link to="/login" className="btn block">
              Log in
            </Link>
          </>
        ) : (
          <>
            <ErrorAlert error={error} />
            <form onSubmit={onSubmit}>
              <Field label="New password" error={fe.password} hint="At least 8 characters, with a letter and a number.">
                <input
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={8}
                  maxLength={128}
                />
              </Field>
              <Field label="Confirm password">
                <input
                  type="password"
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  required
                />
              </Field>
              <button className="btn block" disabled={busy || !token}>
                Update password
              </button>
            </form>
            <hr />
            <p className="small center">
              <Link to="/forgot-password">Request a new link</Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
