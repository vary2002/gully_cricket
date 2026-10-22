import { describe, expect, it } from "vitest";
import type { LiveState } from "../types";
import { applyAction, sameDelivery, type QueuedAction } from "./offlineScoring";

function liveState(overs = 1): LiveState {
  return {
    version: "v1",
    match: { status: "IN_PROGRESS" } as LiveState["match"],
    tournament: { id: "t", name: "T", status: "POOL_STAGE", max_overs_per_bowler: 0 },
    teams: [],
    innings: [{
      innings: {
        id: "inn1", match: "m", innings_number: 1, super_over: 0, max_balls: null, batting_team: "A", bowling_team: "B",
        total_runs: 0, total_wickets: 0, total_overs: "0.0", extras: 0, is_completed: false,
        striker: "s", non_striker: "ns", bowler: "b",
      },
      balls: [], overs, balls_allowed: overs * 6, target: null, max_wickets: 2, free_hit_next: false,
    }],
    active_innings: 1, overs, balls_allowed: overs * 6, target: null, dls: null, can_score: true, is_owner: true,
  };
}

const ball = (input: Extract<QueuedAction, { kind: "ball" }>["input"]): QueuedAction =>
  ({ kind: "ball", input, innings: 1, expected: 0 });

const play = (state: LiveState, ...actions: QueuedAction[]) => actions.reduce(applyAction, state);
const inn = (state: LiveState) => state.innings[0].innings;

describe("applyAction (offline preview)", () => {
  it("rotates strike on odd runs and leaves the original state untouched", () => {
    const start = liveState();
    const next = play(start, ball({ runs: 1 }));
    expect(inn(next)).toMatchObject({ striker: "ns", non_striker: "s", total_runs: 1, total_overs: "0.1" });
    expect(inn(start).total_runs).toBe(0);
  });

  it("counts wides and no-balls as extras without using up a ball", () => {
    const next = play(liveState(), ball({ runs: 4, extra_type: "WIDE" }), ball({ runs: 2, extra_type: "NO_BALL" }));
    expect(inn(next)).toMatchObject({ total_runs: 8, extras: 6, total_overs: "0.0" });
    expect(next.innings[0].balls[1]).toMatchObject({ runs_scored: 2, extra_runs: 0, total_runs: 3 });
    expect(next.innings[0].free_hit_next).toBe(true);
  });

  it("free hit carries over a wide", () => {
    const next = play(liveState(), ball({ extra_type: "NO_BALL" }), ball({ extra_type: "WIDE" }));
    expect(next.innings[0].free_hit_next).toBe(true);
  });

  it("swaps ends and clears the bowler at the end of an over", () => {
    const next = play(liveState(2), ...Array.from({ length: 6 }, () => ball({ runs: 0 })));
    expect(inn(next)).toMatchObject({ striker: "ns", non_striker: "s", bowler: null, total_overs: "1.0", is_completed: false });
  });

  it("empties the dismissed batter's end and ends the innings when all out", () => {
    let next = play(liveState(), ball({ is_wicket: true, wicket_type: "BOWLED" }));
    expect(inn(next)).toMatchObject({ striker: null, non_striker: "ns", total_wickets: 1 });
    next = play(next, { kind: "crease", body: { striker_id: "x" } }, ball({ is_wicket: true, wicket_type: "BOWLED" }));
    expect(inn(next)).toMatchObject({ total_wickets: 2, is_completed: true, striker: null, bowler: null });
  });

  it("counts leg-byes for the team, not the batter", () => {
    const b = play(liveState(), ball({ runs: 1, extra_type: "LEG_BYE" })).innings[0].balls[0];
    expect(b).toMatchObject({ runs_scored: 0, extra_runs: 1, is_legbye: true, total_runs: 1 });
  });

  it("ends a super-over chase as soon as the target is passed", () => {
    const start = liveState(1);
    start.target = 7;
    start.innings[0].innings.super_over = 1;
    const next = play(start, ball({ runs: 6 }), ball({ runs: 1 }));
    expect(inn(next)).toMatchObject({ total_runs: 7, is_completed: true, total_overs: "0.2" });
  });

  it("matches a server ball that was saved before the signal dropped", () => {
    const local = play(liveState(), ball({ runs: 4 })).innings[0].balls[0];
    expect(sameDelivery(local, { runs: 4 })).toBe(true);
    expect(sameDelivery(local, { runs: 6 })).toBe(false);
    expect(sameDelivery(undefined, { runs: 4 })).toBe(false);
  });
});

describe("applyAction with a rain-shortened innings", () => {
  it("ends the innings at the reduced number of balls", () => {
    const start = liveState(6);
    start.balls_allowed = 12; // cut to 2 overs
    start.innings[0].balls_allowed = 12;
    const next = play(start, ...Array.from({ length: 12 }, () => ball({ runs: 1 })));
    expect(inn(next)).toMatchObject({ total_overs: "2.0", is_completed: true });
  });
});
