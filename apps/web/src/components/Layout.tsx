import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { useAuth } from "../auth/AuthContext";

export function Layout() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  // Close the mobile menu after navigating.
  useEffect(() => setOpen(false), [location.pathname]);

  const links: [string, string][] = user
    ? [
        ["/", "Browse"],
        ["/my-listings", "My listings"],
        ["/loans", "Loans"],
        ["/profile", "Profile"],
        ...(user.role === "ADMIN" ? ([["/admin", "Admin"]] as [string, string][]) : []),
      ]
    : [
        ["/login", "Log in"],
        ["/signup", "Sign up"],
      ];

  const navLinks = links.map(([to, label]) => (
    <NavLink key={to} to={to} end={to === "/"} className={({ isActive }) => (isActive ? "active" : "")}>
      {label}
    </NavLink>
  ));

  const onLogout = async () => {
    await logout();
    navigate("/login");
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/" className="brand">
            <img src="/favicon.svg" alt="" />
            BorrowBox
          </Link>
          <nav className="nav" aria-label="Main">
            {navLinks}
            {user && (
              <button className="btn secondary small" onClick={onLogout}>
                Log out
              </button>
            )}
          </nav>
          <button
            className="btn secondary small menu-btn"
            aria-expanded={open}
            aria-controls="mobile-nav"
            onClick={() => setOpen((o) => !o)}
          >
            {open ? "Close" : "Menu"}
          </button>
        </div>
        {open && (
          <nav className="mobile-nav" id="mobile-nav" aria-label="Main">
            {navLinks}
            {user && (
              <button className="btn secondary" onClick={onLogout}>
                Log out
              </button>
            )}
          </nav>
        )}
      </header>
      <main className="container">
        <Outlet />
      </main>
      <footer className="footer">BorrowBox · lend and borrow within your college</footer>
    </div>
  );
}
