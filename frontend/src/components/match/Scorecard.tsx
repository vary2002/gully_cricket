import { Link } from 'react-router-dom'
import type { InningsBundle, Player, Team } from '../../types'
import { computeBatting, computeBowling, computeExtras, computeFallOfWickets } from '../../lib/matchStats'
import { inningsLabel } from '../../lib/cricket'
import { TeamBadge } from '../ui/TeamBadge'

/** Full scorecard for one innings: batting, extras, bowling, fall of wickets. */
export function InningsScorecard({ bundle, teamMap, playerMap, live }: {
  bundle: InningsBundle; teamMap: Record<string, Team>; playerMap: Record<string, Player>; live: boolean
}) {
  const inn = bundle.innings
  const batting = teamMap[inn.batting_team]
  const bowling = teamMap[inn.bowling_team]
  const crease = live && !inn.is_completed ? { striker: inn.striker, non_striker: inn.non_striker } : null
  const batters = computeBatting(bundle.balls, batting?.players ?? [], playerMap, crease)
  const bowlers = computeBowling(bundle.balls, bowling?.players ?? [])
  const extras = computeExtras(bundle.balls)
  const fow = computeFallOfWickets(bundle.balls, playerMap)
  const yetToBat = (batting?.players ?? []).filter((p) => !batters.some((b) => b.id === p.id))

  return (
    <div className="glass rounded-2xl overflow-hidden">
      <header className="px-4 py-3 flex items-center justify-between gap-3 bg-white/[.02] border-b border-white/5">
        <div className="flex items-center gap-3 min-w-0">
          <TeamBadge name={batting?.name} size="sm" />
          <div className="min-w-0">
            <p className="font-semibold truncate">{batting?.name}</p>
            <p className={`text-xs ${inn.super_over ? 'text-neon-amber' : 'text-ink-500'}`}>{inningsLabel(inn)}{live && !inn.is_completed ? ' · batting now' : ''}</p>
          </div>
        </div>
        <p className="tabular-nums text-right shrink-0">
          <span className="text-2xl font-display font-bold">{inn.total_runs}/{inn.total_wickets}</span>
          <span className="block text-xs text-ink-500">{inn.total_overs} overs</span>
        </p>
      </header>

      {bundle.balls.length === 0 ? (
        <p className="px-4 py-6 text-sm text-ink-500">Yet to start.</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm tabular-nums">
              <thead>
                <tr className="text-xs text-ink-500 border-b border-white/5">
                  <th className="text-left py-2.5 px-4">Batter</th>
                  <th className="text-right py-2.5 px-2">R</th>
                  <th className="text-right py-2.5 px-2">B</th>
                  <th className="text-right py-2.5 px-2">4s</th>
                  <th className="text-right py-2.5 px-2">6s</th>
                  <th className="text-right py-2.5 px-4">SR</th>
                </tr>
              </thead>
              <tbody>
                {batters.map((r) => (
                  <tr key={r.id} className={`border-b border-white/[.03] ${r.status === 'batting' ? 'bg-neon-cyan/[.05]' : ''}`}>
                    <td className="py-2.5 px-4 min-w-[160px]">
                      <Link to={`/p/${r.id}`} className={`font-medium hover:underline ${r.status === 'batting' ? 'text-neon-cyan' : 'text-white'}`}>
                        {r.name}{r.onStrike ? ' *' : ''}
                      </Link>
                      <div className="text-xs text-ink-500">{r.dismissal ?? (r.status === 'batting' ? 'batting' : 'not out')}</div>
                    </td>
                    <td className="py-2.5 px-2 text-right font-bold">{r.runs}</td>
                    <td className="py-2.5 px-2 text-right text-ink-400">{r.balls}</td>
                    <td className="py-2.5 px-2 text-right text-ink-400">{r.fours}</td>
                    <td className="py-2.5 px-2 text-right text-ink-400">{r.sixes}</td>
                    <td className="py-2.5 px-4 text-right text-ink-400">{r.sr.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="px-4 py-3 text-sm text-ink-300 border-b border-white/5 space-y-1">
            <p>
              <span className="text-ink-500">Extras</span> <strong>{extras.total}</strong>{' '}
              <span className="text-ink-500">(wd {extras.wides}, nb {extras.noballs}, b {extras.byes}, lb {extras.legbyes})</span>
            </p>
            {yetToBat.length > 0 && !inn.is_completed && (
              <p><span className="text-ink-500">Yet to bat</span> {yetToBat.map((p) => p.name).join(', ')}</p>
            )}
            {fow.length > 0 && (
              <p><span className="text-ink-500">Fall of wickets</span> {fow.map((w) => `${w.teamScore} (${w.playerOut}, ${w.position})`).join(' · ')}</p>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm tabular-nums">
              <thead>
                <tr className="text-xs text-ink-500 border-b border-white/5">
                  <th className="text-left py-2.5 px-4">Bowler</th>
                  <th className="text-right py-2.5 px-2">O</th>
                  <th className="text-right py-2.5 px-2">M</th>
                  <th className="text-right py-2.5 px-2">R</th>
                  <th className="text-right py-2.5 px-2">W</th>
                  <th className="text-right py-2.5 px-2">Econ</th>
                  <th className="text-right py-2.5 px-4">Wd/Nb</th>
                </tr>
              </thead>
              <tbody>
                {bowlers.map((r) => (
                  <tr key={r.id} className={`border-b last:border-0 border-white/[.03] ${live && inn.bowler === r.id ? 'bg-rose-500/[.06]' : ''}`}>
                    <td className="py-2.5 px-4 min-w-[140px]">
                      <Link to={`/p/${r.id}`} className="font-medium hover:underline">{r.name}</Link>
                    </td>
                    <td className="py-2.5 px-2 text-right">{r.oversText}</td>
                    <td className="py-2.5 px-2 text-right text-ink-400">{r.maidens}</td>
                    <td className="py-2.5 px-2 text-right text-ink-400">{r.runs}</td>
                    <td className="py-2.5 px-2 text-right font-bold">{r.wickets}</td>
                    <td className="py-2.5 px-2 text-right text-ink-400">{r.econ.toFixed(2)}</td>
                    <td className="py-2.5 px-4 text-right text-ink-400">{r.wides}/{r.noballs}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
