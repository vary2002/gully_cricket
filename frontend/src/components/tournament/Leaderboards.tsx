import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { LeaderRow, TournamentStats } from '../../types'

type Board = 'batting' | 'bowling' | 'fielding' | 'mvp'

const BOARDS: { key: Board; label: string }[] = [
  { key: 'batting', label: 'Most runs' },
  { key: 'bowling', label: 'Most wickets' },
  { key: 'mvp', label: 'MVP points' },
  { key: 'fielding', label: 'Fielding' },
]

const COLUMNS: Record<Board, { h: string; v: (r: LeaderRow) => string | number; strong?: boolean }[]> = {
  batting: [
    { h: 'Runs', v: (r) => r.runs, strong: true },
    { h: 'Inns', v: (r) => r.innings },
    { h: 'Balls', v: (r) => r.balls },
    { h: 'HS', v: (r) => `${r.highest}${r.highest_not_out ? '*' : ''}` },
    { h: 'Avg', v: (r) => r.average ?? '—' },
    { h: 'SR', v: (r) => r.strike_rate },
    { h: '4s', v: (r) => r.fours },
    { h: '6s', v: (r) => r.sixes },
  ],
  bowling: [
    { h: 'Wkts', v: (r) => r.wickets, strong: true },
    { h: 'Overs', v: (r) => r.overs },
    { h: 'Runs', v: (r) => r.runs_conceded },
    { h: 'Best', v: (r) => r.best_bowling ?? '—' },
    { h: 'Econ', v: (r) => r.economy ?? '—' },
    { h: 'Dots', v: (r) => r.dots },
  ],
  mvp: [
    { h: 'Points', v: (r) => r.points, strong: true },
    { h: 'Runs', v: (r) => r.runs },
    { h: 'Wkts', v: (r) => r.wickets },
    { h: 'Catches', v: (r) => r.catches },
  ],
  fielding: [
    { h: 'Total', v: (r) => r.catches + r.stumpings + r.run_outs, strong: true },
    { h: 'Catches', v: (r) => r.catches },
    { h: 'Stumpings', v: (r) => r.stumpings },
    { h: 'Run outs', v: (r) => r.run_outs },
  ],
}

export function Leaderboards({ stats, limit = 20 }: { stats: TournamentStats | null; limit?: number }) {
  const [board, setBoard] = useState<Board>('batting')
  const rows = (stats?.[board] ?? []).slice(0, limit)
  const cols = COLUMNS[board]

  return (
    <div className="space-y-4">
      <div className="flex gap-2 overflow-x-auto no-scrollbar" role="tablist">
        {BOARDS.map((b) => (
          <button key={b.key} onClick={() => setBoard(b.key)} role="tab" aria-selected={board === b.key}
            className={`shrink-0 px-4 py-2 rounded-xl text-sm font-medium transition ${board === b.key ? 'bg-white text-ink-950' : 'bg-white/5 text-ink-300 hover:text-white'}`}>
            {b.label}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="text-ink-500 text-center py-10">Stats appear once matches are scored.</p>
      ) : (
        <div className="glass rounded-2xl overflow-x-auto">
          <table className="w-full text-sm tabular-nums">
            <thead>
              <tr className="text-xs text-ink-500 border-b border-white/5">
                <th className="py-3 pl-4 pr-2 text-left w-8">#</th>
                <th className="py-3 px-2 text-left">Player</th>
                {cols.map((c) => <th key={c.h} className="py-3 px-2 text-right last:pr-4">{c.h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.player_id} className="border-b last:border-0 border-white/[.04]">
                  <td className="py-3 pl-4 pr-2 text-ink-500">{i + 1}</td>
                  <td className="py-3 px-2 min-w-[150px]">
                    <Link to={`/p/${r.player_id}`} className="font-medium text-white hover:text-neon-cyan">{r.name}</Link>
                    <div className="text-xs text-ink-500">{r.team}</div>
                  </td>
                  {cols.map((c) => (
                    <td key={c.h} className={`py-3 px-2 text-right last:pr-4 ${c.strong ? 'font-bold text-white' : 'text-ink-300'}`}>{c.v(r)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {board === 'mvp' && (
        <p className="text-xs text-ink-500">
          MVP points: 1 per run, +1 per four, +2 per six, +4 for 30, +8 for 50 · 20 per wicket, +8 for 3 wickets,
          +16 for 5 · 1 per dot ball, 8 per maiden · 8 per catch, 12 per stumping, 10 per run out.
        </p>
      )}
    </div>
  )
}
