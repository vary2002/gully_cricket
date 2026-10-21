export interface TournamentFormValues {
  name: string
  overs: number
  total_teams: number
  players_per_team: number
  pool_count: number
  max_overs_per_bowler: number
  third_place_match: boolean
}

export const DEFAULT_TOURNAMENT_FORM: TournamentFormValues = {
  name: '', overs: 6, total_teams: 8, players_per_team: 8, pool_count: 2, max_overs_per_bowler: 0, third_place_match: false,
}
