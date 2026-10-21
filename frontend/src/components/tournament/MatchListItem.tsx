import { Link } from 'react-router-dom'
import { CalendarClock, MapPin } from 'lucide-react'
import type { Innings, Match } from '../../types'
import { DONE_STATUSES, LIVE_STATUSES, STAGE_LABEL, formatDateTime } from '../../lib/cricket'
import { Badge } from '../ui/Badge'
import { TeamBadge } from '../ui/TeamBadge'

function inningsOf(match: Match, teamId: string): Innings | undefined {
  return match.innings?.find((i) => i.batting_team === teamId && (i.total_runs > 0 || i.total_overs !== '0.0' || i.is_completed))
}

/** One match row with both teams and scores. */
export function MatchListItem({ match, to, poolName }: { match: Match; to: string; poolName?: string }) {
  const live = LIVE_STATUSES.has(match.status)
  const done = DONE_STATUSES.has(match.status)
  const when = formatDateTime(match.scheduled_at)

  const row = (teamId: string, teamName: string) => {
    const inn = inningsOf(match, teamId)
    const lost = done && match.winner && match.winner !== teamId
    return (
      <div className={`flex items-center gap-3 py-1 ${lost ? 'opacity-60' : ''}`}>
        <TeamBadge name={teamName} size="sm" />
        <span className="flex-1 min-w-0 truncate font-medium text-white">{teamName}</span>
        {inn ? (
          <span className="tabular-nums text-right">
            <span className="font-display font-bold text-lg text-white">{inn.total_runs}/{inn.total_wickets}</span>
            <span className="text-xs text-ink-500 ml-1.5">({inn.total_overs})</span>
          </span>
        ) : (
          <span className="text-ink-600 text-sm">—</span>
        )}
      </div>
    )
  }

  return (
    <Link to={to}
      className={`block rounded-2xl p-4 transition border ${live ? 'bg-ink-800 border-live/40 hover:border-live/70' : 'bg-ink-850 border-white/5 hover:border-white/15'}`}>
      <div className="flex items-center justify-between gap-2 mb-2 text-xs text-ink-500">
        <span>Match {match.match_number} · {match.stage === 'POOL' ? poolName ?? 'Pool' : STAGE_LABEL[match.stage]}</span>
        <Badge status={match.status} />
      </div>
      {row(match.team1, match.team1_name)}
      {row(match.team2, match.team2_name)}
      {match.result_summary ? (
        <p className="text-sm text-neon-cyan mt-2 pt-2 border-t border-white/5">{match.result_summary}</p>
      ) : (when || match.venue) && match.status === 'SCHEDULED' ? (
        <p className="text-xs text-ink-400 mt-2 pt-2 border-t border-white/5 flex flex-wrap gap-x-4 gap-y-1">
          {when && <span className="flex items-center gap-1"><CalendarClock className="w-3.5 h-3.5" /> {when}</span>}
          {match.venue && <span className="flex items-center gap-1"><MapPin className="w-3.5 h-3.5" /> {match.venue}</span>}
        </p>
      ) : null}
    </Link>
  )
}
