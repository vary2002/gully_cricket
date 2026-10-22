import type { PoolStandings } from '../../types'
import { TeamBadge } from '../ui/TeamBadge'

/** Points table for each pool. The top `qualify` rows per pool are highlighted. */
export function StandingsTable({ pools, qualify }: { pools: PoolStandings[]; qualify: number }) {
  if (!pools.length) {
    return <p className="text-ink-500 text-center py-10">The points table appears once fixtures are generated.</p>
  }
  return (
    <div className="space-y-6">
      {pools.map((ps) => (
        <div key={ps.pool.id} className="glass rounded-2xl overflow-hidden">
          {pools.length > 1 && (
            <div className="px-4 py-3 border-b border-white/5 font-display font-semibold">{ps.pool.name}</div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-sm tabular-nums">
              <thead>
                <tr className="text-ink-500 text-xs border-b border-white/5">
                  <th className="py-3 pl-4 pr-2 text-left w-8">#</th>
                  <th className="py-3 px-2 text-left">Team</th>
                  {['P', 'W', 'L', 'T', 'NR'].map((h) => (
                    // Ties and no-results are rare: hide them on phones so NRR fits.
                    <th key={h} className={`py-3 px-2 text-center ${h === 'T' || h === 'NR' ? 'hidden sm:table-cell' : ''}`}>{h}</th>
                  ))}
                  <th className="py-3 px-2 text-center">Pts</th>
                  <th className="py-3 pl-2 pr-4 text-right">NRR</th>
                </tr>
              </thead>
              <tbody>
                {ps.standings.map((r) => (
                  <tr key={r.id} className={`border-b last:border-0 border-white/[.04] ${r.pos <= qualify ? 'bg-emerald-500/[.06]' : ''}`}>
                    <td className="py-3 pl-4 pr-2 text-ink-400">{r.pos}</td>
                    <td className="py-3 px-2">
                      <div className="flex items-center gap-2.5 min-w-[120px]">
                        <TeamBadge name={r.name} size="xs" />
                        <span className="font-medium text-white">{r.name}</span>
                      </div>
                    </td>
                    <td className="py-3 px-2 text-center text-ink-300">{r.P}</td>
                    <td className="py-3 px-2 text-center text-emerald-400">{r.W}</td>
                    <td className="py-3 px-2 text-center text-rose-400">{r.L}</td>
                    <td className="py-3 px-2 text-center text-ink-300 hidden sm:table-cell">{r.T}</td>
                    <td className="py-3 px-2 text-center text-ink-300 hidden sm:table-cell">{r.NR}</td>
                    <td className="py-3 px-2 text-center font-bold text-white">{r.Pts}</td>
                    <td className={`py-3 pl-2 pr-4 text-right ${r.NRR >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {r.NRR >= 0 ? '+' : ''}{r.NRR.toFixed(3)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      <p className="text-xs text-ink-500">
        Win 2 pts · tie or no result 1 pt. Ties on points are split by net run rate. Highlighted teams are in line for the semi-finals.
      </p>
    </div>
  )
}

