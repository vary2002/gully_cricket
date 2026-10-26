import { useEffect, useRef } from "react";
import { Routes, Route, Navigate, useLocation, useNavigate } from "react-router-dom";
import toast, { Toaster } from "react-hot-toast";
import { useAuthStore } from "./store/authStore";
import { restoreSession } from "./services/api";
import { ConnectionBanner } from "./components/layout/ConnectionBanner";
import { useConnection } from "./lib/connection";
import { clearInterrupted, markInterrupted, rememberLocation, takeResumeTarget } from "./lib/resume";
import Home from "./pages/Home";
import Login from "./pages/Login";
import Register from "./pages/Register";
import ForgotPassword from "./pages/ForgotPassword";
import ResetPassword from "./pages/ResetPassword";
import VerifyEmail from "./pages/VerifyEmail";
import Dashboard from "./pages/Dashboard";
import TournamentDetail from "./pages/TournamentDetail";
import MatchDetail from "./pages/MatchDetail";
import LiveScoring from "./pages/LiveScoring";
import PublicMatch from "./pages/PublicMatch";
import PublicTournament from "./pages/PublicTournament";
import PlayerProfile from "./pages/PlayerProfile";
import PublicRegistration from "./pages/PublicRegistration";
import NotFound from "./pages/NotFound";
import UserManagement from "./pages/UserManagement";

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const location = useLocation();
  if (!isAuthenticated) {
    return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  }
  return <>{children}</>;
}

function AdminRoute({ children }: { children: React.ReactNode }) {
  const role = useAuthStore((s) => s.user?.role);
  if (role !== "ADMIN") return <NotFound />;
  return <>{children}</>;
}

/** Remember the current page, and reopen it if the app was closed during a connection drop. */
function usePageMemory() {
  const location = useLocation();
  const navigate = useNavigate();
  const online = useConnection((s) => s.online);
  const resumed = useRef(false);
  const path = location.pathname + location.search;

  useEffect(() => {
    if (resumed.current) return;
    resumed.current = true;
    const target = takeResumeTarget(location.pathname);
    if (target) {
      navigate(target, { replace: true });
      toast("Back where you were before the connection dropped", { icon: "↩️", id: "resumed" });
    }
  }, [location.pathname, navigate]);

  useEffect(() => { rememberLocation(path); }, [path]);
  useEffect(() => { if (online) clearInterrupted(); else markInterrupted(); }, [online, path]);
}

export default function App() {
  useEffect(() => { restoreSession(); }, []);
  usePageMemory();

  return (
    <>
      <Toaster
        position="top-center"
        containerStyle={{ top: 72 }}
        toastOptions={{
          duration: 3500,
          style: { fontSize: "14px", borderRadius: "12px", fontWeight: 500, background: "#141622", color: "#EBEEF5" },
          success: { iconTheme: { primary: "#16a34a", secondary: "#fff" } },
        }}
      />
      <Routes>
        {/* Public */}
        <Route path="/" element={<Home />} />
        <Route path="/t/:id" element={<PublicTournament />} />
        <Route path="/m/:id" element={<PublicMatch />} />
        <Route path="/p/:id" element={<PlayerProfile />} />
        <Route path="/tournaments/:tournamentId/register" element={<PublicRegistration />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/verify-email" element={<VerifyEmail />} />

        {/* Organizer */}
        <Route path="/dashboard" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
        <Route path="/tournaments/:id" element={<ProtectedRoute><TournamentDetail /></ProtectedRoute>} />
        <Route path="/matches/:id" element={<ProtectedRoute><MatchDetail /></ProtectedRoute>} />
        <Route path="/matches/:id/live" element={<ProtectedRoute><LiveScoring /></ProtectedRoute>} />
        <Route path="/users" element={<ProtectedRoute><AdminRoute><UserManagement /></AdminRoute></ProtectedRoute>} />

        <Route path="*" element={<NotFound />} />
      </Routes>
      <ConnectionBanner />
    </>
  );
}
