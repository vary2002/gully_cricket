"""Ball-by-ball engine: extras, strike rotation, overs, wickets, innings and results."""

import pytest

from apps.matches.models import Match
from apps.tournament.lifecycle import generate_fixtures

pytestmark = pytest.mark.django_db


@pytest.fixture
def match(make_tournament):
    t = make_tournament(teams=4, players=3, overs=1)  # 1 over, 2 wickets = all out
    generate_fixtures(t)
    return t.matches.order_by("match_number").first()


def test_runs_rotate_strike_and_over_end_clears_bowler(match, scorer_for):
    s = scorer_for(match)
    s.toss()
    bat, bowl = s.open_innings()

    res = s.ball(runs=1)
    inn = res["state"]["innings"][0]["innings"]
    assert inn["striker"] == bat[1] and inn["non_striker"] == bat[0]  # crossed for a single

    for _ in range(4):
        s.ball(runs=0)
    res = s.ball(runs=0)  # 6th legal ball
    assert res["events"]["over_complete"]
    # 1-over match: innings over, break before the chase
    assert res["events"]["innings_complete"]
    assert res["state"]["match"]["status"] == Match.Status.INNINGS_BREAK
    assert res["state"]["target"] == 2


def test_wide_and_noball_add_penalty_and_free_hit(match, scorer_for):
    s = scorer_for(match)
    s.toss()
    bat, bowl = s.open_innings()

    res = s.ball(runs=0, extra_type="WIDE")
    inn = res["state"]["innings"][0]
    assert inn["innings"]["total_runs"] == 1 and inn["innings"]["total_overs"] == "0.0"

    res = s.ball(runs=4, extra_type="WIDE")  # wide that ran away for four = 5 wides
    assert res["state"]["innings"][0]["innings"]["total_runs"] == 6

    res = s.ball(runs=4, extra_type="NO_BALL")  # 1 + 4 off the bat
    inn = res["state"]["innings"][0]
    assert inn["innings"]["total_runs"] == 11
    assert inn["free_hit_next"] is True
    assert res["events"]["free_hit_next"] is True

    # Free hit: bowled is not allowed, run out is
    s.ball(expect=400, is_wicket=True, wicket_type="BOWLED")
    res = s.ball(runs=0, is_wicket=True, wicket_type="RUN_OUT", dismissed_player_id=bat[0])
    assert res["state"]["innings"][0]["innings"]["total_wickets"] == 1
    assert res["events"]["needs_batter"]


def test_byes_count_for_team_not_batter_and_rotate_strike(match, scorer_for):
    s = scorer_for(match)
    s.toss()
    bat, bowl = s.open_innings()
    res = s.ball(runs=1, extra_type="LEG_BYE")
    inn = res["state"]["innings"][0]
    assert inn["innings"]["total_runs"] == 1 and inn["innings"]["extras"] == 1
    assert inn["innings"]["striker"] == bat[1]
    ball = inn["balls"][0]
    assert ball["runs_scored"] == 0 and ball["is_legbye"]


def test_crease_validation(match, scorer_for):
    s = scorer_for(match)
    s.toss()
    inn = s.innings()["innings"]
    bat, bowl = s.players(inn["batting_team"]), s.players(inn["bowling_team"])
    s.crease(expect=400, striker_id=bat[0], non_striker_id=bat[0], bowler_id=bowl[0])   # same batter twice
    s.crease(expect=400, striker_id=bowl[0], non_striker_id=bat[1], bowler_id=bowl[1])  # wrong team
    s.crease(expect=400, striker_id=bat[0], non_striker_id=bat[1], bowler_id=bat[2])    # batter bowling
    s.ball(expect=400, runs=1)  # no crease yet


def test_invalid_dismissals_rejected(match, scorer_for):
    s = scorer_for(match)
    s.toss()
    bat, bowl = s.open_innings()
    s.ball(expect=400, is_wicket=True, wicket_type="CAUGHT")  # no fielder
    s.ball(expect=400, is_wicket=True, wicket_type="BOWLED", extra_type="NO_BALL")
    s.ball(expect=400, is_wicket=True, wicket_type="BOWLED", dismissed_player_id=bat[1])  # non-striker bowled
    res = s.ball(is_wicket=True, wicket_type="LBW")
    assert res["state"]["innings"][0]["innings"]["total_wickets"] == 1


def test_all_out_ends_innings_and_chase_produces_result(match, scorer_for):
    s = scorer_for(match)
    s.toss()
    bat, bowl = s.open_innings()
    s.ball(runs=4)
    s.ball(is_wicket=True, wicket_type="BOWLED")
    s.crease(striker_id=bat[2])
    res = s.ball(is_wicket=True, wicket_type="BOWLED")  # 2 wickets with 3 players = all out
    assert res["events"]["innings_complete"]
    assert res["state"]["target"] == 5

    inn2 = s.innings(2)["innings"]
    bat2, bowl2 = s.players(inn2["batting_team"]), s.players(inn2["bowling_team"])
    r = s.client.post(s.url("start-innings"),
                      {"striker_id": bat2[0], "non_striker_id": bat2[1], "bowler_id": bowl2[0]}, format="json")
    assert r.status_code == 200, r.data
    assert r.json()["status"] == Match.Status.IN_PROGRESS

    s.ball(runs=4)
    res = s.ball(runs=1)
    assert res["events"]["match_complete"]
    m = res["state"]["match"]
    assert m["status"] == Match.Status.COMPLETED
    assert m["winner"] == inn2["batting_team"]
    assert "won by 2 wickets" in m["result_summary"]
    assert m["mom_player"] is not None  # picked automatically


def test_undo_restores_crease_and_reopens_innings(match, scorer_for):
    s = scorer_for(match)
    s.toss()
    bat, bowl = s.open_innings()
    for _ in range(6):
        s.ball(runs=0)
    assert s.live()["match"]["status"] == Match.Status.INNINGS_BREAK

    res = s.undo()  # undo the last ball of the first innings during the break
    inn = res["state"]["innings"][0]["innings"]
    assert res["state"]["match"]["status"] == Match.Status.IN_PROGRESS
    assert inn["is_completed"] is False and inn["total_overs"] == "0.5"
    assert inn["striker"] == bat[0] and inn["bowler"] == bowl[0]


def test_undo_wicket_brings_batter_back(match, scorer_for):
    s = scorer_for(match)
    s.toss()
    bat, _ = s.open_innings()
    s.ball(is_wicket=True, wicket_type="BOWLED")
    res = s.undo()
    inn = res["state"]["innings"][0]["innings"]
    assert inn["total_wickets"] == 0 and inn["striker"] == bat[0]


def test_consecutive_overs_blocked(make_tournament, scorer_for):
    t = make_tournament(teams=4, players=3, overs=3)
    generate_fixtures(t)
    s = scorer_for(t.matches.first())
    s.toss()
    bat, bowl = s.open_innings()
    for _ in range(6):
        res = s.ball(runs=0)
    assert res["events"]["needs_bowler"]
    s.crease(expect=400, bowler_id=bowl[0])
    s.crease(bowler_id=bowl[1])


def test_bowler_quota(make_tournament, scorer_for):
    t = make_tournament(teams=4, players=3, overs=3, max_overs_per_bowler=1)
    generate_fixtures(t)
    s = scorer_for(t.matches.first())
    s.toss()
    bat, bowl = s.open_innings()
    for _ in range(6):
        s.ball(runs=0)
    s.crease(bowler_id=bowl[1])
    for _ in range(6):
        s.ball(runs=0)
    s.crease(expect=400, bowler_id=bowl[0])  # already bowled their 1 over


def test_stale_device_gets_conflict(match, scorer_for):
    s = scorer_for(match)
    s.toss()
    s.open_innings()
    s.ball(runs=1, expected_sequence=0)
    s.ball(expect=409, runs=1, expected_sequence=0)  # second tap with the old count


def test_rewind_deletes_later_balls(match, scorer_for):
    s = scorer_for(match)
    s.toss()
    s.open_innings()
    first = s.ball(runs=2)["state"]["innings"][0]["balls"][0]["id"]
    s.ball(runs=4)
    s.ball(runs=6)
    r = s.client.post(s.url("revert-ball"), {"ball_id": first}, format="json")
    assert r.status_code == 200
    assert r.data["removed"] == 2
    assert r.json()["state"]["innings"][0]["innings"]["total_runs"] == 2


def test_only_scorers_can_score(match, scorer_for, stranger):
    from rest_framework.test import APIClient

    other = APIClient()
    other.force_authenticate(stranger)
    s_owner = scorer_for(match)
    s_owner.toss()
    s = scorer_for(match, other)
    r = other.post(s.url("ball"), {"runs": 1}, format="json")
    assert r.status_code == 403

    match.tournament.scorers.add(stranger)
    s_owner.open_innings()
    s.ball(runs=1)


def test_retoss_allowed_before_first_ball(match, scorer_for):
    s = scorer_for(match)
    s.toss(decision="BAT")
    s.toss(decision="BOWL")
    s.open_innings()
    s.ball(runs=1)
    r = s.client.post(s.url("toss"), {"toss_winner_id": str(match.team1_id), "decision": "BAT"}, format="json")
    assert r.status_code == 400
