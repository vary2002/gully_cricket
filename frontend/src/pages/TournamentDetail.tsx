import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import {
  ArrowRight, CalendarClock, Copy, Download, ExternalLink, Pencil, Shuffle, Trash2, UserPlus, Users, X,
} from 'lucide-react'
import api, { apiError, downloadFile } from '../services/api'
import type { Match, NextStep, Pool, PoolStandings, Team, Tournament } from '../types'
import { Navbar } from '../components/layout/Navbar'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Modal } from '../components/ui/Modal'
import { PageLoader } from '../components/ui/Spinner'
import { MatchListItem } from '../components/tournament/MatchListItem'
import { StandingsTable } from '../components/tournament/StandingsTable'
import { Bracket } from '../components/tournament/Bracket'
import { TournamentForm } from '../components/tournament/TournamentForm'
import type { TournamentFormValues } from '../lib/tournamentForm'
import { STAGE_LABEL, oversText, qualifiersPerPool } from '../lib/cricket'
import { useLiveUpdates } from '../lib/live'

type Tab = 'teams' | 'matches' | 'table' | 'knockouts' | 'settings'
const TABS: Tab[] = ['teams', 'matches', 'table', 'knockouts', 'settings']
interface Scorer { id: string; email: string; username: string; name: string }

const STEP_INFO: Record<NextStep, { title: string; body: string; action?: string; endpoint?: string; confirm?: string }> = {
  generate_fixtures: {
    title: 'Add teams, then generate fixtures',
    body: 'Every team needs at least 2 players. Teams without a pool are spread evenly. Registration closes once fixtures exist.',
    action: 'Generate fixtures', endpoint: 'matches/generate',
    confirm: 'Generate the fixtures now? Teams and pools are locked after this.',
  },
  play_pool_matches: { title: 'Pool stage in progress', body: 'Score the pool matches. The points table updates after every result.' },
  generate_knockouts: {
    title: 'Pool stage finished', body: 'Create the semi-finals from the final points table.',
    action: 'Create semi-finals', endpoint: 'matches/generate-knockouts',
    confirm: 'Create the semi-finals from the current points table?',
  },
  play_semi_finals: { title: 'Semi-finals in progress', body: 'A tied semi-final needs a super over before the final can be created.' },
  generate_final: {
    title: 'Semi-finals finished', body: 'Create the final (and the third-place match if you turned it on).',
    action: 'Create the final', endpoint: 'matches/generate-final',
  },
  play_final: { title: 'Final to play', body: 'The tournament finishes automatically when the final has a winner.' },
  completed: { title: 'Tournament finished', body: 'Champions, awards and every stat are on the public page.' },
}

export default function TournamentDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()

  const [tournament, setTournament] = useState<Tournament | null>(null)
  const [pools, setPools] = useState<Pool[]>([])
  const [teams, setTeams] = useState<Team[]>([])
  const [matches, setMatches] = useState<Match[]>([])
  const [standings, setStandings] = useState<PoolStandings[]>([])
  const [nextStep, setNextStep] = useState<NextStep>('generate_fixtures')
  const [scorers, setScorers] = useState<Scorer[]>([])
  const [loading, setLoading] = useState(true)
  // The open tab lives in the URL (?tab=…) so a reload or resume lands on the same tab.
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = (TABS.includes(searchParams.get('tab') as Tab) ? searchParams.get('tab') : null) as Tab | null
  const setTab = (t: Tab) => setSearchParams({ tab: t }, { replace: true })
  const [busy, setBusy] = useState(false)

  const [newTeam, setNewTeam] = useState('')
  const [squadTeam, setSquadTeam] = useState<Team | null>(null)
  const [renaming, setRenaming] = useState<{ kind: 'team' | 'player'; id: string; name: string } | null>(null)
  const [scheduling, setScheduling] = useState<Match | null>(null)

  const load = useCallback(async () => {
    if (!id) return
    try {
      const [t, p, tm, m, s, prog] = await Promise.all([
        api.get(`/tournaments/${id}/`),
        api.get(`/tournaments/${id}/pools/`),
        api.get(`/tournaments/${id}/teams/`),
        api.get(`/tournaments/${id}/matches/`),
        api.get(`/tournaments/${id}/standings/`),
        api.get(`/tournaments/${id}/progress/`),
      ])
      setTournament(t.data)
      setPools(p.data)
      setTeams(tm.data)
      setMatches(m.data)
      setStandings(s.data)
      setNextStep(prog.data.next_step)
      // Not needed to show the page (and never saved offline), so it must not hold it up.
      if (t.data.is_owner) api.get(`/tournaments/${id}/scorers/`).then((r) => setScorers(r.data)).catch(() => {})
    } catch (err) {
      toast.error(apiError(err, 'Could not load the tournament.'))
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => { load() }, [load])
  useLiveUpdates('tournament', id, load)

  const poolName = useMemo(() => Object.fromEntries(pools.map((p) => [p.id, p.name])), [pools])

  if (loading) return <PageLoader />
  if (!tournament) {
    return <div className="min-h-screen bg-ink-950 text-white p-10">Tournament not found. <Link to="/dashboard" className="underline">Back</Link></div>
  }

  const owner = tournament.is_owner
  const isSetup = tournament.status === 'SETUP'
  const activeTab: Tab = tab ?? (isSetup ? 'teams' : 'matches')
  const step = STEP_INFO[nextStep]
  // Fixtures need enough teams, each with at least 2 players. Say what's missing instead of failing.
  const minTeams = Math.max(4, 2 * tournament.pool_count)
  const shortTeam = teams.find((t) => t.player_count < 2)
  const notReady = nextStep !== 'generate_fixtures' ? null
    : teams.length < minTeams ? `Add at least ${minTeams} teams first (${teams.length} so far).`
      : shortTeam ? `${shortTeam.name} needs at least 2 players.` : null
  const labelFor = (m: Match) => (tournament.pool_count === 1 ? 'League' : m.pool ? poolName[m.pool] : undefined)
  const registrationLink = `${window.location.origin}/tournaments/${tournament.id}/register`
  const publicLink = `${window.location.origin}/t/${tournament.id}`

  async function act(fn: () => Promise<unknown>, success?: string) {
    setBusy(true)
    try {
      await fn()
      if (success) toast.success(success)
      await load()
      return true
    } catch (err) {
      toast.error(apiError(err))
      return false
    } finally {
      setBusy(false)
    }
  }

  const copy = (text: string, what: string) =>
    navigator.clipboard?.writeText(text).then(() => toast.success(`${what} copied`), () => toast(text))

  return (
    <div className="min-h-screen bg-ink-950 text-white">
      <Navbar breadcrumbs={[{ label: 'My tournaments', href: '/dashboard' }, { label: tournament.name }]} />

      <main className="max-w-6xl mx-auto px-4 py-6 space-y-6">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-3 mb-2"><Badge status={tournament.status} />
              <span className="text-sm text-ink-400" title="Viewers can search for this ID on the home page">
                ID <span className="font-mono text-white">{tournament.code}</span>
              </span>
              {!owner && <span className="text-sm text-neon-amber">You're a scorer here</span>}
            </div>
            <h1 className="text-3xl font-display font-bold">{tournament.name}</h1>
            <p className="text-ink-400 mt-1 text-sm">
              {tournament.team_count}/{tournament.total_teams} teams · {oversText(tournament.overs)} ·{' '}
              {tournament.pool_count === 1 ? 'one league' : `${tournament.pool_count} pools`} · up to {tournament.players_per_team} players
              {tournament.max_overs_per_bowler ? ` · max ${oversText(tournament.max_overs_per_bowler)} per bowler` : ''}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to={`/t/${tournament.id}`} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-sm">
              <ExternalLink className="w-4 h-4" /> Public page
            </Link>
            <Button variant="secondary" onClick={() => copy(publicLink, 'Public link')}><Copy className="w-4 h-4" /> Share</Button>
            {owner && (
              <Button variant="secondary" onClick={() => act(() => downloadFile(`/tournaments/${id}/export/`, 'tournament.xlsx'))}>
                <Download className="w-4 h-4" /> Excel
              </Button>
            )}
          </div>
        </div>

        {/* Next step */}
        <div className="rounded-2xl border border-neon-cyan/20 bg-neon-cyan/[.05] p-5 flex flex-col md:flex-row md:items-center gap-4 justify-between">
          <div>
            <p className="font-display font-semibold text-lg">{step.title}</p>
            <p className="text-ink-300 text-sm mt-1">{step.body}</p>
          </div>
          {owner && step.action && (
            <div className="flex flex-col items-stretch md:items-end gap-2 shrink-0">
              <Button size="lg" loading={busy} disabled={!!notReady} onClick={() => {
                if (step.confirm && !window.confirm(step.confirm)) return
                act(async () => {
                  const res = await api.post(`/tournaments/${id}/${step.endpoint}/`)
                  toast.success(res.data.detail)
                }).then((ok) => ok && setTab('matches'))
              }}>
                {step.action} <ArrowRight className="w-4 h-4" />
              </Button>
              {notReady && <p className="text-sm text-amber-200">{notReady}</p>}
            </div>
          )}
        </div>

        {/* Tabs */}
        <div className="flex gap-1 overflow-x-auto no-scrollbar border-b border-white/5" role="tablist">
          {([
            ['teams', `Teams (${teams.length})`],
            ['matches', `Matches (${matches.length})`],
            ['table', 'Points table'],
            ['knockouts', 'Knockouts'],
            ...(owner ? [['settings', 'Settings & sharing']] : []),
          ] as [Tab, string][]).map(([key, label]) => (
            <button key={key} role="tab" aria-selected={activeTab === key} onClick={() => setTab(key)}
              className={`shrink-0 px-4 py-3 text-sm font-medium border-b-2 transition ${activeTab === key ? 'border-neon-cyan text-white' : 'border-transparent text-ink-400 hover:text-white'}`}>
              {label}
            </button>
          ))}
        </div>

        {/* ── Teams ── */}
        {activeTab === 'teams' && (
          <section className="space-y-5">
            {owner && isSetup && (
              <div className="flex flex-col sm:flex-row gap-3">
                {teams.length < tournament.total_teams ? (
                  <form className="flex gap-2 flex-1" onSubmit={(e) => {
                    e.preventDefault()
                    if (!newTeam.trim()) return
                    act(() => api.post(`/tournaments/${id}/teams/`, { name: newTeam }), 'Team added').then((ok) => ok && setNewTeam(''))
                  }}>
                    <input value={newTeam} onChange={(e) => setNewTeam(e.target.value)} placeholder="Team name"
                      maxLength={100} className="flex-1 min-w-0 bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-neon-cyan/40" />
                    <Button type="submit" loading={busy}>Add team</Button>
                  </form>
                ) : (
                  <p className="flex-1 text-sm text-emerald-300 self-center">All {tournament.total_teams} team slots are filled.</p>
                )}
                {tournament.pool_count > 1 && teams.length > 1 && (
                  <Button variant="secondary" loading={busy} onClick={() => act(() => api.post(`/tournaments/${id}/pools/randomize/`), 'Pools shuffled')}>
                    <Shuffle className="w-4 h-4" /> Shuffle pools
                  </Button>
                )}
              </div>
            )}

            {teams.length === 0 ? (
              <div className="glass rounded-2xl p-8 text-center text-ink-400">
                No teams yet. Add them above, or turn on self-registration in <button className="text-neon-cyan underline" onClick={() => setTab('settings')}>Settings & sharing</button>.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {teams.map((t) => (
                  <div key={t.id} className="glass rounded-2xl p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-white truncate">{t.name}</p>
                        <p className={`text-sm ${t.player_count < 2 ? 'text-amber-300' : 'text-ink-400'}`}>
                          {t.player_count}/{tournament.players_per_team} players{t.player_count < 2 ? ' — needs at least 2' : ''}
                        </p>
                      </div>
                      {owner && (
                        <div className="flex gap-1 shrink-0">
                          <IconBtn label="Edit squad" onClick={() => setSquadTeam(t)}><UserPlus className="w-4 h-4" /></IconBtn>
                          <IconBtn label="Rename team" onClick={() => setRenaming({ kind: 'team', id: t.id, name: t.name })}><Pencil className="w-4 h-4" /></IconBtn>
                          {isSetup && (
                            <IconBtn label="Delete team" danger onClick={() => {
                              if (window.confirm(`Delete ${t.name} and its ${t.player_count} players?`)) act(() => api.delete(`/teams/${t.id}/`), 'Team deleted')
                            }}><Trash2 className="w-4 h-4" /></IconBtn>
                          )}
                        </div>
                      )}
                    </div>
                    {t.players.length > 0 && (
                      <p className="text-sm text-ink-300 mt-3 leading-relaxed">{t.players.map((p) => p.name).join(', ')}</p>
                    )}
                    {tournament.pool_count > 1 && (
                      owner && isSetup ? (
                        <select value={t.pool ?? ''} onChange={(e) => act(() => api.patch(`/teams/${t.id}/`, { pool: e.target.value || null }))}
                          className="mt-3 bg-ink-900 border border-white/10 rounded-lg px-3 py-2 text-sm">
                          <option value="">Pool: decide automatically</option>
                          {pools.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                        </select>
                      ) : t.pool && <p className="text-xs text-ink-500 mt-3">{poolName[t.pool]}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* ── Matches ── */}
        {activeTab === 'matches' && (
          <section className="space-y-6">
            {matches.length === 0 ? (
              <p className="text-ink-500 text-center py-10">No fixtures yet.</p>
            ) : (
              (['FINAL', 'THIRD_PLACE', 'SEMI_FINAL', 'POOL'] as const).map((stage) => {
                const list = matches.filter((m) => m.stage === stage).sort((a, b) => a.match_number - b.match_number)
                if (!list.length) return null
                return (
                  <div key={stage} className="space-y-3">
                    <h2 className="font-display font-semibold text-ink-300">{stage === 'POOL' ? (tournament.pool_count === 1 ? 'League matches' : 'Pool matches') : STAGE_LABEL[stage]}</h2>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {list.map((m) => (
                        <div key={m.id} className="space-y-1">
                          <MatchListItem match={m} to={`/matches/${m.id}`} poolName={labelFor(m)} />
                          {owner && m.status === 'SCHEDULED' && (
                            <button onClick={() => setScheduling(m)}
                              className="flex items-center gap-1.5 text-xs text-ink-400 hover:text-white px-2 py-1.5">
                              <CalendarClock className="w-3.5 h-3.5" />
                              {m.scheduled_at || m.venue ? 'Change time & ground' : 'Set time & ground'}
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )
              })
            )}
          </section>
        )}

        {activeTab === 'table' && <StandingsTable pools={standings} qualify={qualifiersPerPool(tournament.pool_count)} />}
        {activeTab === 'knockouts' && <Bracket matches={matches} linkTo={(m) => `/matches/${m.id}`} />}

        {/* ── Settings ── */}
        {activeTab === 'settings' && owner && (
          <SettingsPanel
            tournament={tournament} scorers={scorers} busy={busy} registrationLink={registrationLink}
            onCopy={copy} act={act}
            onDeleted={() => navigate('/dashboard')}
          />
        )}
      </main>

      {/* Squad editor */}
      <SquadModal team={squadTeam ? teams.find((t) => t.id === squadTeam.id) ?? null : null}
        max={tournament.players_per_team} onClose={() => setSquadTeam(null)} act={act}
        onRename={(p) => setRenaming({ kind: 'player', id: p.id, name: p.name })} />

      {/* Rename */}
      <Modal open={!!renaming} onClose={() => setRenaming(null)} title={renaming?.kind === 'team' ? 'Rename team' : 'Rename player'} size="sm">
        {renaming && (
          <form className="space-y-4" onSubmit={(e) => {
            e.preventDefault()
            const url = renaming.kind === 'team' ? `/teams/${renaming.id}/` : `/players/${renaming.id}/`
            act(() => api.patch(url, { name: renaming.name }), 'Saved').then((ok) => ok && setRenaming(null))
          }}>
            <Input label="Name" value={renaming.name} onChange={(e) => setRenaming({ ...renaming, name: e.target.value })} required autoFocus maxLength={100} />
            <Button type="submit" loading={busy} className="w-full">Save</Button>
          </form>
        )}
      </Modal>

      {/* Schedule */}
      <ScheduleModal match={scheduling} onClose={() => setScheduling(null)} act={act} busy={busy} />
    </div>
  )
}

function IconBtn({ label, onClick, children, danger }: { label: string; onClick: () => void; children: React.ReactNode; danger?: boolean }) {
  return (
    <button onClick={onClick} aria-label={label} title={label}
      className={`p-2.5 rounded-lg bg-white/5 transition ${danger ? 'text-rose-400 hover:bg-rose-500/10' : 'text-neon-cyan hover:bg-neon-cyan/10'}`}>
      {children}
    </button>
  )
}

type Act = (fn: () => Promise<unknown>, success?: string) => Promise<boolean>

function SquadModal({ team, max, onClose, act, onRename }: {
  team: Team | null; max: number; onClose: () => void; act: Act; onRename: (p: { id: string; name: string }) => void
}) {
  const [text, setText] = useState('')
  if (!team) return null
  const names = text.split(/\n|,/).map((n) => n.trim()).filter(Boolean)
  const room = max - team.players.length

  return (
    <Modal open onClose={onClose} title={`${team.name} squad`} size="lg">
      <div className="space-y-5">
        {room > 0 ? (
          <form className="space-y-3" onSubmit={(e) => {
            e.preventDefault()
            if (!names.length) return
            act(() => api.post(`/teams/${team.id}/players/`, { names }), `Added ${names.length} player${names.length === 1 ? '' : 's'} to ${team.name}`).then((ok) => ok && setText(''))
          }}>
            <label className="block text-sm text-ink-300" htmlFor="squad-names">
              Add players — one name per line (or separated by commas). {room} place{room === 1 ? '' : 's'} left.
            </label>
            <textarea id="squad-names" value={text} onChange={(e) => setText(e.target.value)} rows={4}
              placeholder={'Rohit\nVirat\nSurya'}
              className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-neon-cyan/40" />
            <Button type="submit" disabled={!names.length || names.length > room} className="w-full">
              {names.length > room ? `Only ${room} more allowed` : `Add ${names.length || ''} player${names.length === 1 ? '' : 's'}`}
            </Button>
          </form>
        ) : (
          <p className="text-sm text-emerald-300">The squad is full ({max} players).</p>
        )}
        <ul className="divide-y divide-white/5">
          {team.players.map((p) => (
            <li key={p.id} className="flex items-center justify-between py-2.5">
              <span>{p.name}</span>
              <span className="flex gap-1">
                <IconBtn label="Rename" onClick={() => onRename(p)}><Pencil className="w-4 h-4" /></IconBtn>
                <IconBtn label="Remove" danger onClick={() => {
                  if (window.confirm(`Remove ${p.name} from ${team.name}?`)) act(() => api.delete(`/players/${p.id}/`), 'Player removed')
                }}><X className="w-4 h-4" /></IconBtn>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  )
}

function toLocalInput(iso: string | null) {
  if (!iso) return ''
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

function ScheduleModal({ match, onClose, act, busy }: { match: Match | null; onClose: () => void; act: Act; busy: boolean }) {
  const [when, setWhen] = useState('')
  const [venue, setVenue] = useState('')
  useEffect(() => {
    setWhen(toLocalInput(match?.scheduled_at ?? null))
    setVenue(match?.venue ?? '')
  }, [match])
  if (!match) return null
  return (
    <Modal open onClose={onClose} title={`Match ${match.match_number}: time & ground`} size="sm">
      <form className="space-y-4" onSubmit={(e) => {
        e.preventDefault()
        act(() => api.patch(`/matches/${match.id}/`, { scheduled_at: when ? new Date(when).toISOString() : null, venue }), 'Saved')
          .then((ok) => ok && onClose())
      }}>
        <p className="text-sm text-ink-400">{match.team1_name} vs {match.team2_name}</p>
        <Input label="Start time" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
        <Input label="Ground / venue" value={venue} onChange={(e) => setVenue(e.target.value)} maxLength={100} placeholder="e.g. Sector 9 park" />
        <Button type="submit" loading={busy} className="w-full">Save</Button>
      </form>
    </Modal>
  )
}

function SettingsPanel({ tournament, scorers, busy, registrationLink, onCopy, act, onDeleted }: {
  tournament: Tournament; scorers: Scorer[]; busy: boolean; registrationLink: string
  onCopy: (text: string, what: string) => void; act: Act; onDeleted: () => void
}) {
  const id = tournament.id
  const isSetup = tournament.status === 'SETUP'
  const [form, setForm] = useState<TournamentFormValues>({
    name: tournament.name, overs: tournament.overs, total_teams: tournament.total_teams,
    players_per_team: tournament.players_per_team, pool_count: tournament.pool_count,
    max_overs_per_bowler: tournament.max_overs_per_bowler, third_place_match: tournament.third_place_match,
  })
  const [scorerEmail, setScorerEmail] = useState('')

  const changedFormat = (['overs', 'total_teams', 'players_per_team', 'pool_count'] as const)
    .filter((k) => form[k] !== tournament[k])

  return (
    <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <div className="space-y-6">
        <div className="glass rounded-2xl p-5 space-y-4">
          <h2 className="font-display font-semibold text-lg">Team self-registration</h2>
          <p className="text-sm text-ink-400">Captains can register their team and squad from a link — no account needed. It closes automatically when fixtures are generated.</p>
          {isSetup ? (
            <>
              <label className="flex items-center gap-3 cursor-pointer">
                <input type="checkbox" className="w-5 h-5 accent-cyan-400" checked={tournament.registration_open}
                  onChange={(e) => act(() => api.patch(`/tournaments/${id}/`, { registration_open: e.target.checked }),
                    e.target.checked ? 'Registration is open' : 'Registration closed')} />
                <span>{tournament.registration_open ? 'Open — captains can register' : 'Closed'}</span>
              </label>
              {tournament.registration_open && (
                <div className="flex gap-2">
                  <input readOnly value={registrationLink} className="flex-1 min-w-0 bg-ink-900 border border-white/10 rounded-xl px-3 py-2 text-sm text-ink-300" />
                  <Button variant="secondary" onClick={() => onCopy(registrationLink, 'Registration link')}><Copy className="w-4 h-4" /> Copy</Button>
                </div>
              )}
            </>
          ) : (
            <p className="text-sm text-ink-500">Closed — fixtures have been generated.</p>
          )}
        </div>

        <div className="glass rounded-2xl p-5 space-y-4">
          <h2 className="font-display font-semibold text-lg flex items-center gap-2"><Users className="w-5 h-5" /> Scorers</h2>
          <p className="text-sm text-ink-400">Scorers can do the toss and score matches on their own phones. They can't change teams or settings. They need an account first.</p>
          <form className="flex gap-2" onSubmit={(e) => {
            e.preventDefault()
            act(() => api.post(`/tournaments/${id}/scorers/`, { email: scorerEmail }), 'Scorer added').then((ok) => ok && setScorerEmail(''))
          }}>
            <input type="email" required value={scorerEmail} onChange={(e) => setScorerEmail(e.target.value)} placeholder="scorer@example.com"
              className="flex-1 min-w-0 bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-neon-cyan/40" />
            <Button type="submit" loading={busy}>Add</Button>
          </form>
          {scorers.length > 0 && (
            <ul className="divide-y divide-white/5">
              {scorers.map((s) => (
                <li key={s.id} className="flex items-center justify-between py-2 text-sm">
                  <span>{s.name || s.username} <span className="text-ink-500">· @{s.username} · {s.email}</span></span>
                  <IconBtn label="Remove scorer" danger onClick={() => act(() => api.delete(`/tournaments/${id}/scorers/`, { data: { user_id: s.id } }), 'Scorer removed')}>
                    <X className="w-4 h-4" />
                  </IconBtn>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="space-y-6">
        <form className="glass rounded-2xl p-5 space-y-5" onSubmit={(e) => {
          e.preventDefault()
          const payload: Partial<TournamentFormValues> = { ...form }
          if (!isSetup) changedFormat.forEach((k) => delete payload[k])
          act(() => api.patch(`/tournaments/${id}/`, payload), 'Settings saved')
        }}>
          <h2 className="font-display font-semibold text-lg">Tournament settings</h2>
          <TournamentForm value={form} onChange={setForm} locked={!isSetup} />
          <Button type="submit" loading={busy} className="w-full">Save settings</Button>
        </form>

        <div className="rounded-2xl border border-rose-500/20 bg-rose-500/[.04] p-5 space-y-4">
          <h2 className="font-display font-semibold text-lg text-rose-300">Danger zone</h2>
          {!isSetup && (
            <div className="space-y-2">
              <p className="text-sm text-ink-300">Reset deletes every match and score and goes back to team registration. Teams and players are kept.</p>
              <Button variant="secondary" onClick={() => {
                const typed = window.prompt(`Type RESET to delete all ${tournament.name} matches and scores.`)
                if (typed === 'RESET') act(() => api.post(`/tournaments/${id}/reset/`, { confirm: true }), 'Tournament reset')
              }}>Reset tournament</Button>
            </div>
          )}
          <div className="space-y-2">
            <p className="text-sm text-ink-300">Delete hides the tournament from everyone, including the public page.</p>
            <Button variant="danger" onClick={() => {
              if (!window.confirm(`Delete ${tournament.name}? This can't be undone from the app.`)) return
              api.delete(`/tournaments/${id}/`)
                .then(() => { toast.success('Tournament deleted'); onDeleted() })
                .catch((err) => toast.error(apiError(err)))
            }}><Trash2 className="w-4 h-4" /> Delete tournament</Button>
          </div>
        </div>
      </div>
    </section>
  )
}
