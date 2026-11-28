import { useState } from "react";
import { Link } from "react-router";
import { api } from "../api/client";
import { Alert, ErrorAlert, Field } from "../components/ui";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ message: string }>("/api/auth/forgot-password", { email });
      setMessage(res.message);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="narrow">
      <div className="card">
        <h1>Reset your password</h1>
        {message ? (
          <Alert kind="success">{message}</Alert>
        ) : (
          <>
            <p className="muted">Enter your college email and we'll send you a reset link.</p>
            <ErrorAlert error={error} />
            <form onSubmit={onSubmit}>
              <Field label="College email">
                <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
              </Field>
              <button className="btn block" disabled={busy}>
                Send reset link
              </button>
            </form>
          </>
        )}
        <hr />
        <p className="small center">
          <Link to="/login">Back to login</Link>
        </p>
      </div>
    </div>
  );
}
