import { Navigate, Route, Routes } from "react-router";
import { Layout } from "./components/Layout";
import { RequireAdmin, RequireAuth, RequireGuest } from "./components/guards";
import AdminAuditLog from "./pages/admin/AdminAuditLog";
import AdminCatalog from "./pages/admin/AdminCatalog";
import AdminDashboard from "./pages/admin/AdminDashboard";
import AdminDisputeDetail from "./pages/admin/AdminDisputeDetail";
import AdminDisputes from "./pages/admin/AdminDisputes";
import AdminListings from "./pages/admin/AdminListings";
import AdminUsers from "./pages/admin/AdminUsers";
import Browse from "./pages/Browse";
import ForgotPassword from "./pages/ForgotPassword";
import ItemDetail from "./pages/ItemDetail";
import ItemEditor from "./pages/ItemEditor";
import LoanDetail from "./pages/LoanDetail";
import Loans from "./pages/Loans";
import Login from "./pages/Login";
import MyListings from "./pages/MyListings";
import NotFound from "./pages/NotFound";
import Profile from "./pages/Profile";
import ResetPassword from "./pages/ResetPassword";
import Signup from "./pages/Signup";
import UserProfile from "./pages/UserProfile";
import VerifyEmail from "./pages/VerifyEmail";

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        {/* Public (guest-only) pages */}
        <Route element={<RequireGuest />}>
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
        </Route>
        {/* Reachable from email links whether or not you're logged in */}
        <Route path="/verify-email" element={<VerifyEmail />} />
        <Route path="/reset-password" element={<ResetPassword />} />

        {/* Signed-in students and admins */}
        <Route element={<RequireAuth />}>
          <Route index element={<Browse />} />
          <Route path="/items/new" element={<ItemEditor />} />
          <Route path="/items/:id" element={<ItemDetail />} />
          <Route path="/items/:id/edit" element={<ItemEditor />} />
          <Route path="/my-listings" element={<MyListings />} />
          <Route path="/loans" element={<Loans />} />
          <Route path="/loans/:id" element={<LoanDetail />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/users/:id" element={<UserProfile />} />

          <Route path="/admin" element={<RequireAdmin />}>
            <Route index element={<AdminDashboard />} />
            <Route path="users" element={<AdminUsers />} />
            <Route path="listings" element={<AdminListings />} />
            <Route path="catalog" element={<AdminCatalog />} />
            <Route path="disputes" element={<AdminDisputes />} />
            <Route path="disputes/:id" element={<AdminDisputeDetail />} />
            <Route path="audit-log" element={<AdminAuditLog />} />
          </Route>
        </Route>

        <Route path="/home" element={<Navigate to="/" replace />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
