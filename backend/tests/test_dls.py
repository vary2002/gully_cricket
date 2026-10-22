"""DLS (Standard Edition) revised targets for rain-affected matches.

Expected numbers are worked out by hand from the published resource table, so these
tests check the engine against the regulations rather than against itself.
"""

import math

import pytest

from apps.matches import dls
from apps.matches.dls_table import RESOURCES
from apps.matches.models import Match
from apps.tournament.lifecycle import generate_fixtures
from apps.tournament.standings import compute_standings

pytestmark = pytest.mark.django_db


def R(balls_left, wickets=0):
    return RESOURCES[balls_left][wickets]


# ─── Pure calculations ───────────────────────────────────────────────────────

def test_table_and_formulas_match_the_regulations():
    assert R(300) == 100.0 and R(180) == 75.1 and R(120, 2) == 52.4 and R(60) == 32.1
    # Team 1 250 in 50 overs, Team 2 cut to 40 overs before starting: 250 x 89.3/100 = 223.25
    assert dls.revised_target(250, 100.0, 89.3) == 224
    assert dls.par_score(250, 100.0, 89.3) == 223
    # Team 2 with more resources: S + (R2 - R1) x G50/100, G50 = 200
    assert dls.revised_target(200, 70.0, 80.0, g50=200) == 221
    assert dls.revised_target(150, 60.0, 60.0) == 151


def test_small_squads_scale_wickets_onto_the_table():
    # 5 wickets for a 6-player side: 2 down = 4 down on the 10-wicket table
    assert dls.resource(36, 2, max_wickets=5) == R(36, 4)
    assert dls.resource(36, 5, max_wickets=5) == 0.0
    assert dls.resource(36, 3, max_wickets=5) == R(36, 6)  # 3 of 5 = 6 of 10
    # 1 of 3 wickets = 3.33 of 10: between the 3- and 4-down columns
    assert R(36, 3) > dls.resource(36, 1, max_wickets=3) > R(36, 4)


def test_minimum_overs_for_a_result():
    assert [dls.minimum_overs_for_result(n) for n in (2, 6, 10, 20, 50)] == [1, 2, 3, 5, 20]


# ─── Through the scoring API ─────────────────────────────────────────────────

@pytest.fixture
def match(make_tournament):
    t = make_tournament(teams=4, players=11, overs=6)  # full sides: the table applies exactly
    generate_fixtures(t)
    return t.matches.order_by("match_number").first()


def balls(s, n, **ball):
    res = None
    for _ in range(n):
        res = s.ball(**ball)
    return res


def start_chase(s):
    inn2 = s.innings(2)["innings"]
    bat, bowl = s.players(inn2["batting_team"]), s.players(inn2["bowling_team"])
    s.crease(striker_id=bat[0], non_striker_id=bat[1], bowler_id=bowl[0])


def reduce(s, overs, expect=200, **extra):
    r = s.client.post(s.url("reduce-overs"), {"overs": overs, **extra}, format="json")
    assert r.status_code == expect, r.json()
    return s.live()


def new_bowler(s):
    """Over complete: give the ball to someone who didn't bowl the last over."""
    state = s.live()
    inn = next(b for b in state["innings"] if b["innings"]["innings_number"] == state["active_innings"])
    bowlers = s.players(inn["innings"]["bowling_team"])
    last = [b for b in inn["balls"] if not b["is_wide"] and not b["is_noball"]][-1]["bowler"]
    s.crease(bowler_id=next(p for p in bowlers if p != last))


def play_overs(s, overs, **ball):
    for _ in range(overs):
        balls(s, 6, **ball)
        if s.live()["active_innings"]:
            inn = next(b for b in s.state["innings"] if b["innings"]["innings_number"] == s.state["active_innings"])
            if not inn["innings"]["bowler"] and inn["balls"]:
                new_bowler(s)


def test_rain_before_the_chase_lowers_the_target(match, scorer_for):
    s = scorer_for(match)
    s.toss()
    s.open_innings()
    play_overs(s, 6, runs=1)  # 36/0 in 6 overs
    live = s.live()
    assert live["match"]["status"] == "INNINGS_BREAK" and live["target"] == 37 and live["dls"] is None

    live = reduce(s, 4)  # Team 2 get 4 overs: R2 = R(24) = 13.9 vs R1 = R(36) = 20.3
    expected = math.floor(36 * R(24) / R(36)) + 1  # floor(24.65) + 1 = 25
    assert expected == 25
    assert live["target"] == 25 and live["dls"]["target"] == 25 and live["dls"]["r2"] == 13.9
    second = next(b for b in live["innings"] if b["innings"]["innings_number"] == 2)
    assert second["balls_allowed"] == 24 and second["target"] == 25

    start_chase(s)
    balls(s, 6, runs=4)
    new_bowler(s)
    res = s.ball(runs=4)  # 28 >= 25 after 7 balls
    m = res["state"]["match"]
    assert m["status"] == "COMPLETED" and m["winner"] == second["innings"]["batting_team"]
    assert m["result_summary"].endswith("won by 10 wickets (DLS method, 17 balls left)")

    # NRR: Team 1 credited with target-1 = 24 runs from Team 2's 4 overs; Team 2 28 off 7 balls.
    rows = {r["id"]: r for r in compute_standings(match.tournament)[0]["standings"]}
    assert rows[second["innings"]["batting_team"]]["NRR"] == pytest.approx(28 * 6 / 7 - 24 * 6 / 24, abs=1e-3)


def test_rain_in_the_first_innings_can_raise_the_target(match, scorer_for):
    s = scorer_for(match)
    s.toss()
    bat, _ = s.open_innings()
    play_overs(s, 2, runs=1)  # 12/0 after 2 overs
    s.ball(is_wicket=True, wicket_type="BOWLED")
    s.crease(striker_id=bat[2])
    balls(s, 5, runs=1)  # 17/1 after 3 overs (18 balls)
    new_bowler(s)

    live = reduce(s, 4)  # play resumes with 4 overs each
    assert live["dls"]["target"] is None  # Team 1 still batting
    play_overs(s, 1, runs=2)  # 29/1 after 4 overs
    live = s.live()
    assert live["match"]["status"] == "INNINGS_BREAK"

    r1 = R(36) - (R(18, 1) - R(6, 1))  # lost 3 overs with 1 down
    r2 = R(24)  # Team 2 have 4 overs from the start
    assert r2 > r1  # more resources for Team 2: target goes up by G50
    expected = math.floor(29 + (r2 - r1) * 200 / 100) + 1
    assert live["target"] == expected
    assert live["dls"]["r1"] == pytest.approx(r1, abs=0.01)


def test_called_off_during_the_chase_decided_by_par(match, scorer_for):
    s = scorer_for(match)
    s.toss()
    s.open_innings()
    play_overs(s, 6, runs=1)  # 36/0
    start_chase(s)
    play_overs(s, 2, runs=2)  # 24/0 after 2 overs (the minimum for a 6-over match)

    r = s.client.post(s.url("abandon"))
    assert r.status_code == 200, r.json()
    par = math.floor(36 * (R(36) - R(24)) / R(36))  # resources used: 20.3 - 13.9 = 6.4 → 11
    assert par == 11
    m = r.json()
    assert m["status"] == "COMPLETED"
    assert m["result_summary"].endswith(f"won by {24 - par} runs (DLS method)")

    # Undo puts play back on
    res = s.undo()
    assert res["undone_ball"] == {"reverted_stoppage": "called_off"}
    assert res["state"]["match"]["status"] == "IN_PROGRESS" and res["state"]["dls"] is None


def test_not_enough_overs_means_no_result(match, scorer_for):
    s = scorer_for(match)
    s.toss()
    s.open_innings()
    play_overs(s, 6, runs=1)
    start_chase(s)
    balls(s, 3, runs=1)  # only half an over
    r = s.client.post(s.url("abandon"))
    assert r.status_code == 200 and r.json()["status"] == "ABANDONED"


def test_undo_reverts_an_overs_cut(match, scorer_for):
    s = scorer_for(match)
    s.toss()
    s.open_innings()
    play_overs(s, 6, runs=1)
    reduce(s, 4)
    res = s.undo()
    assert res["undone_ball"] == {"reverted_stoppage": "overs_reduced"}
    assert res["state"]["dls"] is None and res["state"]["target"] == 37
    second = next(b for b in res["state"]["innings"] if b["innings"]["innings_number"] == 2)
    assert second["balls_allowed"] == 36


def test_overs_cut_rules(match, scorer_for):
    s = scorer_for(match)
    s.toss()
    live = reduce(s, 4)  # before a ball: just a shorter match, no DLS
    assert live["match"]["effective_overs"] == 4 and live["dls"] is None
    s.open_innings()
    play_overs(s, 2, runs=1)
    reduce(s, 1, expect=400)  # 2 overs already bowled
    reduce(s, 4, expect=400)  # not a reduction
    reduce(s, 3)
    assert s.live()["balls_allowed"] == 18


def test_knockout_without_enough_play_needs_a_winner(make_tournament, scorer_for):
    from apps.matches.models import Innings
    from apps.tournament.lifecycle import generate_knockouts

    t = make_tournament(teams=4, players=11, overs=6)
    generate_fixtures(t)
    for i, m in enumerate(t.matches.all()):
        Innings.objects.create(match=m, innings_number=1, batting_team=m.team1, bowling_team=m.team2,
                               total_runs=30 + i, total_overs="6.0", is_completed=True)
        Innings.objects.create(match=m, innings_number=2, batting_team=m.team2, bowling_team=m.team1,
                               total_runs=10, total_overs="6.0", is_completed=True)
        m.status, m.winner = Match.Status.COMPLETED, m.team1
        m.save()
    generate_knockouts(t)
    semi = t.matches.filter(stage=Match.Stage.SEMI_FINAL).first()
    s = scorer_for(semi)
    s.toss()
    s.open_innings()
    balls(s, 3, runs=1)
    r = s.client.post(s.url("abandon"))
    assert r.status_code == 400 and "needs a winner" in str(r.json())
