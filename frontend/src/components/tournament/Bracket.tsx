import { Link } from 'react-router-dom'
import { Trophy } from 'lucide-react'
import type { Match } from '../../types'
import { STAGE_LABEL } from '../../lib/cricket'

function Slot({ match, linkTo }: { match?: Match; linkTo: (m: Match) => string }) {
  if (!match) {
    return <div className="rounded-xl border border-dashed border-white/10 p-3 text-sm text-ink-600 min-w-[200px]">To be decided</div>
  }
  const line = (id: string, name: string) => (
    <div className={`flex justify-between gap-3 ${match.winner && match.winner !== id ? 'text-ink-500' : 'text-white'}`}>
      <span className="truncate">{name}</span>
      {match.winner === id && <Trophy className="w-4 h-4 text-neon-amber shrink-0" />}
    </div>
  )
  return (
    <Link to={linkTo(match)} className="block rounded-xl border border-white/10 bg-ink-850 hover:border-neon-cyan/40 p-3 text-sm min-w-[200px] space-y-1">
      {line(match.team1, match.team1_name)}
      {line(match.team2, match.team2_name)}
      {match.result_summary && <p className="text-xs text-ink-400 pt-1">{match.result_summary}</p>}
    </Link>
  )
}

/** Semi-finals → final (and third place) bracket. */
export function Bracket({ matches, linkTo }: { matches: Match[]; linkTo: (m: Match) => string }) {
  const semis = matches.filter((m) => m.stage === 'SEMI_FINAL').sort((a, b) => a.match_number - b.match_number)
  const final = matches.find((m) => m.stage === 'FINAL')
  const third = matches.find((m) => m.stage === 'THIRD_PLACE')
  const champion = final?.winner ? (final.winner === final.team1 ? final.team1_name : final.team2_name) : null

  if (!semis.length) {
    return <p className="text-ink-500 text-center py-10">The knockout bracket appears after the pool stage.</p>
  }
  return (
    <div className="space-y-6">
      {champion && (
        <div className="rounded-2xl bg-gradient-to-r from-neon-amber/20 to-transparent border border-neon-amber/30 p-5 flex items-center gap-4">
          <Trophy className="w-10 h-10 text-neon-amber" />
          <div>
            <p className="text-sm text-neon-amber">Champions</p>
            <p className="text-2xl font-display font-bold">{champion}</p>
          </div>
        </div>
      )}
      <div className="overflow-x-auto">
        <div className="flex items-center gap-6 min-w-max">
          <div className="space-y-6">
            <p className="text-xs text-ink-500">{STAGE_LABEL.SEMI_FINAL}s</p>
            <Slot match={semis[0]} linkTo={linkTo} />
            <Slot match={semis[1]} linkTo={linkTo} />
          </div>
          <div className="w-6 h-28 border-y border-r border-white/10 rounded-r-xl" />
          <div className="space-y-2">
            <p className="text-xs text-ink-500">{STAGE_LABEL.FINAL}</p>
            <Slot match={final} linkTo={linkTo} />
          </div>
        </div>
      </div>
      {third && (
        <div className="space-y-2">
          <p className="text-xs text-ink-500">{STAGE_LABEL.THIRD_PLACE}</p>
          <Slot match={third} linkTo={linkTo} />
        </div>
      )}
    </div>
  )
}
