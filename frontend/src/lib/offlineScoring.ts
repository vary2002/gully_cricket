// Offline scoring: deliveries and crease changes made without a connection are
// saved on the device, shown immediately using the same rules as the server
// engine (apps/scoring/engine.py), and replayed in order once back online.

import type { Ball, ExtraType, LiveState, WicketType } from "../types";
import { ballsToOvers, isLegal } from "./cricket";

export interface BallInput {
  runs?: number;
  extra_type?: ExtraType | null;
  noball_extra?: "BYE" | "LEG_BYE" | null;
  is_wicket?: boolean;
  wicket_type?: WicketType;
  dismissed_player_id?: string;
  fielder_id?: string | null;
}

export type QueuedAction =
  | { kind: "ball"; input: BallInput; innings: number; expected: number }
  | { kind: "crease"; body: { striker_id?: string; non_striker_id?: string; bowler_id?: string; swap?: boolean } };

const key = (matchId: string) => `gc-offline-${matchId}`;

export function loadQueue(matchId: string | undefined): QueuedAction[] {
  if (!matchId) return [];
  try {
    return JSON.parse(localStorage.getItem(key(matchId)) || "[]");
  } catch {
    return [];
  }
}

export function saveQueue(matchId: string, queue: QueuedAction[]) {
  try {
    if (queue.length) localStorage.setItem(key(matchId), JSON.stringify(queue));
    else localStorage.removeItem(key(matchId));
  } catch {
    /* storage full or blocked: the queue still lives in memory */
  }
}

/** True when the request never got an answer (no signal), as opposed to a server "no". */
export function isNetworkError(err: unknown) {
  const e = err as { response?: unknown; code?: string };
  return !e?.response;
}

function activeBundle(state: LiveState) {
  return state.innings.find((b) => b.innings.innings_number === state.active_innings);
}

/** Apply one queued action to a copy of the state, the way the server would. */
export function applyAction(state: LiveState, action: QueuedAction): LiveState {
  const next: LiveState = structuredClone(state);
  const bundle = activeBundle(next);
  if (!bundle || bundle.innings.is_completed) return next;
  const inn = bundle.innings;

  if (action.kind === "crease") {
    const b = action.body;
    if (b.swap) [inn.striker, inn.non_striker] = [inn.non_striker, inn.striker];
    if (b.striker_id !== undefined) inn.striker = b.striker_id;
    if (b.non_striker_id !== undefined) inn.non_striker = b.non_striker_id;
    if (b.bowler_id !== undefined) inn.bowler = b.bowler_id;
    if (next.match.status === "INNINGS_BREAK" && inn.striker && inn.non_striker && inn.bowler) next.match.status = "IN_PROGRESS";
    return next;
  }

  const { input } = action;
  const extra = input.extra_type ?? null;
  const runs = input.runs ?? 0;
  const isWide = extra === "WIDE";
  const isNoball = extra === "NO_BALL";
  const isBye = extra === "BYE" || (isNoball && input.noball_extra === "BYE");
  const isLegbye = extra === "LEG_BYE" || (isNoball && input.noball_extra === "LEG_BYE");
  const offBat = extra === null || (isNoball && !isBye && !isLegbye) ? runs : 0;
  const extraRuns = runs - offBat;
  const penalty = isWide || isNoball ? 1 : 0;
  const legalBefore = bundle.balls.filter(isLegal).length;
  const legal = !isWide && !isNoball;

  const ball: Ball = {
    id: `local-${inn.id}-${bundle.balls.length + 1}`,
    innings: inn.id,
    sequence: bundle.balls.length + 1,
    over_number: Math.floor(legalBefore / 6),
    ball_number: legal ? (legalBefore % 6) + 1 : 0,
    runs_scored: offBat,
    extra_runs: extraRuns,
    total_runs: offBat + extraRuns + penalty,
    is_wide: isWide,
    is_noball: isNoball,
    is_bye: isBye,
    is_legbye: isLegbye,
    is_boundary: offBat === 4 || offBat === 6,
    is_wicket: !!input.is_wicket,
    wicket_type: input.is_wicket ? input.wicket_type ?? null : null,
    dismissed_player: input.is_wicket ? input.dismissed_player_id ?? inn.striker : null,
    fielder: input.fielder_id ?? null,
    striker: inn.striker!,
    non_striker: inn.non_striker!,
    bowler: inn.bowler!,
    is_free_hit: bundle.free_hit_next,
    timestamp: new Date().toISOString(),
  };
  bundle.balls.push(ball);
  if (next.match.status !== "IN_PROGRESS") next.match.status = "IN_PROGRESS";

  // Totals
  inn.total_runs += ball.total_runs;
  if (ball.is_wicket) inn.total_wickets += 1;
  inn.extras += extraRuns + penalty;
  const legalNow = legalBefore + (legal ? 1 : 0);
  inn.total_overs = ballsToOvers(legalNow);
  bundle.free_hit_next = isNoball || (ball.is_free_hit && isWide);

  // Crease after the ball (mirrors engine.crease_after)
  let s = ball.striker as string | null;
  let ns = ball.non_striker as string | null;
  if ((offBat + extraRuns) % 2 === 1) [s, ns] = [ns, s];
  if (ball.is_wicket && ball.dismissed_player) {
    if (s === ball.dismissed_player) s = null;
    else if (ns === ball.dismissed_player) ns = null;
  }
  let bowler: string | null = ball.bowler;
  if (legal && ball.ball_number === 6) {
    [s, ns] = [ns, s];
    bowler = null;
  }
  inn.striker = s;
  inn.non_striker = ns;
  inn.bowler = bowler;

  // Innings over? (the server decides the next step once back online)
  const chased = inn.innings_number === 2 && !!next.target && inn.total_runs >= next.target;
  if (legalNow >= next.overs * 6 || inn.total_wickets >= bundle.max_wickets || chased) {
    inn.is_completed = true;
    inn.striker = inn.non_striker = inn.bowler = null;
  }
  return next;
}

/** Does the server's ball at `index` look like the queued one (it was saved before the signal dropped)? */
export function sameDelivery(server: Ball | undefined, input: BallInput) {
  if (!server) return false;
  const extra = input.extra_type ?? null;
  return (
    server.is_wide === (extra === "WIDE") &&
    server.is_noball === (extra === "NO_BALL") &&
    server.is_wicket === !!input.is_wicket &&
    server.runs_scored + server.extra_runs === (input.runs ?? 0)
  );
}
