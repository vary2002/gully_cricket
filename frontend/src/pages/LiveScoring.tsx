import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import { ArrowLeft, ArrowLeftRight, CloudOff, CloudRain, History, Radio, Undo2, Wifi, WifiOff } from 'lucide-react'
import api, { apiError } from '../services/api'
import type { Ball, BallEvents, ExtraType, LiveState, Player, WicketType } from '../types'
import { type BallInput, type QueuedAction, applyAction, isNetworkError, loadQueue, sameDelivery, saveQueue } from '../lib/offlineScoring'
import { PageLoader } from '../components/ui/Spinner'
import { Modal } from '../components/ui/Modal'
import { Button } from '../components/ui/Button'
import { BALL_TONE_CLASS, WICKET_LABEL, ballLabel, ballPosition, ballTone, chaseInfo, inningsLabel, isLegal, oversText, oversToBalls, runRate } from '../lib/cricket'
import { computeBatting, computeBowling } from '../lib/matchStats'
import { useLiveUpdates } from '../lib/live'

type Slot = 'striker' | 'non_striker' | 'bowler'
const SLOT_LABEL: Record<Slot, string> = { striker: 'Striker', non_striker: 'Non-striker', bowler: 'Bowler' }
const EXTRA_LABEL: Record<ExtraType, string> = { WIDE: 'Wide', NO_BALL: 'No-ball', BYE: 'Bye', LEG_BYE: 'Leg-bye' }

export default function LiveScoring() {
  const { id } = useParams<{ id: string }>()
  const [serverState, setServerState] = useState<LiveState | null>(null)
  // Balls / crease changes saved on this phone while offline, oldest first.
  const [queue, setQueue] = useState<QueuedAction[]>(() => loadQueue(id))
  const [syncing, setSyncing] = useState(false)
  const flushing = useRef(false)
  // What the scorer sees: the server's state with any unsynced actions applied on top.
  const state = useMemo(() => (serverState ? queue.reduce(applyAction, serverState) : null), [serverState, queue])
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [picker, setPicker] = useState<Slot | null>(null)
  const [extra, setExtra] = useState<ExtraType | null>(null)
  const [showWicket, setShowWicket] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  // At the innings break, wait for the scorer to tap "Start the chase" before asking for openers.
  const [chaseStarted, setChaseStarted] = useState(false)
  const [showRain, setShowRain] = useState(false)

  const load = useCallback(async () => {
    if (!id) return
    try {
      const res = await api.get<LiveState>(`/matches/${id}/live/`)
      setServerState(res.data)
    } catch (err) {
      toast.error(apiError(err, 'Could not load the match.'))
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => { load() }, [load])
  const { connected } = useLiveUpdates('match', id, load, { fallbackMs: 10000 })

  /** Replay saved actions in order. Stops (keeping the rest) on no signal or a rejection. */
  const flush = useCallback(async () => {
    if (!id || flushing.current) return
    let pending = loadQueue(id)
    if (!pending.length) return
    flushing.current = true
    setSyncing(true)
    try {
      while (pending.length) {
        const action = pending[0]
        try {
          if (action.kind === 'ball') {
            const res = await api.post(`/matches/${id}/ball/`, { ...action.input, expected_sequence: action.expected })
            setServerState(res.data.state)
          } else {
            const res = await api.post<LiveState>(`/matches/${id}/crease/`, action.body)
            setServerState(res.data)
          }
        } catch (err: any) {
          if (isNetworkError(err)) return // still offline: try again later
          if (action.kind === 'ball' && err.response.status === 409) {
            const live = (await api.get<LiveState>(`/matches/${id}/live/`)).data
            setServerState(live)
            const bundle = live.innings.find((b) => b.innings.innings_number === action.innings)
            if (!sameDelivery(bundle?.balls[action.expected], action.input)) {
              toast.error('Someone else scored this match while you were offline. Check your saved balls, then sync or discard them.', { duration: 9000 })
              return
            }
            // The ball reached the server before the signal dropped: skip it.
          } else {
            toast.error(`A saved ${action.kind === 'ball' ? 'ball' : 'player change'} was rejected: ${apiError(err)}`, { duration: 9000 })
            return
          }
        }
        pending = pending.slice(1)
        saveQueue(id, pending)
        setQueue(pending)
      }
      toast.success('Saved balls synced')
    } finally {
      flushing.current = false
      setSyncing(false)
    }
  }, [id])

  useEffect(() => { if (connected) flush() }, [connected, flush])
  useEffect(() => {
    const onOnline = () => flush()
    window.addEventListener('online', onOnline)
    const timer = window.setInterval(() => { if (loadQueue(id).length) flush() }, 15000)
    return () => {
      window.removeEventListener('online', onOnline)
      window.clearInterval(timer)
    }
  }, [flush, id])

  // ── Derived state ──
  const derived = useMemo(() => {
    if (!state) return null
    const number = state.active_innings ?? (state.innings.find((b) => b.balls.length)?.innings.innings_number ?? 1)
    const bundle = state.innings.find((b) => b.innings.innings_number === number) ?? state.innings[0]
    if (!bundle) return null
    const inn = bundle.innings
    const teamMap = Object.fromEntries(state.teams.map((t) => [t.id, t]))
    const batting = teamMap[inn.batting_team]
    const bowling = teamMap[inn.bowling_team]
    const out = new Set(bundle.balls.filter((b) => b.is_wicket && b.dismissed_player).map((b) => b.dismissed_player!))
    const legal = bundle.balls.filter(isLegal).length
    const overIdx = Math.floor(legal / 6)
    let overBalls = bundle.balls.filter((b) => b.over_number === overIdx)
    let overLabel = `Over ${overIdx + 1}`
    if (!overBalls.length && legal > 0) {
      overBalls = bundle.balls.filter((b) => b.over_number === overIdx - 1)
      overLabel = `Over ${overIdx} complete`
    }
    const lastOverBowler = legal && legal % 6 === 0 ? [...bundle.balls].reverse().find(isLegal)?.bowler ?? null : null
    const batters = computeBatting(bundle.balls, batting?.players ?? [], {}, { striker: inn.striker, non_striker: inn.non_striker })
    const bowlers = computeBowling(bundle.balls, bowling?.players ?? [])
    return { bundle, inn, batting, bowling, out, legal, overBalls, overLabel, lastOverBowler, batters, bowlers }
  }, [state])

  // Ask for whoever is missing at the crease.
  useEffect(() => {
    if (!state || !derived || picker || showWicket || extra) return
    const { inn } = derived
    const live = ['TOSS', 'IN_PROGRESS', 'INNINGS_BREAK'].includes(state.match.status) && !inn.is_completed
    if (!live || !state.can_score) return
    if (state.match.status === 'INNINGS_BREAK' && !chaseStarted) return
    if (!inn.striker) setPicker('striker')
    else if (!inn.non_striker) setPicker('non_striker')
    else if (!inn.bowler) setPicker('bowler')
  }, [state, derived, picker, showWicket, extra, chaseStarted])

  if (loading) return <PageLoader />
  if (!state || !derived) {
    return (
      <div className="min-h-screen bg-ink-950 text-white flex items-center justify-center p-6 text-center">
        <div>
          <p className="text-xl font-bold mb-2">Couldn't load this match</p>
          <Button onClick={load}>Try again</Button>
        </div>
      </div>
    )
  }

  function enqueue(action: QueuedAction) {
    const next = [...queue, action]
    saveQueue(id!, next)
    setQueue(next)
    toast('No signal: saved on this phone. It will sync automatically.', { id: 'offline', icon: '📵' })
  }

  async function startSuperOver() {
    setSending(true)
    try {
      await api.post(`/matches/${id}/super-over/start/`)
      await load()
      toast.success('Super over — pick the batters and the bowler')
    } catch (err) {
      toast.error(apiError(err))
    } finally {
      setSending(false)
    }
  }

  async function undo() {
    if (queue.length) {
      const next = queue.slice(0, -1)
      saveQueue(id!, next)
      setQueue(next)
      toast.success('Removed the last unsynced entry')
      return
    }
    setSending(true)
    try {
      const res = await api.post(`/matches/${id}/undo-ball/`)
      setServerState(res.data.state)
      toast.success(res.data.undone_ball?.cancelled_super_over ? 'Super over cancelled' : 'Last ball undone')
    } catch (err) {
      toast.error(apiError(err))
    } finally {
      setSending(false)
    }
  }

  const { match } = state
  const { bundle, inn, batting, bowling, out, overBalls, overLabel, lastOverBowler, batters, bowlers } = derived
  const status = match.status

  if (!state.can_score) {
    return <Shell id={id!} title={`${match.team1_name} vs ${match.team2_name}`}>
      <p className="text-center text-ink-300 p-8">Only the organizer or a scorer can score this match. <Link to={`/m/${id}`} className="text-neon-cyan underline">Watch it live</Link>.</p>
    </Shell>
  }
  if (status === 'SCHEDULED') {
    return <Shell id={id!} title="Toss first">
      <div className="p-8 text-center space-y-4">
        <p className="text-ink-300">Record the toss before scoring.</p>
        <Link to={`/matches/${id}`} className="inline-block bg-white text-ink-950 px-5 py-3 rounded-xl font-semibold">Go to the toss</Link>
      </div>
    </Shell>
  }
  if (['COMPLETED', 'FORFEITED', 'ABANDONED'].includes(status)) {
    const tiedKO = status === 'COMPLETED' && !match.winner && match.stage !== 'POOL'
    return <Shell id={id!} title="Match finished">
      <div className="px-6 pt-20 pb-6 text-center space-y-5">
        <p className="text-2xl font-display font-bold">{match.result_summary || 'Finished'}</p>
        {state.innings.filter((b) => b.balls.length > 0).map((b) => (
          <p key={b.innings.id} className="text-ink-300">
            {b.innings.super_over ? `${inningsLabel(b.innings)} · ` : ''}
            {state.teams.find((t) => t.id === b.innings.batting_team)?.name}: <strong>{b.innings.total_runs}/{b.innings.total_wickets}</strong> ({b.innings.total_overs})
          </p>
        ))}
        <div className="flex flex-col gap-3 max-w-xs mx-auto">
          {tiedKO && (
            <Button size="lg" loading={sending} onClick={startSuperOver}>Start the super over</Button>
          )}
          <Link to={`/matches/${id}`} className={tiedKO ? 'text-ink-300 underline' : 'bg-white text-ink-950 px-5 py-3 rounded-xl font-semibold'}>
            {tiedKO ? 'Or enter the super-over result on the match page' : 'Match page & player of the match'}
          </Link>
          {status === 'COMPLETED' && (
            <Button variant="secondary" loading={sending} onClick={() => undo()}><Undo2 className="w-4 h-4" /> Undo</Button>
          )}
          <Link to={`/tournaments/${match.tournament}`} className="text-ink-400 underline">Back to tournament</Link>
        </div>
      </div>
    </Shell>
  }

  const creaseReady = !!(inn.striker && inn.non_striker && inn.bowler)
  const canBowl = creaseReady && !sending && !inn.is_completed
  const striker = batters.find((b) => b.id === inn.striker)
  const nonStriker = batters.find((b) => b.id === inn.non_striker)
  const bowlerRow = bowlers.find((b) => b.id === inn.bowler)
  const name = (pid: string | null) => [...(batting?.players ?? []), ...(bowling?.players ?? [])].find((p) => p.id === pid)?.name
  const chase = chaseInfo(inn, state.target, state.balls_allowed)
  const balls = oversToBalls(inn.total_overs)

  async function send(input: BallInput) {
    const queued: QueuedAction = { kind: 'ball', input, innings: inn.innings_number, expected: bundle.balls.length }
    if (queue.length || !navigator.onLine) return enqueue(queued) // keep strict order
    setSending(true)
    try {
      const res = await api.post<{ state: LiveState; events: BallEvents }>(`/matches/${id}/ball/`, {
        ...input, expected_sequence: bundle.balls.length,
      })
      setServerState(res.data.state)
      const ev = res.data.events
      if (ev.match_complete) { toast.dismiss(); toast.success('Match finished!') }
      else if (ev.innings_complete) toast.success('Innings over. Pick the openers for the chase.')
      else if (ev.over_complete) toast('Over complete — choose the next bowler', { icon: '🔁' })
    } catch (err: any) {
      if (isNetworkError(err)) enqueue(queued)
      else if (err?.response?.status === 409) {
        toast('Score was updated on another device — refreshed.', { icon: '🔄' })
        await load()
      } else toast.error(apiError(err, 'Ball not saved.'))
    } finally {
      setSending(false)
    }
  }

  async function setCrease(body: Extract<QueuedAction, { kind: 'crease' }>['body']) {
    if (queue.length || !navigator.onLine) {
      enqueue({ kind: 'crease', body })
      return true
    }
    setSending(true)
    try {
      const res = await api.post<LiveState>(`/matches/${id}/crease/`, body)
      setServerState(res.data)
      return true
    } catch (err) {
      if (isNetworkError(err)) {
        enqueue({ kind: 'crease', body })
        return true
      }
      toast.error(apiError(err))
      return false
    } finally {
      setSending(false)
    }
  }

  async function rewind(ball: Ball) {
    if (queue.length) {
      toast.error('Sync or discard the balls saved on this phone first.')
      return
    }
    if (!window.confirm(`Go back to ball ${ballPosition(ball)}? Every ball after it will be deleted.`)) return
    setSending(true)
    try {
      const res = await api.post(`/matches/${id}/revert-ball/`, { ball_id: ball.id })
      setServerState(res.data.state)
      setShowHistory(false)
      toast.success(`Removed ${res.data.removed} ball(s)`)
    } catch (err) {
      toast.error(apiError(err))
    } finally {
      setSending(false)
    }
  }

  const dlsTag = state.dls?.target && !inn.super_over ? ' (DLS)' : ''
  const statusLine = chase
    ? `Need ${chase.need}${dlsTag} from ${chase.ballsLeft} ball${chase.ballsLeft === 1 ? '' : 's'} · RRR ${chase.rrr}`
    : status === 'INNINGS_BREAK' && state.target
      ? `Innings break · target ${state.target}${dlsTag}`
      : `CRR ${runRate(inn.total_runs, balls)} · ${oversText(state.overs)}`

  async function rainAction(fn: () => Promise<unknown>, success: string) {
    if (queue.length || !navigator.onLine) {
      toast.error('Get back online first — rain changes need the server to work out the target.')
      return
    }
    setSending(true)
    try {
      await fn()
      await load()
      setShowRain(false)
      toast.dismiss()
      toast.success(success)
    } catch (err) {
      toast.error(apiError(err))
    } finally {
      setSending(false)
    }
  }

  return (
    <Shell id={id!} title={inn.super_over ? `${inningsLabel(inn)} — ${batting?.name}` : `${batting?.name} batting`} right={
      <span className={`flex items-center gap-1 text-xs ${connected ? 'text-emerald-400' : 'text-amber-400'}`} title={connected ? 'Live updates on' : 'Reconnecting'}>
        {connected ? <Wifi className="w-4 h-4" /> : <WifiOff className="w-4 h-4" />}
      </span>
    }>
      {queue.length > 0 && (
        <section className="mx-4 mt-3 rounded-2xl border border-amber-400/40 bg-amber-400/10 p-3 text-sm text-amber-100 space-y-2">
          <p className="flex items-center gap-2 font-semibold">
            <CloudOff className="w-4 h-4" /> {queue.length} {queue.length === 1 ? 'entry' : 'entries'} saved on this phone, not yet synced
          </p>
          <p className="text-amber-200/80">Keep scoring. They upload automatically when the signal is back.</p>
          <div className="flex gap-2">
            <Button size="sm" variant="amber" loading={syncing} onClick={flush}>Sync now</Button>
            <Button size="sm" variant="ghost" onClick={() => {
              if (!window.confirm(`Throw away ${queue.length} unsynced ${queue.length === 1 ? 'entry' : 'entries'}? This can't be undone.`)) return
              saveQueue(id!, [])
              setQueue([])
            }}>Discard</Button>
          </div>
        </section>
      )}
      {inn.is_completed && queue.length > 0 && (
        <p className="mx-4 mt-3 rounded-2xl bg-white/5 p-3 text-sm text-ink-300">
          The innings is over. Get back online so the saved balls sync, then start the next innings.
        </p>
      )}

      {status === 'INNINGS_BREAK' && (() => {
        const first = state.innings.find((b) => b.innings.innings_number === 1)?.innings
        const firstTeam = state.teams.find((t) => t.id === first?.batting_team)?.name
        return (
          <section className="mx-4 mt-4 rounded-3xl border border-neon-amber/30 bg-neon-amber/[.07] p-5 text-center space-y-3">
            <p className="text-xs uppercase tracking-wider text-neon-amber">Innings break</p>
            {first && (
              <p className="text-lg">
                {firstTeam} made <strong className="tabular-nums">{first.total_runs}/{first.total_wickets}</strong>{' '}
                <span className="text-ink-400">({first.total_overs} ov)</span>
              </p>
            )}
            <p className="text-2xl font-display font-bold">
              {batting?.name} need {state.target} to win
            </p>
            <p className="text-sm text-ink-300">from {state.balls_allowed} balls{dlsTag}</p>
            <Button size="lg" className="w-full" onClick={() => { setChaseStarted(true); if (!inn.striker) setPicker('striker') }}>
              Start the chase — pick openers & bowler
            </Button>
          </section>
        )
      })()}

      {inn.super_over > 0 && (
        <p className="mx-4 mt-3 rounded-2xl border border-neon-amber/30 bg-neon-amber/10 px-4 py-2.5 text-sm text-amber-100">
          {inningsLabel(inn)}: one over, two wickets and the innings is over.{' '}
          {state.target ? `${batting?.name} need ${state.target} to win.` : `${batting?.name} bat first.`}
        </p>
      )}

      {/* Score */}
      <section className={`px-4 pt-4 pb-3 text-center ${status === 'INNINGS_BREAK' ? 'hidden' : ''}`}>
        <p className="text-5xl font-display font-bold tabular-nums">{inn.total_runs}/{inn.total_wickets}</p>
        <p className="text-ink-400 mt-1 tabular-nums">{inn.total_overs} of {oversText(state.overs)}</p>
        {state.dls?.par_now != null && !inn.super_over && (
          <p className="text-xs text-ink-400 mt-1">DLS par if play stops now: <strong className="text-white">{state.dls.par_now}</strong></p>
        )}
        <p className="text-sm mt-1 text-neon-amber">{statusLine}</p>
        {bundle.free_hit_next && <p className="inline-block mt-2 px-3 py-1 rounded-full bg-amber-400 text-ink-950 text-sm font-bold">FREE HIT</p>}
      </section>

      {/* Crease */}
      <section className="mx-4 grid grid-cols-2 gap-2">
        {(['striker', 'non_striker'] as const).map((slot) => {
          const row = slot === 'striker' ? striker : nonStriker
          return (
            <button key={slot} onClick={() => setPicker(slot)}
              className={`rounded-2xl p-3 text-left border-2 transition ${inn[slot] ? (slot === 'striker' ? 'border-neon-cyan bg-neon-cyan/10' : 'border-white/15 bg-white/5') : 'border-dashed border-amber-400/60 bg-amber-400/5'}`}>
              <p className="text-xs text-ink-400">{SLOT_LABEL[slot]}{slot === 'striker' ? ' 🏏' : ''}</p>
              <p className="font-semibold truncate">{name(inn[slot]) ?? 'Tap to choose'}</p>
              {row && <p className="text-sm text-ink-300 tabular-nums">{row.runs} ({row.balls})</p>}
            </button>
          )
        })}
        <button onClick={() => setPicker('bowler')}
          className={`col-span-2 rounded-2xl p-3 text-left border-2 flex justify-between items-center ${inn.bowler ? 'border-rose-400/50 bg-rose-500/10' : 'border-dashed border-amber-400/60 bg-amber-400/5'}`}>
          <span>
            <span className="block text-xs text-ink-400">Bowler</span>
            <span className="font-semibold">{name(inn.bowler) ?? 'Tap to choose'}</span>
          </span>
          {bowlerRow && <span className="text-sm text-ink-300 tabular-nums">{bowlerRow.oversText}-{bowlerRow.maidens}-{bowlerRow.runs}-{bowlerRow.wickets}</span>}
        </button>
      </section>

      {/* This over */}
      <section className="mx-4 mt-3 flex items-center gap-2">
        <span className="text-xs text-ink-500 shrink-0 w-24">{overLabel}</span>
        <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
          {overBalls.length === 0 && <span className="text-sm text-ink-600">No balls yet</span>}
          {overBalls.map((b) => (
            <span key={b.id} className={`shrink-0 min-w-9 h-9 px-1.5 rounded-full flex items-center justify-center text-xs font-bold ${BALL_TONE_CLASS[ballTone(b)]}`}>{ballLabel(b)}</span>
          ))}
        </div>
      </section>

      {/* Pad */}
      <section className="p-4 space-y-2">
        <div className="grid grid-cols-4 gap-2">
          {[0, 1, 2, 3].map((r) => (
            <PadButton key={r} disabled={!canBowl} onClick={() => send({ runs: r })}>
              <span className="text-2xl">{r === 0 ? '•' : r}</span><span className="text-[11px] text-ink-400">{r === 0 ? 'dot' : r === 1 ? 'single' : 'runs'}</span>
            </PadButton>
          ))}
          <PadButton disabled={!canBowl} onClick={() => send({ runs: 4 })} className="bg-emerald-600/20 border-emerald-500/40">
            <span className="text-2xl">4</span><span className="text-[11px] text-emerald-300">four</span>
          </PadButton>
          <PadButton disabled={!canBowl} onClick={() => send({ runs: 6 })} className="bg-violet-600/20 border-violet-500/40">
            <span className="text-2xl">6</span><span className="text-[11px] text-violet-300">six</span>
          </PadButton>
          <PadButton disabled={!canBowl} onClick={() => send({ runs: 5 })}>
            <span className="text-2xl">5</span><span className="text-[11px] text-ink-400">runs</span>
          </PadButton>
          <PadButton disabled={!canBowl} onClick={() => setShowWicket(true)} className="bg-rose-600 border-rose-500 text-white">
            <span className="text-xl font-bold">OUT</span>
          </PadButton>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {(Object.keys(EXTRA_LABEL) as ExtraType[]).map((x) => (
            <PadButton key={x} small disabled={!canBowl} onClick={() => setExtra(x)} className="bg-amber-400/10 border-amber-400/30 text-amber-200">
              {EXTRA_LABEL[x]}
            </PadButton>
          ))}
        </div>
        <div className="grid grid-cols-4 gap-2 pt-1">
          <PadButton small disabled={sending || bundle.balls.length === 0 && inn.innings_number === 1} onClick={undo}>
            <Undo2 className="w-4 h-4" /> Undo
          </PadButton>
          <PadButton small disabled={sending || !inn.striker || !inn.non_striker} onClick={() => setCrease({ swap: true })}>
            <ArrowLeftRight className="w-4 h-4" /> Swap ends
          </PadButton>
          <PadButton small onClick={() => setShowHistory(true)}>
            <History className="w-4 h-4" /> Balls
          </PadButton>
          <PadButton small disabled={sending || inn.super_over > 0} onClick={() => setShowRain(true)}>
            <CloudRain className="w-4 h-4" /> Rain
          </PadButton>
        </div>
      </section>

      <Modal open={showRain} onClose={() => setShowRain(false)} title="Rain or delay" size="lg">
        {showRain && (
          <RainSheet
            inningsNumber={inn.innings_number}
            bowled={derived.legal}
            allowed={state.balls_allowed}
            matchOvers={match.effective_overs}
            team2={state.teams.find((t) => t.id !== inn.batting_team && inn.innings_number === 1)?.name ?? batting?.name ?? 'Team 2'}
            minimumOvers={state.dls?.minimum_overs_for_result ?? Math.max(1, Math.ceil(match.effective_overs / 4))}
            busy={sending}
            onReduce={(overs, second) => rainAction(
              () => api.post(`/matches/${id}/reduce-overs/`, { overs, second_innings_overs: second }),
              'Overs changed — the target has been revised',
            )}
            onStop={() => rainAction(() => api.post(`/matches/${id}/abandon/`), 'Match decided')}
          />
        )}
      </Modal>

      {/* Player picker */}
      <Modal open={!!picker} onClose={() => setPicker(null)} title={picker ? `Choose ${SLOT_LABEL[picker].toLowerCase()}` : ''}>
        {picker && (
          <PlayerPicker
            players={picker === 'bowler' ? bowling?.players ?? [] : batting?.players ?? []}
            current={inn[picker]}
            disabled={(p) => {
              if (picker === 'bowler') {
                const quota = state.tournament.max_overs_per_bowler
                const row = bowlers.find((b) => b.id === p.id)
                if (p.id === lastOverBowler && (bowling?.players.length ?? 0) > 1) return 'Bowled the last over'
                if (quota && row && row.legalBalls >= quota * 6 && derived.legal % 6 === 0) return `Bowled ${quota} over(s)`
                return null
              }
              if (out.has(p.id)) return 'Out'
              const other = picker === 'striker' ? inn.non_striker : inn.striker
              if (p.id === other) return 'At the other end'
              return null
            }}
            detail={(p) => {
              if (picker === 'bowler') {
                const r = bowlers.find((b) => b.id === p.id)
                return r ? `${r.oversText} ov · ${r.runs} runs · ${r.wickets} wkt` : 'Not bowled yet'
              }
              const r = batters.find((b) => b.id === p.id)
              return r && r.balls ? `${r.runs} (${r.balls})` : 'Yet to bat'
            }}
            onPick={async (p) => { if (await setCrease({ [`${picker}_id`]: p.id })) setPicker(null) }}
            busy={sending}
          />
        )}
      </Modal>

      {/* Extras */}
      <Modal open={!!extra} onClose={() => setExtra(null)} title={extra ? EXTRA_LABEL[extra] : ''} size="sm">
        {extra && <ExtrasForm extra={extra} busy={sending} onSubmit={(input) => { setExtra(null); send(input) }} />}
      </Modal>

      {/* Wicket */}
      <Modal open={showWicket} onClose={() => setShowWicket(false)} title="Wicket" size="lg">
        {showWicket && (
          <WicketForm
            striker={inn.striker!} nonStriker={inn.non_striker!} name={name}
            fielders={bowling?.players ?? []} bowlerId={inn.bowler} freeHit={bundle.free_hit_next} busy={sending}
            onSubmit={(input) => { setShowWicket(false); send(input) }}
          />
        )}
      </Modal>

      {/* History */}
      <Modal open={showHistory} onClose={() => setShowHistory(false)} title={`This innings (${bundle.balls.length} balls)`} size="lg">
        {bundle.balls.length === 0 ? <p className="text-ink-500">No balls yet.</p> : (
          <ul className="divide-y divide-white/5">
            {[...bundle.balls].reverse().map((b, i) => (
              <li key={b.id} className="py-2.5 flex items-center gap-3">
                <span className="w-10 text-xs text-ink-500 tabular-nums">{ballPosition(b)}</span>
                <span className={`min-w-9 h-9 px-1.5 rounded-full flex items-center justify-center text-xs font-bold ${BALL_TONE_CLASS[ballTone(b)]}`}>{ballLabel(b)}</span>
                <span className="flex-1 text-sm min-w-0 truncate">
                  {name(b.bowler)} to {name(b.striker)}
                  {b.is_wicket && <span className="text-rose-300"> · {name(b.dismissed_player)} {WICKET_LABEL[b.wicket_type ?? '']?.toLowerCase()}</span>}
                </span>
                {i > 0 && !b.id.startsWith('local-') && <button onClick={() => rewind(b)} className="text-xs text-neon-cyan px-2 py-1.5 rounded-lg bg-neon-cyan/10 shrink-0">Back to here</button>}
              </li>
            ))}
          </ul>
        )}
      </Modal>
    </Shell>
  )
}

function RainSheet({ inningsNumber, bowled, allowed, matchOvers, team2, minimumOvers, busy, onReduce, onStop }: {
  inningsNumber: number; bowled: number; allowed: number; matchOvers: number; team2: string
  minimumOvers: number; busy: boolean
  onReduce: (overs: number, secondInningsOvers?: number) => void; onStop: () => void
}) {
  const least = Math.max(1, Math.ceil(bowled / 6))
  const most = Math.ceil(allowed / 6) - 1
  const choices = Array.from({ length: Math.max(0, most - least + 1) }, (_, i) => most - i)
  const [overs, setOvers] = useState(choices[0] ?? least)
  const [second, setSecond] = useState<number | null>(null)
  const preMatch = inningsNumber === 1 && bowled === 0
  const secondOvers = second ?? overs

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h3 className="font-semibold">Fewer overs</h3>
        <p className="text-sm text-ink-400">
          {preMatch
            ? 'Nothing has been bowled yet, so this simply makes it a shorter match for both sides.'
            : 'After a stoppage, set how many overs this innings will now last. The target is revised with the DLS method (Standard Edition).'}
        </p>
        {choices.length === 0 ? (
          <p className="text-sm text-amber-200">This innings can't be shortened any further.</p>
        ) : (
          <>
            <label className="block text-sm text-ink-300" htmlFor="rain-overs">
              {preMatch ? 'Overs per side' : inningsNumber === 1 ? 'Overs for this (first) innings' : 'Overs for this innings'}
            </label>
            <select id="rain-overs" value={overs} onChange={(e) => setOvers(Number(e.target.value))}
              className="w-full bg-ink-900 border border-white/10 rounded-xl px-4 py-3 text-base">
              {choices.map((n) => <option key={n} value={n}>{oversText(n)}</option>)}
            </select>
            {inningsNumber === 1 && !preMatch && (
              <>
                <label className="block text-sm text-ink-300" htmlFor="rain-second">Overs for {team2} in the second innings</label>
                <select id="rain-second" value={secondOvers} onChange={(e) => setSecond(Number(e.target.value))}
                  className="w-full bg-ink-900 border border-white/10 rounded-xl px-4 py-3 text-base">
                  {Array.from({ length: matchOvers }, (_, i) => matchOvers - i).map((n) => (
                    <option key={n} value={n}>{oversText(n)}</option>
                  ))}
                </select>
              </>
            )}
            <Button className="w-full" loading={busy} onClick={() => onReduce(overs, inningsNumber === 1 ? secondOvers : undefined)}>
              {preMatch ? `Make it ${oversText(overs)} a side` : `Cut to ${oversText(overs)}`}
            </Button>
          </>
        )}
      </section>
      <section className="space-y-3 border-t border-white/5 pt-5">
        <h3 className="font-semibold">No more play possible</h3>
        <p className="text-sm text-ink-400">
          If {team2} have batted at least {oversText(minimumOvers)} in the chase, the DLS par score decides the winner.
          Otherwise it's no result (one point each in a league match).
        </p>
        <Button variant="danger" className="w-full" loading={busy}
          onClick={() => window.confirm('End the match here? Undo can put play back on if this was a mistake.') && onStop()}>
          Stop the match
        </Button>
      </section>
    </div>
  )
}

function Shell({ id, title, right, children }: { id: string; title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-ink-950 text-white">
      <header className="sticky top-0 z-40 h-14 bg-ink-900/95 backdrop-blur border-b border-white/5 flex items-center gap-3 px-3">
        <Link to={`/matches/${id}`} aria-label="Back to match" className="p-2 rounded-lg hover:bg-white/5"><ArrowLeft className="w-5 h-5" /></Link>
        <Radio className="w-4 h-4 text-live" />
        <p className="font-semibold truncate flex-1">{title}</p>
        {right}
      </header>
      <div className="max-w-lg mx-auto pb-6">{children}</div>
    </div>
  )
}

function PadButton({ children, onClick, disabled, className = '', small }: {
  children: React.ReactNode; onClick: () => void; disabled?: boolean; className?: string; small?: boolean
}) {
  return (
    <button onClick={onClick} disabled={disabled}
      className={`${small ? 'h-12 text-sm' : 'h-16'} rounded-2xl border border-white/10 bg-white/5 font-bold flex flex-col items-center justify-center gap-0.5 active:scale-95 transition disabled:opacity-30 disabled:active:scale-100 ${small ? 'flex-row gap-1.5' : ''} ${className}`}>
      {children}
    </button>
  )
}

function PlayerPicker({ players, current, disabled, detail, onPick, busy }: {
  players: Player[]; current: string | null; disabled: (p: Player) => string | null
  detail: (p: Player) => string; onPick: (p: Player) => void; busy: boolean
}) {
  return (
    <ul className="space-y-2">
      {players.map((p) => {
        const reason = disabled(p)
        return (
          <li key={p.id}>
            <button disabled={!!reason || busy} onClick={() => onPick(p)}
              className={`w-full text-left rounded-xl px-4 py-3 border transition flex justify-between items-center gap-3 disabled:opacity-40 ${p.id === current ? 'border-neon-cyan bg-neon-cyan/10' : 'border-white/10 hover:border-white/30'}`}>
              <span className="font-medium">{p.name}</span>
              <span className="text-xs text-ink-400 text-right">{reason ?? detail(p)}</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

function RunChooser({ value, onChange, max = 6, label }: { value: number; onChange: (n: number) => void; max?: number; label: string }) {
  return (
    <div>
      <p className="text-sm text-ink-300 mb-2">{label}</p>
      <div className="grid grid-cols-4 gap-2">
        {Array.from({ length: max + 1 }, (_, n) => (
          <button key={n} type="button" onClick={() => onChange(n)}
            className={`h-12 rounded-xl border font-bold ${value === n ? 'border-neon-cyan bg-neon-cyan/15' : 'border-white/10'}`}>{n}</button>
        ))}
      </div>
    </div>
  )
}

function ExtrasForm({ extra, busy, onSubmit }: { extra: ExtraType; busy: boolean; onSubmit: (b: BallInput) => void }) {
  const [runs, setRuns] = useState(extra === 'BYE' || extra === 'LEG_BYE' ? 1 : 0)
  const [nbKind, setNbKind] = useState<'BAT' | 'BYE' | 'LEG_BYE'>('BAT')
  const total = runs + (extra === 'WIDE' || extra === 'NO_BALL' ? 1 : 0)
  const label = {
    WIDE: 'Extra runs taken (or 4 if it went to the boundary)',
    NO_BALL: 'Runs scored off the delivery',
    BYE: 'Byes run',
    LEG_BYE: 'Leg-byes run',
  }[extra]
  return (
    <div className="space-y-5">
      <RunChooser value={runs} onChange={setRuns} label={label} max={extra === 'NO_BALL' ? 6 : 5} />
      {extra === 'NO_BALL' && runs > 0 && (
        <div className="grid grid-cols-3 gap-2">
          {([['BAT', 'Off the bat'], ['BYE', 'Byes'], ['LEG_BYE', 'Leg-byes']] as const).map(([k, l]) => (
            <button key={k} type="button" onClick={() => setNbKind(k)}
              className={`h-11 rounded-xl border text-sm ${nbKind === k ? 'border-neon-cyan bg-neon-cyan/15' : 'border-white/10'}`}>{l}</button>
          ))}
        </div>
      )}
      <Button size="lg" className="w-full" loading={busy} disabled={(extra === 'BYE' || extra === 'LEG_BYE') && runs === 0}
        onClick={() => onSubmit({
          runs, extra_type: extra, noball_extra: extra === 'NO_BALL' && nbKind !== 'BAT' ? nbKind : null,
        })}>
        Add {total} run{total === 1 ? '' : 's'}
      </Button>
      {extra === 'NO_BALL' && <p className="text-xs text-ink-500">The next ball will be a free hit.</p>}
    </div>
  )
}

const WICKETS: { type: WicketType; strikerOnly: boolean; fielder: 'required' | 'optional' | 'none'; on: ('LEGAL' | 'WIDE' | 'NO_BALL')[] }[] = [
  { type: 'BOWLED', strikerOnly: true, fielder: 'none', on: ['LEGAL'] },
  { type: 'CAUGHT', strikerOnly: true, fielder: 'required', on: ['LEGAL'] },
  { type: 'LBW', strikerOnly: true, fielder: 'none', on: ['LEGAL'] },
  { type: 'RUN_OUT', strikerOnly: false, fielder: 'optional', on: ['LEGAL', 'WIDE', 'NO_BALL'] },
  { type: 'STUMPED', strikerOnly: true, fielder: 'required', on: ['LEGAL', 'WIDE'] },
  { type: 'HIT_WICKET', strikerOnly: true, fielder: 'none', on: ['LEGAL', 'WIDE'] },
]

function WicketForm({ striker, nonStriker, name, fielders, bowlerId, freeHit, busy, onSubmit }: {
  striker: string; nonStriker: string; name: (id: string | null) => string | undefined
  fielders: Player[]; bowlerId: string | null; freeHit: boolean; busy: boolean; onSubmit: (b: BallInput) => void
}) {
  const [type, setType] = useState<WicketType>(freeHit ? 'RUN_OUT' : 'BOWLED')
  const [who, setWho] = useState(striker)
  const [fielder, setFielder] = useState<string | null>(null)
  const [delivery, setDelivery] = useState<'LEGAL' | 'WIDE' | 'NO_BALL'>('LEGAL')
  const [runs, setRuns] = useState(0)
  const rule = WICKETS.find((w) => w.type === type)!
  const allowed = freeHit ? WICKETS.filter((w) => w.type === 'RUN_OUT') : WICKETS

  const pickType = (t: WicketType) => {
    setType(t)
    const r = WICKETS.find((w) => w.type === t)!
    if (r.strikerOnly) setWho(striker)
    if (!r.on.includes(delivery)) setDelivery('LEGAL')
    if (t !== 'RUN_OUT') setRuns(0)
    if (r.fielder === 'none') setFielder(null)
  }
  const ready = rule.fielder !== 'required' || !!fielder

  return (
    <div className="space-y-5">
      {freeHit && <p className="text-sm bg-amber-400/10 border border-amber-400/30 text-amber-200 rounded-xl px-3 py-2">Free hit — only a run out counts.</p>}
      <div className="grid grid-cols-3 gap-2">
        {allowed.map((w) => (
          <button key={w.type} type="button" onClick={() => pickType(w.type)}
            className={`h-12 rounded-xl border text-sm font-semibold ${type === w.type ? 'bg-rose-600 border-rose-500' : 'border-white/10'}`}>
            {WICKET_LABEL[w.type]}
          </button>
        ))}
      </div>

      {!rule.strikerOnly && (
        <div>
          <p className="text-sm text-ink-300 mb-2">Who is out?</p>
          <div className="grid grid-cols-2 gap-2">
            {[striker, nonStriker].map((pid) => (
              <button key={pid} type="button" onClick={() => setWho(pid)}
                className={`h-12 rounded-xl border text-sm ${who === pid ? 'border-rose-400 bg-rose-500/15' : 'border-white/10'}`}>
                {name(pid)}{pid === striker ? ' (striker)' : ''}
              </button>
            ))}
          </div>
        </div>
      )}

      {rule.fielder !== 'none' && (
        <div>
          <p className="text-sm text-ink-300 mb-2">{type === 'CAUGHT' ? 'Caught by' : type === 'STUMPED' ? 'Wicket-keeper' : 'Fielder (optional)'}</p>
          <div className="grid grid-cols-2 gap-2 max-h-48 overflow-y-auto">
            {fielders.map((p) => (
              <button key={p.id} type="button" onClick={() => setFielder(fielder === p.id ? null : p.id)}
                className={`h-11 rounded-xl border text-sm truncate px-2 ${fielder === p.id ? 'border-emerald-400 bg-emerald-500/15' : 'border-white/10'}`}>
                {p.name}{p.id === bowlerId ? ' (bowler)' : ''}
              </button>
            ))}
          </div>
        </div>
      )}

      {rule.on.length > 1 && (
        <div>
          <p className="text-sm text-ink-300 mb-2">On which delivery?</p>
          <div className="grid grid-cols-3 gap-2">
            {rule.on.map((d) => (
              <button key={d} type="button" onClick={() => setDelivery(d)}
                className={`h-11 rounded-xl border text-sm ${delivery === d ? 'border-neon-cyan bg-neon-cyan/15' : 'border-white/10'}`}>
                {d === 'LEGAL' ? 'Normal ball' : d === 'WIDE' ? 'Wide' : 'No-ball'}
              </button>
            ))}
          </div>
        </div>
      )}

      {type === 'RUN_OUT' && <RunChooser value={runs} onChange={setRuns} max={4} label="Runs completed before the run out" />}

      <Button size="lg" variant="danger" className="w-full" disabled={!ready} loading={busy}
        onClick={() => onSubmit({
          runs, is_wicket: true, wicket_type: type, dismissed_player_id: who, fielder_id: fielder,
          extra_type: delivery === 'LEGAL' ? null : delivery,
        })}>
        {ready ? `${name(who)} is out` : 'Choose the fielder'}
      </Button>
    </div>
  )
}
