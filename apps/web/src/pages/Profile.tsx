import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { api, ApiError } from "../api/client";
import type { TelegramStatus, User } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { Alert, ErrorAlert, Field, formatDateTime, Spinner } from "../components/ui";

export default function Profile() {
  const { user } = useAuth();
  if (!user) return null;
  return (
    <div className="stack" style={{ maxWidth: 720, margin: "0 auto" }}>
      <div className="page-head">
        <h1>Your profile</h1>
        <Link to={`/users/${user.id}`} className="btn secondary small">
          View public profile
        </Link>
      </div>
      <ProfileForm user={user} />
      <TelegramCard />
      <PasswordForm />
    </div>
  );
}

function ProfileForm({ user }: { user: User }) {
  const { setUser } = useAuth();
  const [form, setForm] = useState({ fullName: user.fullName, bio: user.bio ?? "", phone: user.phone ?? "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const fe = error instanceof ApiError ? error.fieldErrors : {};

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const res = await api.patch<{ user: User }>("/api/users/me", form);
      setUser(res.user);
      setSaved(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={onSubmit}>
      <h2>Details</h2>
      <p className="muted small">Signed in as {user.email}</p>
      <ErrorAlert error={error} />
      {saved && <Alert kind="success">Profile updated.</Alert>}
      <Field label="Full name" error={fe.fullName}>
        <input value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} required minLength={2} maxLength={100} />
      </Field>
      <Field label="Bio" error={fe.bio} hint="Shown on your public profile.">
        <textarea value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} maxLength={500} />
      </Field>
      <Field label="Phone (optional)" error={fe.phone} hint="Private: never shown to other students.">
        <input type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} maxLength={30} />
      </Field>
      <button className="btn" disabled={busy}>
        Save
      </button>
    </form>
  );
}

function TelegramCard() {
  const queryClient = useQueryClient();
  const [deepLink, setDeepLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const q = useQuery({
    queryKey: ["telegram"],
    queryFn: () => api.get<TelegramStatus>("/api/users/me/telegram"),
    // While a link is pending, poll so the card flips to "linked" once the user presses Start.
    refetchInterval: deepLink ? 3000 : false,
  });
  const linked = q.data?.link?.linked ?? false;

  useEffect(() => {
    if (linked) setDeepLink(null);
  }, [linked]);

  async function createLink() {
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ deepLink: string }>("/api/users/me/telegram/link");
      setDeepLink(res.deepLink);
      window.open(res.deepLink, "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function unlink() {
    setBusy(true);
    setError(null);
    try {
      await api.delete("/api/users/me/telegram");
      await queryClient.invalidateQueries({ queryKey: ["telegram"] });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <h2>Telegram notifications</h2>
      <p className="muted small">Get a message when someone requests your item, approves your request, or a return is due.</p>
      <ErrorAlert error={error} />
      {q.isLoading ? (
        <Spinner />
      ) : !q.data?.configured ? (
        <Alert kind="info">Telegram notifications aren't set up on this server yet.</Alert>
      ) : !q.data.link ? (
        <Alert kind="warning">The notification service is unreachable right now. Try again later.</Alert>
      ) : linked ? (
        <>
          <Alert kind="success">
            Linked{q.data.link.telegramUsername ? ` to @${q.data.link.telegramUsername}` : ""}
            {q.data.link.linkedAt ? ` since ${formatDateTime(q.data.link.linkedAt)}` : ""}.
          </Alert>
          <button className="btn secondary" disabled={busy} onClick={unlink}>
            Unlink Telegram
          </button>
        </>
      ) : (
        <>
          <button className="btn" disabled={busy} onClick={createLink}>
            Link Telegram
          </button>
          {deepLink && (
            <p className="small" style={{ marginTop: "0.75rem" }}>
              Telegram should have opened @{q.data.botUsername}. Press <strong>Start</strong> there. If nothing opened,{" "}
              <a href={deepLink} target="_blank" rel="noopener noreferrer">
                open this link
              </a>
              . The link is single-use and expires soon.
            </p>
          )}
        </>
      )}
    </div>
  );
}

function PasswordForm() {
  const { applySession } = useAuth();
  const [currentPassword, setCurrent] = useState("");
  const [newPassword, setNew] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState(false);
  const fe = error instanceof ApiError ? error.fieldErrors : {};

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      // The server revokes every other session and returns a fresh one for this device.
      const res = await api.post<{ accessToken: string; user: User }>("/api/auth/change-password", { currentPassword, newPassword });
      applySession(res.accessToken, res.user);
      setCurrent("");
      setNew("");
      setDone(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={onSubmit}>
      <h2>Change password</h2>
      <ErrorAlert error={error} />
      {done && <Alert kind="success">Password changed. Other devices have been signed out.</Alert>}
      <Field label="Current password" error={fe.currentPassword}>
        <input type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrent(e.target.value)} required />
      </Field>
      <Field label="New password" error={fe.newPassword} hint="At least 8 characters, with a letter and a number.">
        <input
          type="password"
          autoComplete="new-password"
          value={newPassword}
          onChange={(e) => setNew(e.target.value)}
          required
          minLength={8}
          maxLength={128}
        />
      </Field>
      <button className="btn" disabled={busy}>
        Change password
      </button>
    </form>
  );
}
