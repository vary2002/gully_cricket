// API response types matching backend serializers

export interface User {
  id: string;
  name: string;
  email: string;
  username: string;
  email_verified: boolean;
  date_joined: string;
  role: Role;
  /** Subscribers and Admins can create tournaments. */
  can_organize: boolean;
}

/** USER: watch and score where added. SUBSCRIBER: also create tournaments. ADMIN: manage users and every tournament. */
export type Role = "USER" | "SUBSCRIBER" | "ADMIN";

/** A row on the admin Users page. */
export interface ManagedUser extends Omit<User, "can_organize"> {
  is_active: boolean;
  is_superuser: boolean;
  tournament_count: number;
}

export type TournamentStatus = "SETUP" | "POOL_STAGE" | "KNOCKOUTS" | "COMPLETED";

export interface Tournament {
  id: string;
  /** Short public ID viewers can search for, e.g. "7K3M9P". */
  code: string;
  name: string;
  overs: number;
  total_teams: number;
  players_per_team: number;
  pool_count: number;
  status: TournamentStatus;
  mot_player: string | null;
  created_by: string;
  organizer: string;
  created_at: string;
  updated_at: string;
  registration_open: boolean;
  max_overs_per_bowler: number;
  third_place_match: boolean;
  is_owner: boolean;
  can_score: boolean;
  team_count: number;
}

export interface Pool {
  id: string;
  name: string;
  tournament: string;
  created_at: string;
}

export interface Player {
  id: string;
  name: string;
  team: string;
  created_at: string;
}

export interface Team {
  id: string;
  name: string;
  tournament: string;
  pool: string | null;
  players: Player[];
  player_count: number;
  created_at: string;
}

export interface SuperOver {
  id: string;
  match: string;
  round: number;
  team1_runs: number;
  team2_runs: number;
  winner: string | null;
  created_at: string;
}

export type MatchStatus =
  | "SCHEDULED"
  | "TOSS"
  | "IN_PROGRESS"
  | "INNINGS_BREAK"
  | "COMPLETED"
  | "FORFEITED"
  | "ABANDONED";

export type MatchStage = "POOL" | "SEMI_FINAL" | "THIRD_PLACE" | "FINAL";

export interface Innings {
  id: string;
  match: string;
  innings_number: number;
  /** 0 for a normal innings, 1, 2, … for the innings of a super over. */
  super_over: number;
  /** Legal balls allowed after rain shortened the innings (null = the match's overs). */
  max_balls: number | null;
  batting_team: string;
  bowling_team: string;
  total_runs: number;
  total_wickets: number;
  total_overs: string;
  extras: number;
  is_completed: boolean;
  striker: string | null;
  non_striker: string | null;
  bowler: string | null;
}

export interface Match {
  id: string;
  tournament: string;
  tournament_name: string;
  team1: string;
  team2: string;
  team1_name: string;
  team2_name: string;
  pool: string | null;
  stage: MatchStage;
  match_number: number;
  status: MatchStatus;
  toss_winner: string | null;
  toss_decision: "BAT" | "BOWL" | null;
  winner: string | null;
  mom_player: string | null;
  result_summary: string;
  innings: Innings[];
  super_overs?: SuperOver[];
  overs: number | null;
  effective_overs: number;
  scheduled_at: string | null;
  venue: string;
  created_at: string;
  updated_at: string;
}

export type WicketType = "BOWLED" | "CAUGHT" | "LBW" | "RUN_OUT" | "STUMPED" | "HIT_WICKET";
export type ExtraType = "WIDE" | "NO_BALL" | "BYE" | "LEG_BYE";

export interface Ball {
  id: string;
  innings: string;
  sequence: number;
  over_number: number;
  ball_number: number;
  runs_scored: number;
  is_wide: boolean;
  is_noball: boolean;
  is_bye: boolean;
  is_legbye: boolean;
  is_wicket: boolean;
  is_boundary: boolean;
  extra_runs: number;
  total_runs: number;
  wicket_type: WicketType | null;
  striker: string;
  non_striker: string;
  bowler: string;
  fielder: string | null;
  dismissed_player: string | null;
  is_free_hit: boolean;
  timestamp: string;
}

export interface InningsBundle {
  innings: Innings;
  balls: Ball[];
  overs: number;
  balls_allowed: number;
  /** Runs needed to win, for the second innings of a pair once the first is over. */
  target: number | null;
  max_wickets: number;
  free_hit_next: boolean;
}

export interface LiveState {
  version: string;
  match: Match;
  tournament: { id: string; name: string; status: TournamentStatus; max_overs_per_bowler: number };
  teams: Team[];
  innings: InningsBundle[];
  active_innings: number | null;
  overs: number;
  balls_allowed: number;
  target: number | null;
  /** Rain rule state; null unless a stoppage shortened an innings. */
  dls: DlsState | null;
  can_score: boolean;
  is_owner: boolean;
}

export interface DlsState {
  r1: number;
  r2: number;
  /** Team 2's DLS target, once Team 1's innings is over. */
  target: number | null;
  /** Team 2's par score if play stopped now (during the chase). */
  par_now: number | null;
  team2_balls: number;
  called_off: boolean;
  minimum_overs_for_result: number;
}

export interface DlsState {
  r1: number;
  r2: number;
  /** Team 2's DLS target, once Team 1's innings is over. */
  target: number | null;
  /** Team 2's par score if play stopped now (during the chase). */
  par_now: number | null;
  team2_balls: number;
  called_off: boolean;
  minimum_overs_for_result: number;
}

export interface BallEvents {
  over_complete: boolean;
  wicket: boolean;
  free_hit_next: boolean;
  innings_complete: boolean;
  match_complete: boolean;
  needs_batter: boolean;
  needs_bowler: boolean;
}

export interface StandingRow {
  pos: number;
  id: string;
  name: string;
  P: number;
  W: number;
  L: number;
  T: number;
  NR: number;
  Pts: number;
  NRR: number;
}

export interface PoolStandings {
  pool: { id: string; name: string };
  standings: StandingRow[];
}

export interface PlayerStats {
  matches: number;
  innings: number;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  outs: number;
  highest: number;
  highest_not_out: boolean;
  thirties: number;
  fifties: number;
  strike_rate: number;
  average: number | null;
  bowl_balls: number;
  overs: string;
  runs_conceded: number;
  wickets: number;
  wides: number;
  noballs: number;
  dots: number;
  maidens: number;
  economy: number | null;
  best_bowling: string | null;
  catches: number;
  stumpings: number;
  run_outs: number;
  points: number;
}

export interface LeaderRow extends PlayerStats {
  player_id: string;
  name: string;
  team_id: string;
  team: string;
}

export interface TournamentStats {
  batting: LeaderRow[];
  bowling: LeaderRow[];
  fielding: LeaderRow[];
  mvp: LeaderRow[];
}

export type NextStep =
  | "generate_fixtures"
  | "play_pool_matches"
  | "generate_knockouts"
  | "play_semi_finals"
  | "generate_final"
  | "play_final"
  | "completed";

export interface AuthResponse {
  access: string;
  user: User;
}
