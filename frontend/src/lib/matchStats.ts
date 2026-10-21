// Pure functions that turn raw ball-by-ball data into scorecard rows.

import type { Ball, Player } from "../types";
import { ballPosition, ballsToOvers, isLegal, WICKET_LABEL } from "./cricket";

export interface BatterRow {
  id: string;
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  sr: number;
  onStrike: boolean;
  status: "batting" | "not-out" | "out";
  dismissal: string | null;
}

export interface BowlerRow {
  id: string;
  name: string;
  oversText: string;
  legalBalls: number;
  maidens: number;
  runs: number;
  wickets: number;
  econ: number;
  dots: number;
  wides: number;
  noballs: number;
}

export interface WicketRow {
  wkt: number;
  playerOut: string;
  position: string;
  teamScore: string;
}

export interface CommentaryItem {
  id: string;
  position: string;
  bowler: string;
  striker: string;
  title: string;
  desc: string;
  tone: "six" | "four" | "wicket" | "extra" | "dot" | "run";
}

export interface ExtrasBreakdown {
  wides: number;
  noballs: number;
  byes: number;
  legbyes: number;
  total: number;
}

function name(id: string | null | undefined, pm: Record<string, Player>) {
  return (id && pm[id]?.name) || "—";
}

/** Runs charged to the bowler: everything except byes and leg-byes. */
export function bowlerRuns(b: Ball) {
  if (b.is_wide) return b.total_runs;
  if (b.is_bye || b.is_legbye) return b.total_runs - b.extra_runs;
  return b.total_runs;
}

export function dismissalText(b: Ball, pm: Record<string, Player>): string {
  const bowler = name(b.bowler, pm);
  const fielder = b.fielder ? name(b.fielder, pm) : null;
  switch (b.wicket_type) {
    case "BOWLED":
      return `b ${bowler}`;
    case "CAUGHT":
      return fielder && b.fielder !== b.bowler ? `c ${fielder} b ${bowler}` : `c & b ${bowler}`;
    case "LBW":
      return `lbw b ${bowler}`;
    case "STUMPED":
      return `st ${fielder ?? "?"} b ${bowler}`;
    case "RUN_OUT":
      return fielder ? `run out (${fielder})` : "run out";
    case "HIT_WICKET":
      return `hit wicket b ${bowler}`;
    default:
      return "out";
  }
}

export function computeBatting(
  balls: Ball[],
  battingTeamPlayers: Player[],
  pm: Record<string, Player>,
  crease: { striker: string | null; non_striker: string | null } | null
): BatterRow[] {
  const stats: Record<string, { runs: number; balls: number; fours: number; sixes: number }> = {};
  const dismissal: Record<string, string> = {};
  const order: Record<string, number> = {};
  const seen = (id: string | null) => {
    if (id && !(id in order)) order[id] = Object.keys(order).length;
  };

  for (const b of balls) {
    seen(b.striker);
    seen(b.non_striker);
    const s = (stats[b.striker] ??= { runs: 0, balls: 0, fours: 0, sixes: 0 });
    if (!b.is_wide) s.balls++;
    s.runs += b.runs_scored;
    if (b.is_boundary && b.runs_scored === 4) s.fours++;
    if (b.is_boundary && b.runs_scored === 6) s.sixes++;
    if (b.is_wicket && b.dismissed_player) dismissal[b.dismissed_player] = dismissalText(b, pm);
  }
  seen(crease?.striker ?? null);
  seen(crease?.non_striker ?? null);

  return battingTeamPlayers
    .filter((p) => p.id in order)
    .sort((a, b) => order[a.id] - order[b.id])
    .map((p) => {
      const s = stats[p.id] ?? { runs: 0, balls: 0, fours: 0, sixes: 0 };
      const atCrease = crease ? p.id === crease.striker || p.id === crease.non_striker : false;
      return {
        id: p.id,
        name: p.name,
        ...s,
        sr: s.balls ? +((s.runs / s.balls) * 100).toFixed(1) : 0,
        onStrike: !!crease && p.id === crease.striker,
        status: dismissal[p.id] ? "out" : atCrease ? "batting" : "not-out",
        dismissal: dismissal[p.id] ?? null,
      };
    });
}

export function computeBowling(balls: Ball[], bowlingTeamPlayers: Player[]): BowlerRow[] {
  const s: Record<string, BowlerRow & { overRuns: Record<number, number>; overLegal: Record<number, number> }> = {};
  const order: string[] = [];
  for (const b of balls) {
    if (!s[b.bowler]) {
      order.push(b.bowler);
      s[b.bowler] = {
        id: b.bowler, name: "", oversText: "0.0", legalBalls: 0, maidens: 0, runs: 0, wickets: 0,
        econ: 0, dots: 0, wides: 0, noballs: 0, overRuns: {}, overLegal: {},
      };
    }
    const r = s[b.bowler];
    const charged = bowlerRuns(b);
    r.runs += charged;
    r.overRuns[b.over_number] = (r.overRuns[b.over_number] ?? 0) + charged;
    if (b.is_wide) r.wides++;
    if (b.is_noball) r.noballs++;
    if (isLegal(b)) {
      r.legalBalls++;
      r.overLegal[b.over_number] = (r.overLegal[b.over_number] ?? 0) + 1;
      if (charged === 0) r.dots++;
    }
    if (b.is_wicket && b.wicket_type !== "RUN_OUT") r.wickets++;
  }
  const names = Object.fromEntries(bowlingTeamPlayers.map((p) => [p.id, p.name]));
  return order.map((id) => {
    const { overRuns, overLegal, ...r } = s[id];
    const maidens = Object.keys(overRuns).filter((ov) => overLegal[+ov] === 6 && overRuns[+ov] === 0).length;
    return {
      ...r,
      name: names[id] ?? "—",
      maidens,
      oversText: ballsToOvers(r.legalBalls),
      econ: r.legalBalls ? +((r.runs * 6) / r.legalBalls).toFixed(2) : 0,
    };
  });
}

export function computeExtras(balls: Ball[]): ExtrasBreakdown {
  const e = { wides: 0, noballs: 0, byes: 0, legbyes: 0, total: 0 };
  for (const b of balls) {
    if (b.is_wide) e.wides += 1 + b.extra_runs;
    else {
      if (b.is_noball) e.noballs += 1;
      if (b.is_bye) e.byes += b.extra_runs;
      if (b.is_legbye) e.legbyes += b.extra_runs;
    }
  }
  e.total = e.wides + e.noballs + e.byes + e.legbyes;
  return e;
}

export function computeFallOfWickets(balls: Ball[], pm: Record<string, Player>): WicketRow[] {
  const rows: WicketRow[] = [];
  let runs = 0;
  for (const b of balls) {
    runs += b.total_runs;
    if (b.is_wicket) {
      rows.push({
        wkt: rows.length + 1,
        playerOut: name(b.dismissed_player ?? b.striker, pm),
        position: ballPosition(b),
        teamScore: `${runs}/${rows.length + 1}`,
      });
    }
  }
  return rows;
}

export function buildCommentary(balls: Ball[], pm: Record<string, Player>, limit = 18): CommentaryItem[] {
  return balls
    .map((b): CommentaryItem => {
      const base = { id: b.id, position: ballPosition(b), bowler: name(b.bowler, pm), striker: name(b.striker, pm) };
      if (b.is_wicket) {
        const who = name(b.dismissed_player ?? b.striker, pm);
        return { ...base, tone: "wicket", title: "OUT", desc: `${who} ${dismissalText(b, pm)} — ${WICKET_LABEL[b.wicket_type ?? ""] ?? "out"}` };
      }
      if (b.is_boundary && b.runs_scored === 6) return { ...base, tone: "six", title: "SIX", desc: b.is_noball ? "Off a no-ball." : "" };
      if (b.is_boundary && b.runs_scored === 4) return { ...base, tone: "four", title: "FOUR", desc: b.is_noball ? "Off a no-ball." : "" };
      if (b.is_wide) return { ...base, tone: "extra", title: b.extra_runs ? `${b.extra_runs + 1} wides` : "Wide", desc: "" };
      if (b.is_noball) return { ...base, tone: "extra", title: "No-ball", desc: b.total_runs > 1 ? `${b.total_runs} runs from it. Next ball is a free hit.` : "Next ball is a free hit." };
      if (b.is_bye || b.is_legbye) return { ...base, tone: "extra", title: `${b.extra_runs} ${b.is_bye ? "bye" : "leg-bye"}${b.extra_runs === 1 ? "" : "s"}`, desc: "" };
      if (b.runs_scored === 0) return { ...base, tone: "dot", title: "No run", desc: "" };
      return { ...base, tone: "run", title: `${b.runs_scored} run${b.runs_scored === 1 ? "" : "s"}`, desc: "" };
    })
    .reverse()
    .slice(0, limit);
}
