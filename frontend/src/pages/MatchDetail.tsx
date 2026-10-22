import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import { ExternalLink, Radio, Star, Trophy } from 'lucide-react'
import api, { apiError } from '../services/api'
import type { LiveState } from '../types'
import { Navbar } from '../components/layout/Navbar'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Modal } from '../components/ui/Modal'
import { PageLoader } from '../components/ui/Spinner'
import { TeamBadge } from '../components/ui/TeamBadge'
import { InningsScorecard } from '../components/match/Scorecard'
import { DONE_STATUSES, LIVE_STATUSES, STAGE_LABEL, formatDateTime, oversText, playerMapOf } from '../lib/cricket'
import { useLiveUpdates } from '../lib/live'

export default function MatchDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const [state, setState] = useState<LiveState | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [tossWinner, setTossWinner] = useState('')
  const [tossDecision, setTossDecision] = useState<'BAT' | 'BOWL'>('BAT')
  const [recommended, setRecommended] = useState<{ id: string; name: string } | null>(null)
  const [showMom, setShowMom] = useState(false)
  const [superOver, setSuperOver] = useState({ team1_runs: '', team2_runs: '' })
  const [overs, setOvers] = useState('')
  const [quickSuperOver, setQuickSuperOver] = useState(false)

  const load = useCallback(async () => {
    if (!id) return
    try {
      const res = await api.get<LiveState>(`/matches/${id}/live/`)
      setState(res.data)
      setOvers(String(res.data.match.overs ?? ''))
      if (DONE_STATUSES.has(res.data.match.status)) {
        api.get(`/matches/${id}/mom/`).then((r) => setRecommended(r.data.player)).catch(() => {})
      }
    } catch (err) {
      toast.error(apiError(err, 'Could not load the match.'))
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => { load() }, [load])
  useLiveUpdates('match', id, load)
  const playerMap = useMemo(() => (state ? playerMapOf(state.teams) : {}), [state])

  if (loading) return <PageLoader />
  if (!state) return <div className="min-h-screen bg-ink-950 text-white p-10">Match not found.</div>

  const { match } = state
  const teamMap = Object.fromEntries(state.teams.map((t) => [t.id, t]))
  const live = LIVE_STATUSES.has(match.status)
  const done = DONE_STATUSES.has(match.status)
  const ballsBowled = state.innings.some((b) => b.balls.length > 0)
  const canToss = state.can_score && (match.status === 'SCHEDULED' || (match.status === 'TOSS' && !ballsBowled))
  const needsSuperOver = state.can_score && match.status === 'COMPLETED' && !match.winner && match.stage !== 'POOL'
  // ICC: whoever batted second last time bats first in the (next) super over.
  const lastBattingSecond = state.innings[state.innings.length - 1]?.innings.batting_team
  const mom = match.mom_player ? playerMap[match.mom_player] : null

  async function act(fn: () => Promise<unknown>, success: string) {
    setBusy(true)
    try {
      await fn()
      toast.success(success)
      await load()
      return true
    } catch (err) {
      toast.error(apiError(err))
      return false
    } finally {
      setBusy(false)
    }
  }

  const teamScore = (teamId: string) => {
    const b = state.innings.find((x) => x.innings.batting_team === teamId && x.balls.length > 0)
    return b ? `${b.innings.total_runs}/${b.innings.total_wickets} (${b.innings.total_overs})` : null
  }

  const teamBlock = (tid: string) => (
    <div className="flex flex-col items-center text-center gap-2">
      <TeamBadge name={teamMap[tid]?.name} size="lg" />
      <p className="font-display font-bold text-lg leading-tight">{teamMap[tid]?.name}</p>
      <p className="tabular-nums text-xl font-bold text-neon-cyan min-h-[28px]">{teamScore(tid) ?? ''}</p>
      {match.winner === tid && <Trophy className="w-5 h-5 text-neon-amber" />}
    </div>
  )

  return (
    <div className="min-h-screen bg-ink-950 text-white">
      <Navbar breadcrumbs={[
        { label: 'My tournaments', href: '/dashboard' },
        { label: state.tournament.name, href: `/tournaments/${match.tournament}` },
        { label: `Match ${match.match_number}` },
      ]} />

      <main className="max-w-3xl mx-auto px-4 py-6 space-y-6">
        {/* Header */}
        <section className="glass rounded-3xl p-5 md:p-8">
          <div className="flex items-center justify-between mb-6 text-sm text-ink-400">
            <span>Match {match.match_number} · {STAGE_LABEL[match.stage]} · {oversText(match.effective_overs)}</span>
            <Badge status={match.status} />
          </div>
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-4">
            {teamBlock(match.team1)}
            <span className="text-ink-600 font-bold">vs</span>
            {teamBlock(match.team2)}
          </div>
          {state.dls && (
            <p className="mt-4 text-center text-sm text-amber-200">
              Rain-affected (DLS): {state.dls.target ? `target ${state.dls.target} from ${state.dls.team2_balls} balls` : 'target revised when the first innings ends'}
            </p>
          )}
          {match.result_summary && (
            <p className="mt-6 text-center rounded-xl bg-emerald-500/10 border border-emerald-500/20 py-3 text-emerald-300 font-semibold">{match.result_summary}</p>
          )}
          {match.toss_winner && (
            <p className="mt-4 text-center text-sm text-ink-400">
              {teamMap[match.toss_winner]?.name} won the toss and chose to {match.toss_decision === 'BAT' ? 'bat' : 'bowl'} first
            </p>
          )}
          {(match.scheduled_at || match.venue) && (
            <p className="mt-2 text-center text-sm text-ink-500">{[formatDateTime(match.scheduled_at), match.venue].filter(Boolean).join(' · ')}</p>
          )}
          <div className="flex flex-wrap justify-center gap-3 mt-6">
            {live && state.can_score && (
              <Link to={`/matches/${id}/live`} className="inline-flex items-center gap-2 bg-live hover:bg-live-glow text-white px-6 py-3 rounded-xl font-semibold">
                <Radio className="w-5 h-5" /> {match.status === 'TOSS' ? 'Start scoring' : 'Open scoring'}
              </Link>
            )}
            <Link to={`/m/${id}`} className="inline-flex items-center gap-2 bg-white/5 hover:bg-white/10 px-5 py-3 rounded-xl">
              <ExternalLink className="w-4 h-4" /> Spectator view
            </Link>
          </div>
        </section>

        {/* Toss */}
        {canToss && (
          <section className="glass rounded-3xl p-5 md:p-6 space-y-5">
            <h2 className="font-display font-semibold text-lg">{match.status === 'TOSS' ? 'Redo the toss' : 'Toss'}</h2>
            {match.status === 'SCHEDULED' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <Input label="Overs for this match" type="number" min={1} max={50} value={overs}
                  placeholder={String(match.effective_overs)}
                  onChange={(e) => setOvers(e.target.value)} hint="Reduce for rain or a late start" />
                <Button variant="secondary" disabled={!state.is_owner} loading={busy}
                  onClick={() => act(() => api.patch(`/matches/${id}/`, { overs: overs ? Number(overs) : null }), 'Overs updated')}>
                  Save overs
                </Button>
              </div>
            )}
            <div>
              <p className="text-sm text-ink-300 mb-2">Who won the toss?</p>
              <div className="grid grid-cols-2 gap-3">
                {[match.team1, match.team2].map((tid) => (
                  <button key={tid} type="button" onClick={() => setTossWinner(tid)}
                    className={`py-4 px-3 rounded-2xl border-2 font-semibold transition ${tossWinner === tid ? 'border-neon-cyan bg-neon-cyan/10' : 'border-white/10 bg-white/[.02] text-ink-300'}`}>
                    {teamMap[tid]?.name}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="text-sm text-ink-300 mb-2">They chose to…</p>
              <div className="grid grid-cols-2 gap-3">
                {(['BAT', 'BOWL'] as const).map((d) => (
                  <button key={d} type="button" onClick={() => setTossDecision(d)}
                    className={`py-4 rounded-2xl border-2 font-semibold transition ${tossDecision === d ? 'border-neon-cyan bg-neon-cyan/10' : 'border-white/10 bg-white/[.02] text-ink-300'}`}>
                    {d === 'BAT' ? 'Bat first' : 'Bowl first'}
                  </button>
                ))}
              </div>
            </div>
            <Button size="lg" className="w-full" disabled={!tossWinner} loading={busy}
              onClick={() => act(() => api.post(`/matches/${id}/toss/`, { toss_winner_id: tossWinner, decision: tossDecision }), 'Toss saved')}>
              Save toss
            </Button>
          </section>
        )}

        {/* Super over */}
        {needsSuperOver && (
          <section className="rounded-3xl border border-neon-amber/30 bg-neon-amber/[.05] p-5 md:p-6 space-y-4">
            <h2 className="font-display font-semibold text-lg">Super over</h2>
            <p className="text-sm text-ink-300">
              The match is tied. Each side gets one over (two wickets and they're out); {teamMap[lastBattingSecond]?.name} bat first.
              If it's tied again, play another.
            </p>
            {(match.super_overs ?? []).map((so) => (
              <p key={so.id} className="text-sm text-ink-400">Super over {so.round}: {teamMap[match.team1]?.name} {so.team1_runs} – {so.team2_runs} {teamMap[match.team2]?.name}</p>
            ))}
            <Button size="lg" className="w-full" loading={busy} onClick={() =>
              act(() => api.post(`/matches/${id}/super-over/start/`), 'Super over started').then((ok) => ok && navigate(`/matches/${id}/live`))
            }>
              Score the super over ball by ball
            </Button>
            <button type="button" className="text-sm text-ink-400 underline" onClick={() => setQuickSuperOver((v) => !v)}>
              {quickSuperOver ? 'Hide' : 'Already played it? Just enter the result'}
            </button>
            {quickSuperOver && <form className="grid grid-cols-2 gap-3" onSubmit={(e) => {
              e.preventDefault()
              act(() => api.post(`/matches/${id}/super-over/`, {
                team1_runs: Number(superOver.team1_runs), team2_runs: Number(superOver.team2_runs),
              }), 'Super over saved').then((ok) => ok && setSuperOver({ team1_runs: '', team2_runs: '' }))
            }}>
              <Input label={`${teamMap[match.team1]?.name} runs`} type="number" min={0} required value={superOver.team1_runs}
                onChange={(e) => setSuperOver({ ...superOver, team1_runs: e.target.value })} />
              <Input label={`${teamMap[match.team2]?.name} runs`} type="number" min={0} required value={superOver.team2_runs}
                onChange={(e) => setSuperOver({ ...superOver, team2_runs: e.target.value })} />
              <Button type="submit" loading={busy} className="col-span-2">Save super over</Button>
            </form>}
          </section>
        )}

        {/* Man of the match */}
        {(match.status === 'COMPLETED' || mom) && (
          <section className="glass rounded-3xl p-5 md:p-6 flex items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-full bg-neon-amber/20 flex items-center justify-center"><Star className="w-6 h-6 text-neon-amber" /></div>
              <div>
                <p className="text-sm text-ink-400">Player of the match</p>
                <p className="font-display font-bold text-lg">{mom?.name ?? 'Not chosen yet'}</p>
              </div>
            </div>
            {state.is_owner && <Button variant="secondary" onClick={() => setShowMom(true)}>{mom ? 'Change' : 'Choose'}</Button>}
          </section>
        )}

        {/* Organizer decisions */}
        {state.is_owner && !done && (
          <section className="glass rounded-3xl p-5 md:p-6 space-y-4">
            <h2 className="font-display font-semibold text-lg">Match decisions</h2>
            <p className="text-sm text-ink-400">Use these only if the match can't be played or finished normally.</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[match.team1, match.team2].map((tid) => (
                <Button key={tid} variant="outline" loading={busy} onClick={() => {
                  const name = teamMap[tid]?.name
                  if (window.confirm(`${name} forfeits — the other team wins and gets 2 points. Continue?`)) {
                    act(() => api.post(`/matches/${id}/forfeit/`, { forfeiting_team_id: tid }), 'Forfeit recorded')
                  }
                }}>{teamMap[tid]?.name} forfeits</Button>
              ))}
              <Button variant="outline" className="sm:col-span-2" loading={busy} onClick={() => {
                const msg = 'Stop the match here (no more play possible)?\n\nDuring the chase, once enough overs have been bowled, '
                  + 'the DLS par score decides the winner. Otherwise it is no result (a point each in a league match).'
                if (window.confirm(msg)) act(() => api.post(`/matches/${id}/abandon/`), 'Match stopped')
              }}>Stop the match (rain / bad light)</Button>
            </div>
          </section>
        )}

        {/* Scorecards */}
        {state.innings.filter((b) => b.balls.length > 0 && !b.innings.super_over).map((b) => (
          <InningsScorecard key={b.innings.id} bundle={b} teamMap={teamMap} playerMap={playerMap} live={live} />
        ))}
        {state.innings.some((b) => b.innings.super_over && b.balls.length > 0) && (
          <h2 className="font-display font-semibold text-lg pt-2">Super over</h2>
        )}
        {state.innings.filter((b) => b.balls.length > 0 && b.innings.super_over).map((b) => (
          <InningsScorecard key={b.innings.id} bundle={b} teamMap={teamMap} playerMap={playerMap} live={live} />
        ))}
      </main>

      <Modal open={showMom} onClose={() => setShowMom(false)} title="Player of the match">
        <div className="space-y-5">
          {recommended && <p className="text-sm text-ink-300">Suggested from MVP points: <strong className="text-neon-amber">{recommended.name}</strong></p>}
          {[match.team1, match.team2].map((tid) => (
            <div key={tid}>
              <p className="text-sm text-ink-500 mb-2">{teamMap[tid]?.name}</p>
              <div className="grid grid-cols-2 gap-2">
                {(teamMap[tid]?.players ?? []).map((p) => (
                  <button key={p.id} disabled={busy}
                    onClick={() => act(() => api.patch(`/matches/${id}/mom/override/`, { mom_player_id: p.id }), 'Saved').then((ok) => ok && setShowMom(false))}
                    className={`text-left px-3 py-2.5 rounded-xl text-sm border transition flex justify-between ${p.id === match.mom_player ? 'bg-neon-amber text-ink-950 border-neon-amber' : 'border-white/10 hover:border-white/30'}`}>
                    <span className="truncate">{p.name}</span>
                    {p.id === recommended?.id && <Star className="w-4 h-4 shrink-0" />}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </Modal>
    </div>
  )
}
