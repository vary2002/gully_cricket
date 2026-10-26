import { useCallback, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { Ban, BadgeCheck, RotateCcw, Search, ShieldCheck, Trophy, X } from 'lucide-react'
import api, { apiError } from '../services/api'
import { useAuthStore } from '../store/authStore'
import type { ManagedUser, Role } from '../types'
import { Navbar } from '../components/layout/Navbar'
import { Spinner } from '../components/ui/Spinner'

type RoleFilter = 'ALL' | Role
type StatusFilter = 'all' | 'active' | 'blacklisted'
interface Totals { all: number; USER: number; SUBSCRIBER: number; ADMIN: number; blacklisted: number }
interface Page { count: number; next: string | null; results: ManagedUser[]; totals: Totals }

const ROLES: { value: Role; label: string; hint: string }[] = [
  { value: 'USER', label: 'User', hint: 'Watches, and scores matches they are added to' },
  { value: 'SUBSCRIBER', label: 'Subscriber', hint: 'Can also create tournaments' },
  { value: 'ADMIN', label: 'Admin', hint: 'Manages users and every tournament' },
]

const ROLE_STYLE: Record<Role, string> = {
  USER: 'text-ink-200',
  SUBSCRIBER: 'text-neon-cyan',
  ADMIN: 'text-neon-violet',
}

function joined(iso: string) {
  const date = new Date(iso)
  const days = Math.floor((Date.now() - date.getTime()) / 86_400_000)
  const ago = days < 1 ? 'today' : days === 1 ? 'yesterday' : days < 60 ? `${days} days ago` : null
  return {
    date: date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }),
    ago,
    full: date.toLocaleString(),
  }
}

export default function UserManagement() {
  const me = useAuthStore((s) => s.user)
  const [search, setSearch] = useState('')
  const [role, setRole] = useState<RoleFilter>('ALL')
  const [status, setStatus] = useState<StatusFilter>('all')
  const [users, setUsers] = useState<ManagedUser[]>([])
  const [totals, setTotals] = useState<Totals | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [count, setCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const latest = useRef(0)

  const load = useCallback(async (page = 1) => {
    const ticket = ++latest.current
    const params: Record<string, string | number> = { page }
    if (search.trim()) params.search = search.trim()
    if (role !== 'ALL') params.role = role
    if (status !== 'all') params.status = status
    try {
      const { data } = await api.get<Page>('/users/', { params })
      if (ticket !== latest.current) return // a newer search has started
      setUsers((prev) => (page === 1 ? data.results : [...prev, ...data.results]))
      setTotals(data.totals)
      setNext(data.next)
      setCount(data.count)
    } catch (err) {
      if (ticket === latest.current) toast.error(apiError(err, 'Could not load users.'))
    } finally {
      if (ticket === latest.current) setLoading(false)
    }
  }, [search, role, status])

  // Reload when the filters change; wait for a pause in typing.
  useEffect(() => {
    const timer = window.setTimeout(() => load(1), 250)
    return () => window.clearTimeout(timer)
  }, [load])

  const pageNumber = Math.ceil(users.length / 50) + 1

  async function update(user: ManagedUser, change: Partial<Pick<ManagedUser, 'role' | 'is_active'>>, done: string) {
    setBusy(user.id)
    try {
      await api.patch(`/users/${user.id}/`, change)
      toast.success(done)
      await load(1)
    } catch (err) {
      toast.error(apiError(err, 'Could not update this user.'))
    } finally {
      setBusy(null)
    }
  }

  function changeRole(user: ManagedUser, value: Role) {
    if (value === user.role) return
    const label = ROLES.find((r) => r.value === value)!.label
    if (value === 'ADMIN' && !window.confirm(`Make ${user.name || user.username} an Admin? They'll be able to manage every user and tournament.`)) return
    update(user, { role: value }, `${user.username} is now ${label === 'Admin' ? 'an' : 'a'} ${label}`)
  }

  function toggleBlacklist(user: ManagedUser) {
    if (user.is_active) {
      if (!window.confirm(`Blacklist ${user.name || user.username}? They'll be logged out and can't log in until you restore them. Their tournaments stay public.`)) return
      update(user, { is_active: false }, `${user.username} blacklisted`)
    } else {
      update(user, { is_active: true }, `${user.username} restored`)
    }
  }

  const tiles: { key: RoleFilter | 'blacklisted'; label: string; value?: number }[] = [
    { key: 'ALL', label: 'All accounts', value: totals?.all },
    { key: 'USER', label: 'Users', value: totals?.USER },
    { key: 'SUBSCRIBER', label: 'Subscribers', value: totals?.SUBSCRIBER },
    { key: 'ADMIN', label: 'Admins', value: totals?.ADMIN },
    { key: 'blacklisted', label: 'Blacklisted', value: totals?.blacklisted },
  ]

  return (
    <div className="min-h-screen bg-ink-950 text-white">
      <Navbar breadcrumbs={[{ label: 'Users' }]} />

      <main className="max-w-6xl mx-auto px-4 py-8 space-y-6">
        <header>
          <h1 className="text-3xl md:text-4xl font-display font-bold flex items-center gap-3">
            <ShieldCheck className="w-8 h-8 text-neon-violet" /> User management
          </h1>
          <p className="text-ink-400 mt-2 max-w-2xl">
            Everyone signs up as a <strong className="text-ink-200">User</strong>.{' '}
            <strong className="text-neon-cyan">Subscribers</strong> can also create tournaments, and{' '}
            <strong className="text-neon-violet">Admins</strong> manage users and every tournament.
          </p>
        </header>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {tiles.map((t) => {
            const active = t.key === 'blacklisted' ? status === 'blacklisted' && role === 'ALL' : role === t.key && status === 'all'
            return (
              <button key={t.key} aria-pressed={active}
                onClick={() => {
                  if (t.key === 'blacklisted') { setRole('ALL'); setStatus('blacklisted') }
                  else { setRole(t.key); setStatus('all') }
                }}
                className={`text-left glass rounded-2xl p-4 transition ${active ? 'border-neon-cyan/50 ring-1 ring-neon-cyan/30' : 'hover:border-white/20'}`}>
                <div className={`text-3xl font-display font-bold ${t.key === 'blacklisted' && t.value ? 'text-live' : ''}`}>{t.value ?? '–'}</div>
                <div className="text-sm text-ink-400 mt-1">{t.label}</div>
              </button>
            )
          })}
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-ink-500 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name, username or email" aria-label="Search users"
              className="w-full bg-white/[.04] border border-white/[.10] rounded-xl pl-11 pr-10 py-2.5 text-base text-white placeholder:text-ink-500 focus:outline-none focus:ring-2 focus:ring-neon-cyan/40 [&::-webkit-search-cancel-button]:hidden" />
            {search && (
              <button onClick={() => setSearch('')} aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-ink-400 hover:text-white"><X className="w-4 h-4" /></button>
            )}
          </div>
          <div className="flex gap-1 p-1 rounded-xl bg-white/[.04] border border-white/[.08] self-start" role="tablist" aria-label="Account status">
            {(['all', 'active', 'blacklisted'] as const).map((s) => (
              <button key={s} role="tab" aria-selected={status === s} onClick={() => setStatus(s)}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium capitalize transition ${status === s ? 'bg-white/10 text-white' : 'text-ink-400 hover:text-white'}`}>
                {s}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="flex justify-center py-16"><Spinner className="h-8 w-8" /></div>
        ) : users.length === 0 ? (
          <div className="glass rounded-2xl p-10 text-center text-ink-400">No users match these filters.</div>
        ) : (
          <section className="glass rounded-2xl overflow-hidden">
            <div className="hidden md:grid grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_5rem_10rem_8.5rem] gap-4 px-5 py-3 text-xs uppercase tracking-wide text-ink-500 border-b border-white/[.06]">
              <span>User</span><span>Joined</span><span>Organizes</span><span>Role</span><span className="text-right">Access</span>
            </div>
            <ul className="divide-y divide-white/[.06]">
              {users.map((u) => {
                const self = u.id === me?.id
                const locked = self || u.is_superuser
                const why = self ? "You can't change your own account" : u.is_superuser ? 'Superusers are managed from the Django admin' : undefined
                const j = joined(u.date_joined)
                return (
                  <li key={u.id} className={`grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_5rem_10rem_8.5rem] gap-x-4 gap-y-3 px-5 py-4 items-center ${u.is_active ? '' : 'bg-live/[.04]'}`}>
                    <div className="min-w-0 col-span-2 md:col-span-1">
                      <p className="font-semibold truncate flex items-center gap-2">
                        <span className="truncate">{u.name || u.username}</span>
                        {self && <span className="shrink-0 text-[11px] font-semibold px-1.5 py-0.5 rounded bg-neon-cyan/15 text-neon-cyan">You</span>}
                        {u.is_superuser && <span className="shrink-0 text-[11px] font-semibold px-1.5 py-0.5 rounded bg-neon-violet/15 text-neon-violet">Superuser</span>}
                        {!u.is_active && <span className="shrink-0 text-[11px] font-semibold px-1.5 py-0.5 rounded bg-live/15 text-live">Blacklisted</span>}
                      </p>
                      <p className="text-sm text-ink-400 truncate">
                        @{u.username} · {u.email}
                        {u.email_verified
                          ? <BadgeCheck className="inline w-3.5 h-3.5 ml-1 -mt-0.5 text-emerald-400" aria-label="Email confirmed" />
                          : <span className="text-amber-300/80"> · not confirmed</span>}
                      </p>
                    </div>

                    <div className="text-sm" title={j.full}>
                      <span className="md:hidden text-ink-500">Joined </span>
                      <span className="text-ink-200">{j.date}</span>
                      {j.ago && <span className="block text-xs text-ink-500">{j.ago}</span>}
                    </div>

                    <div className="text-sm text-ink-300 flex items-center gap-1.5 justify-self-end md:justify-self-start" title="Tournaments they organize">
                      <Trophy className="w-3.5 h-3.5 text-ink-500" /> {u.tournament_count}
                    </div>

                    <label className="block">
                      <span className="sr-only">Role for {u.username}</span>
                      <select value={u.role} disabled={locked || busy === u.id} title={why}
                        onChange={(e) => changeRole(u, e.target.value as Role)}
                        className={`w-full bg-white/[.04] border border-white/[.10] rounded-xl px-3 py-2 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-neon-cyan/40 disabled:opacity-50 disabled:cursor-not-allowed ${ROLE_STYLE[u.role]}`}>
                        {ROLES.map((r) => <option key={r.value} value={r.value} className="bg-ink-900 text-white">{r.label}</option>)}
                      </select>
                    </label>

                    <div className="justify-self-end">
                      <button disabled={locked || busy === u.id} title={why} onClick={() => toggleBlacklist(u)}
                        className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold border transition disabled:opacity-40 disabled:cursor-not-allowed ${u.is_active
                          ? 'border-live/30 text-live hover:bg-live/10'
                          : 'border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/10'}`}>
                        {busy === u.id ? <Spinner className="h-4 w-4" />
                          : u.is_active ? <Ban className="w-4 h-4" /> : <RotateCcw className="w-4 h-4" />}
                        {u.is_active ? 'Blacklist' : 'Restore'}
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
            <div className="flex items-center justify-between px-5 py-3 border-t border-white/[.06] text-sm text-ink-400">
              <span>Showing {users.length} of {count}</span>
              {next && <button onClick={() => load(pageNumber)} className="text-neon-cyan hover:underline">Load more</button>}
            </div>
          </section>
        )}
      </main>
    </div>
  )
}
