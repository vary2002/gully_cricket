import { type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuthStore } from '../../store/authStore'
import { logout } from '../../services/api'
import { LogOut, ChevronRight, Trophy } from 'lucide-react'
import { VerifyEmailBanner } from '../auth/VerifyEmailBanner'

export interface BreadcrumbItem {
  label: string
  href?: string
}

interface NavbarProps {
  breadcrumbs?: BreadcrumbItem[]
  actions?: ReactNode
}

export function Logo({ to, subtitle }: { to: string; subtitle: string }) {
  return (
    <Link to={to} className="flex items-center gap-3 group shrink-0" aria-label="Gully Cricket home">
      <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-neon-cyan to-neon-violet flex items-center justify-center">
        <Trophy className="w-4 h-4 text-ink-900" strokeWidth={2.5} />
      </div>
      <div className="leading-none hidden sm:block">
        <p className="font-display font-bold text-[15px] tracking-tight text-white group-hover:text-neon-cyan transition">
          Gully Cricket
        </p>
        <p className="text-[11px] text-ink-500 mt-1">{subtitle}</p>
      </div>
    </Link>
  )
}

/** Top bar for organizer pages. */
export function Navbar({ breadcrumbs = [], actions }: NavbarProps) {
  const user = useAuthStore((s) => s.user)
  const navigate = useNavigate()

  return (
    <nav className="sticky top-0 z-50 glass-strong border-b border-white/[.06]">
      <VerifyEmailBanner />
      <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <Logo to="/dashboard" subtitle="Organizer" />
          {breadcrumbs.length > 0 && (
            <div className="flex items-center gap-1 min-w-0 ml-1 pl-3 border-l border-white/[.08]">
              {breadcrumbs.map((b, i) => (
                <span key={i} className="flex items-center gap-1 min-w-0">
                  {i > 0 && <ChevronRight className="w-3.5 h-3.5 text-ink-600 shrink-0" />}
                  {b.href ? (
                    <Link to={b.href} className="text-sm text-ink-400 hover:text-neon-cyan transition truncate max-w-[120px]">
                      {b.label}
                    </Link>
                  ) : (
                    <span className="text-sm font-semibold text-white truncate max-w-[140px] sm:max-w-xs">{b.label}</span>
                  )}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {actions}
          {user && <span className="hidden md:inline text-sm text-ink-400">{user.username}</span>}
          <button
            onClick={async () => { await logout(); navigate('/') }}
            className="flex items-center gap-1.5 text-sm text-ink-300 hover:text-white transition px-3 py-2 rounded-lg hover:bg-white/[.05]"
          >
            <LogOut className="w-4 h-4" />
            <span className="hidden sm:inline">Log out</span>
          </button>
        </div>
      </div>
    </nav>
  )
}
