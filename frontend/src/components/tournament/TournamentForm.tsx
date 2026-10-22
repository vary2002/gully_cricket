import { Input, Select } from '../ui/Input'
import type { TournamentFormValues } from '../../lib/tournamentForm'

/** Fields shared by "create tournament" and tournament settings. `locked` disables format fields. */
export function TournamentForm({
  value, onChange, locked = false,
}: { value: TournamentFormValues; onChange: (v: TournamentFormValues) => void; locked?: boolean }) {
  const set = <K extends keyof TournamentFormValues>(key: K, v: TournamentFormValues[K]) => onChange({ ...value, [key]: v })
  const perPool = Math.floor(value.total_teams / value.pool_count)

  return (
    <div className="space-y-5">
      <Input label="Tournament name" value={value.name} onChange={(e) => set('name', e.target.value)}
        required maxLength={100} placeholder="e.g. Diwali Street Cup 2026" autoFocus />

      {locked && (
        <p className="text-sm text-amber-200 bg-amber-500/10 border border-amber-500/20 rounded-xl px-4 py-3">
          Fixtures have been generated, so the format is locked. Use “Reset tournament” if you really need to change it.
        </p>
      )}

      <fieldset disabled={locked} className="grid grid-cols-2 gap-4 disabled:opacity-50">
        <Select label="Overs per innings" value={value.overs} onChange={(v) => set('overs', Number(v))}>
          {[2, 3, 4, 5, 6, 8, 10, 12, 15, 20].map((o) => <option key={o} value={o}>{o} overs</option>)}
        </Select>
        <Select label="Players per team" value={value.players_per_team} onChange={(v) => set('players_per_team', Number(v))}
          hint="Most players a squad can have">
          {[3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map((p) => <option key={p} value={p}>{p} players</option>)}
        </Select>
        <Select label="Number of teams" value={value.total_teams} onChange={(v) => set('total_teams', Number(v))}>
          {[4, 6, 8, 10, 12, 14, 16, 20, 24, 32].map((t) => <option key={t} value={t}>{t} teams</option>)}
        </Select>
        <Select label="Format" value={value.pool_count} onChange={(v) => set('pool_count', Number(v))}
          hint={value.pool_count === 1 ? 'Everyone plays everyone' : perPool >= 2 ? `About ${perPool} teams per pool` : 'Too few teams for this many pools'}>
          <option value={1}>One league</option>
          <option value={2}>2 pools</option>
          <option value={4}>4 pools</option>
        </Select>
      </fieldset>

      <div className="grid grid-cols-2 gap-4">
        <Select label="Overs per bowler" value={value.max_overs_per_bowler}
          onChange={(v) => set('max_overs_per_bowler', Number(v))}>
          <option value={0}>No limit</option>
          {Array.from({ length: Math.min(value.overs, 10) }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>Max {n} over{n > 1 ? 's' : ''}</option>
          ))}
        </Select>
        <label className="flex items-start gap-3 pt-7 cursor-pointer">
          <input type="checkbox" checked={value.third_place_match}
            onChange={(e) => set('third_place_match', e.target.checked)} className="mt-1 w-5 h-5 accent-cyan-400" />
          <span className="text-sm text-ink-300">Play a third-place match</span>
        </label>
      </div>
      <p className="text-xs text-ink-500">
        Top teams from the pools go to semi-finals, then the final. A win is 2 points, a tie or no result is 1.
      </p>
    </div>
  )
}
