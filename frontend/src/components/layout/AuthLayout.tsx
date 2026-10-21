import { type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Trophy, Radio, ListOrdered, Users } from 'lucide-react'

/** Two-column auth screen: short pitch on the left (desktop), form on the right. */
export function AuthLayout({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-ink-950 text-white flex">
      <div className="hidden lg:flex flex-1 relative items-center justify-center p-16 border-r border-white/5 mesh-hero">
        <div className="relative max-w-md space-y-10">
          <Link to="/" className="inline-flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-white text-ink-950 flex items-center justify-center">
              <Trophy className="w-6 h-6" />
            </div>
            <span className="font-display font-bold text-2xl">Gully Cricket</span>
          </Link>
          <h2 className="text-5xl font-display font-bold leading-tight">Run your local tournament like the pros.</h2>
          <ul className="space-y-4 text-ink-300">
            <li className="flex gap-3"><Users className="w-5 h-5 text-neon-cyan shrink-0" /> Register teams and squads, or let captains sign up with a link.</li>
            <li className="flex gap-3"><Radio className="w-5 h-5 text-neon-cyan shrink-0" /> Score ball-by-ball from your phone. Fans follow live.</li>
            <li className="flex gap-3"><ListOrdered className="w-5 h-5 text-neon-cyan shrink-0" /> Points table, NRR, knockouts and player stats are automatic.</li>
          </ul>
        </div>
      </div>

      <div className="flex-1 flex flex-col justify-center px-5 py-10 sm:px-10 bg-ink-900">
        <div className="w-full max-w-md mx-auto">
          <div className="mb-8">
            <Link to="/" className="lg:hidden inline-flex items-center gap-2 mb-8 text-ink-300">
              <Trophy className="w-5 h-5" /> Gully Cricket
            </Link>
            <h1 className="text-3xl font-display font-bold">{title}</h1>
            {subtitle && <p className="text-ink-400 mt-2">{subtitle}</p>}
          </div>
          {children}
        </div>
      </div>
    </div>
  )
}
