import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api } from "../api/client";
import { Alert, ErrorAlert, Spinner } from "../components/ui";

export default function VerifyEmail() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [state, setState] = useState<"working" | "done" | "failed">(token ? "working" : "failed");
  const [error, setError] = useState<unknown>(token ? null : new Error("This link is missing its token."));
  const started = useRef(false);

  useEffect(() => {
    // The token is single-use, so guard against StrictMode's double effect.
    if (!token || started.current) return;
    started.current = true;
    api
      .post("/api/auth/verify-email", { token })
      .then(() => setState("done"))
      .catch((err) => {
        setError(err);
        setState("failed");
      });
  }, [token]);

  return (
    <div className="narrow">
      <div className="card">
        <h1>Email verification</h1>
        {state === "working" && <Spinner />}
        {state === "done" && (
          <>
            <Alert kind="success">Your email is verified. You can now log in.</Alert>
            <Link to="/login" className="btn block">
              Log in
            </Link>
          </>
        )}
        {state === "failed" && (
          <>
            <ErrorAlert error={error} />
            <p className="muted">
              Links expire after a while. Try logging in: you'll be offered a new verification email.
            </p>
            <Link to="/login" className="btn secondary block">
              Back to login
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
