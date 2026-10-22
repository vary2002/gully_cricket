// Small cricket formatting helpers shared by the console and public pages.

import type { Ball, Innings, MatchStage, MatchStatus, Player, Team } from "../types";

export function oversToBalls(overs: string | number | null | undefined) {
  const v = Number(overs ?? 0);
  const full = Math.floor(v);
  return full * 6 + Math.round((v - full) * 10);
}

export function ballsToOvers(balls: number) {
  return `${Math.floor(balls / 6)}.${balls % 6}`;
}

export function isLegal(b: Ball) {
  return !b.is_wide && !b.is_noball;
}

/** "3.4" style position of a ball: completed overs . ball in the over. */
export function ballPosition(b: Ball) {
  return `${b.over_number}.${b.ball_number || "x"}`;
}

/** Short label shown in an over strip: "4", "W", "Wd", "2Lb", "Nb+4". */
export function ballLabel(b: Ball) {
  if (b.is_wicket) return b.total_runs ? `W+${b.total_runs}` : "W";
  if (b.is_wide) return b.extra_runs ? `${b.extra_runs + 1}Wd` : "Wd";
  if (b.is_noball) {
    if (b.is_bye || b.is_legbye) return `Nb+${b.extra_runs}${b.is_bye ? "b" : "lb"}`;
    return b.runs_scored ? `Nb+${b.runs_scored}` : "Nb";
  }
  if (b.is_bye) return `${b.extra_runs}b`;
  if (b.is_legbye) return `${b.extra_runs}lb`;
  if (b.runs_scored === 0) return "•";
  return String(b.runs_scored);
}

export function ballTone(b: Ball): "wicket" | "six" | "four" | "extra" | "dot" | "run" {
  if (b.is_wicket) return "wicket";
  if (b.is_boundary && b.runs_scored === 6) return "six";
  if (b.is_boundary && b.runs_scored === 4) return "four";
  if (!isLegal(b) || b.is_bye || b.is_legbye) return "extra";
  if (b.total_runs === 0) return "dot";
  return "run";
}

export const BALL_TONE_CLASS: Record<ReturnType<typeof ballTone>, string> = {
  wicket: "bg-rose-600 text-white",
  six: "bg-violet-600 text-white",
  four: "bg-emerald-600 text-white",
  extra: "bg-amber-400 text-ink-950",
  dot: "bg-ink-700 text-ink-300",
  run: "bg-ink-600 text-white",
};

export const WICKET_LABEL: Record<string, string> = {
  BOWLED: "Bowled",
  CAUGHT: "Caught",
  LBW: "LBW",
  RUN_OUT: "Run out",
  STUMPED: "Stumped",
  HIT_WICKET: "Hit wicket",
};

export const STAGE_LABEL: Record<MatchStage, string> = {
  POOL: "Pool match",
  SEMI_FINAL: "Semi-final",
  THIRD_PLACE: "Third-place play-off",
  FINAL: "Final",
};

export const MATCH_STATUS_LABEL: Record<MatchStatus, string> = {
  SCHEDULED: "Upcoming",
  TOSS: "Toss done",
  IN_PROGRESS: "Live",
  INNINGS_BREAK: "Innings break",
  COMPLETED: "Result",
  FORFEITED: "Forfeit",
  ABANDONED: "No result",
};

export const LIVE_STATUSES = new Set<MatchStatus>(["TOSS", "IN_PROGRESS", "INNINGS_BREAK"]);
export const DONE_STATUSES = new Set<MatchStatus>(["COMPLETED", "FORFEITED", "ABANDONED"]);

export function playerMapOf(teams: Team[]) {
  const pm: Record<string, Player> = {};
  teams.forEach((t) => t.players?.forEach((p) => (pm[p.id] = p)));
  return pm;
}

export function runRate(runs: number, balls: number) {
  return balls ? ((runs * 6) / balls).toFixed(2) : "0.00";
}

/** Chase summary: "Need 23 from 14 balls" (null when not chasing). */
export function chaseInfo(inn: Innings | undefined, target: number | null, ballsAllowed: number) {
  if (!inn || !target || inn.is_completed) return null;
  const need = Math.max(0, target - inn.total_runs);
  const ballsLeft = Math.max(0, ballsAllowed - oversToBalls(inn.total_overs));
  return { need, ballsLeft, rrr: ballsLeft ? ((need * 6) / ballsLeft).toFixed(2) : "—" };
}

export function formatDateTime(iso: string | null | undefined) {
  if (!iso) return null;
  return new Date(iso).toLocaleString(undefined, {
    weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
  });
}

/** "1 over", "6 overs". */
export function oversText(n: number) {
  return `${n} over${n === 1 ? "" : "s"}`;
}

export function inningsLabel(inn: Innings) {
  if (inn.super_over) return `Super over${inn.super_over > 1 ? ` ${inn.super_over}` : ""}`;
  return inn.innings_number === 1 ? "1st innings" : "2nd innings";
}

/** How many teams per pool reach the semi-finals. */
export function qualifiersPerPool(poolCount: number) {
  return poolCount === 1 ? 4 : poolCount === 2 ? 2 : 1
}
