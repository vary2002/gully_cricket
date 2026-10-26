import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { Trophy, Plus, Users, Clock, Layers, ChevronRight } from 'lucide-react'
import api, { apiError } from '../services/api'
import { useAuthStore } from '../store/authStore'
import type { Tournament } from '../types'
import { Navbar } from '../components/layout/Navbar'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { Modal } from '../components/ui/Modal'
import { PageLoader } from '../components/ui/Spinner'
import { TournamentForm } from '../components/tournament/TournamentForm'
import { DEFAULT_TOURNAMENT_FORM, type TournamentFormValues } from '../lib/tournamentForm'

const STATUS_SORT: Record<string, number> = { POOL_STAGE: 0, KNOCKOUTS: 0, SETUP: 1, COMPLETED: 2 }
type Filter = 'ALL' | 'ACTIVE' | 'COMPLETED'

export default function Dashboard() {
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [loading, setLoading] = useState(true)
  const [showCreate, setShowCreate] = useState(false)
  const [form, setForm] = useState<TournamentFormValues>(DEFAULT_TOURNAMENT_FORM)
  const [submitting, setSubmitting] = useState(false)
  const [filter, setFilter] = useState<Filter>('ALL')
  const navigate = useNavigate()
  const verified = useAuthStore((s) => s.user?.email_verified ?? true)
  const canOrganize = useAuthStore((s) => s.user?.can_organize ?? false)
  const createBlocked = !canOrganize
    ? 'Only Subscribers can create tournaments. Ask an admin to upgrade your account.'
    : !verified ? 'Confirm your email first' : undefined

  useEffect(() => {
    api.get('/tournaments/', { params: { mine: 1 } })
      .then((res) => setTournaments(res.data))
      .catch((err) => toast.error(apiError(err, 'Could not load your tournaments.')))
      .finally(() => setLoading(false))
  }, [])

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    setSubmitting(true)
    try {
      const res = await api.post('/tournaments/', form)
      toast.success(`${res.data.name} created. Now add teams.`)
      navigate(`/tournaments/${res.data.id}`)
    } catch (err) {
      toast.error(apiError(err, 'Could not create the tournament.'))
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) return <PageLoader />

  const inProgress = tournaments.filter((t) => t.status === 'POOL_STAGE' || t.status === 'KNOCKOUTS').length
  const finished = tournaments.filter((t) => t.status === 'COMPLETED').length
  const teamsRegistered = tournaments.reduce((acc, t) => acc + t.team_count, 0)
  const shown = tournaments
    .filter((t) => filter === 'ALL' || (filter === 'COMPLETED') === (t.status === 'COMPLETED'))
    .sort((a, b) => (STATUS_SORT[a.status] ?? 9) - (STATUS_SORT[b.status] ?? 9))

  return (
    <div className="min-h-screen bg-ink-950 text-white">
      <Navbar
        breadcrumbs={[{ label: 'My tournaments' }]}
        actions={
          <Button size="sm" disabled={!!createBlocked} title={createBlocked}
            onClick={() => { setForm(DEFAULT_TOURNAMENT_FORM); setShowCreate(true) }}>
            <Plus className="w-4 h-4" /> <span className="hidden sm:inline">New tournament</span>
          </Button>
        }
      />

      <main className="max-w-6xl mx-auto px-4 py-8 space-y-8">
        <header>
          <h1 className="text-3xl md:text-4xl font-display font-bold">My tournaments</h1>
          <p className="text-ink-400 mt-2">Tournaments you organize, and ones you've been added to as a scorer.</p>
        </header>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { label: 'Tournaments', value: tournaments.length },
            { label: 'In progress', value: inProgress },
            { label: 'Teams registered', value: teamsRegistered },
            { label: 'Finished', value: finished },
          ].map((s) => (
            <div key={s.label} className="glass rounded-2xl p-4">
              <div className="text-3xl font-display font-bold">{s.value}</div>
              <div className="text-sm text-ink-400 mt-1">{s.label}</div>
            </div>
          ))}
        </div>

        {tournaments.length === 0 ? (
          <div className="glass rounded-3xl p-10 md:p-16 text-center">
            <Trophy className="w-12 h-12 text-neon-cyan mx-auto mb-6" />
            <h2 className="text-2xl font-display font-bold mb-2">No tournaments yet</h2>
            <p className="text-ink-400 mb-8 max-w-md mx-auto">
              Create one, add teams (or share a sign-up link with captains), generate fixtures and start scoring.
            </p>
            <Button size="lg" disabled={!!createBlocked} onClick={() => setShowCreate(true)}><Plus className="w-5 h-5" /> Create a tournament</Button>
            {!canOrganize ? (
              <p className="text-sm text-amber-200 mt-4 max-w-md mx-auto">
                Your account can watch and score matches you're added to. To create tournaments, ask an admin to upgrade it to Subscriber.
              </p>
            ) : !verified && <p className="text-sm text-amber-200 mt-4">Confirm your email address first (see the banner above).</p>}
          </div>
        ) : (
          <>
            <div className="flex gap-2" role="tablist">
              {(['ALL', 'ACTIVE', 'COMPLETED'] as const).map((f) => (
                <button key={f} onClick={() => setFilter(f)} role="tab" aria-selected={filter === f}
                  className={`px-4 py-2 rounded-xl text-sm font-medium transition ${filter === f ? 'bg-white/10 text-white' : 'text-ink-400 hover:text-white'}`}>
                  {f === 'ALL' ? 'All' : f === 'ACTIVE' ? 'Not finished' : 'Finished'}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {shown.map((t) => (
                <button key={t.id} onClick={() => navigate(`/tournaments/${t.id}`)}
                  className="text-left glass rounded-2xl p-5 hover:border-neon-cyan/30 transition group">
                  <div className="flex justify-between items-start gap-3 mb-4">
                    <Badge status={t.status} />
                    {!t.is_owner && <span className="text-xs text-neon-amber">You're a scorer</span>}
                  </div>
                  <h3 className="font-display font-bold text-xl leading-tight group-hover:text-neon-cyan transition">{t.name}</h3>
                  <p className="text-sm text-ink-500 mt-1">
                    Created {new Date(t.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
                    {' · '}ID <span className="font-mono text-ink-300">{t.code}</span>
                  </p>
                  <div className="flex items-center gap-4 text-sm text-ink-300 mt-5 pt-4 border-t border-white/5">
                    <span className="flex items-center gap-1.5"><Users className="w-4 h-4 text-ink-500" /> {t.team_count}/{t.total_teams} teams</span>
                    <span className="flex items-center gap-1.5"><Clock className="w-4 h-4 text-ink-500" /> {t.overs} ov</span>
                    <span className="flex items-center gap-1.5"><Layers className="w-4 h-4 text-ink-500" /> {t.pool_count} pool{t.pool_count > 1 ? 's' : ''}</span>
                    <ChevronRight className="w-4 h-4 ml-auto text-ink-600 group-hover:text-neon-cyan" />
                  </div>
                </button>
              ))}
            </div>
          </>
        )}
      </main>

      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="New tournament" size="lg">
        <form onSubmit={handleCreate} className="space-y-6">
          <TournamentForm value={form} onChange={setForm} />
          <Button type="submit" loading={submitting} size="lg" className="w-full">Create tournament</Button>
        </form>
      </Modal>
    </div>
  )
}
