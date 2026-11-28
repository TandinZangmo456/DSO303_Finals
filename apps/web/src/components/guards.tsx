import { NavLink, Navigate, Outlet, useLocation } from "react-router";
import { useAuth } from "../auth/AuthContext";
import { Spinner } from "./ui";

// Route guards. These only shape the UI: every rule is enforced again by the API.

export function RequireAuth() {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <Outlet />;
}

export function RequireGuest() {
  const { user, loading } = useAuth();
  if (loading) return <Spinner />;
  if (user) return <Navigate to="/" replace />;
  return <Outlet />;
}

export function RequireAdmin() {
  const { user } = useAuth();
  if (user?.role !== "ADMIN") return <Navigate to="/" replace />;
  const links: [string, string][] = [
    ["/admin", "Dashboard"],
    ["/admin/users", "Users"],
    ["/admin/listings", "Listings"],
    ["/admin/catalog", "Categories & locations"],
    ["/admin/disputes", "Disputes"],
    ["/admin/audit-log", "Audit log"],
  ];
  return (
    <>
      <nav className="tabs" aria-label="Admin sections">
        {links.map(([to, label]) => (
          <NavLink key={to} to={to} end={to === "/admin"} className={({ isActive }) => (isActive ? "active" : "")}>
            {label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </>
  );
}
