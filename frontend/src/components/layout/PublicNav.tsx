import { Link } from "react-router-dom";
import { useAuthStore } from "../../store/authStore";
import { Logo } from "./Navbar";

interface PublicNavProps {
  liveCount?: number;
}

/** Top bar for public (spectator) pages. */
export function PublicNav({ liveCount = 0 }: PublicNavProps) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

  return (
    <nav className="sticky top-0 z-50 glass-strong border-b border-white/[.06]">
      <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
        <Logo to="/" subtitle="Live scores" />

        {liveCount > 0 && (
          <Link
            to="/#live"
            className="flex items-center gap-2 rounded-full px-3 py-1.5 bg-live/10 border border-live/30 hover:bg-live/15 transition"
          >
            <span className="relative flex w-2 h-2">
              <span className="absolute inline-flex h-full w-full rounded-full bg-live opacity-60 animate-ping" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-live" />
            </span>
            <span className="text-xs font-semibold text-live">
              {liveCount} live
            </span>
          </Link>
        )}

        <div className="flex items-center gap-2">
          {isAuthenticated ? (
            <Link to="/dashboard" className="bg-white text-ink-950 px-4 py-2 rounded-xl text-sm font-semibold hover:bg-neon-cyan transition">
              My tournaments
            </Link>
          ) : (
            <>
              <Link to="/login" className="text-sm font-medium text-white hover:text-neon-cyan transition px-3 py-2">
                Log in
              </Link>
              <Link to="/register" className="hidden sm:inline-flex bg-white text-ink-950 px-4 py-2 rounded-xl text-sm font-semibold hover:bg-neon-cyan transition">
                Organize a tournament
              </Link>
            </>
          )}
        </div>
      </div>
    </nav>
  );
}
