import { Link } from "react-router";

export default function NotFound() {
  return (
    <div className="empty">
      <h1>Page not found</h1>
      <p>The page you were looking for doesn't exist.</p>
      <Link to="/" className="btn">
        Go home
      </Link>
    </div>
  );
}
