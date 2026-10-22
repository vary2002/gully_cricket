"""Super overs scored ball by ball (ICC: one over, two wickets, repeat until there's a winner)."""

import pytest

from apps.matches.models import Innings, Match
from apps.tournament.lifecycle import generate_fixtures, generate_knockouts

pytestmark = pytest.mark.django_db


def _finish(match, runs1, runs2):
    Innings.objects.create(match=match, innings_number=1, batting_team=match.team1, bowling_team=match.team2,
                           total_runs=runs1, total_overs="1.0", is_completed=True)
    Innings.objects.create(match=match, innings_number=2, batting_team=match.team2, bowling_team=match.team1,
                           total_runs=runs2, total_overs="1.0", is_completed=True)
    match.status = Match.Status.COMPLETED
    match.winner = match.team1 if runs1 > runs2 else match.team2
    match.save()


@pytest.fixture
def semi(make_tournament):
    t = make_tournament(teams=4, players=3, overs=1)
    generate_fixtures(t)
    for i, m in enumerate(t.matches.all()):
        _finish(m, 20 + i, 10)
    generate_knockouts(t)
    return t.matches.filter(stage=Match.Stage.SEMI_FINAL).order_by("match_number").first()


def play_over(s, runs):
    """Score one over: the given runs, padded with dots to six legal balls."""
    for r in runs + [0] * (6 - len(runs)):
        res = s.ball(runs=r)
    return res


def tie_the_match(s):
    s.toss()
    s.open_innings()
    play_over(s, [4])
    inn2 = s.innings(2)["innings"]
    bat, bowl = s.players(inn2["batting_team"]), s.players(inn2["bowling_team"])
    s.crease(striker_id=bat[0], non_striker_id=bat[1], bowler_id=bowl[0])
    res = play_over(s, [4])
    assert res["state"]["match"]["status"] == "COMPLETED"
    assert res["state"]["match"]["winner"] is None
    assert res["state"]["match"]["result_summary"] == "Match tied — super over needed"
    return res["state"]


def start(s, expect=201):
    r = s.client.post(s.url("super-over/start"))
    assert r.status_code == expect, r.json()
    return s.live()


def test_super_over_decides_a_tied_knockout(semi, scorer_for, client):
    s = scorer_for(semi)
    state = tie_the_match(s)
    chased_second = state["innings"][1]["innings"]["batting_team"]

    live = start(s)
    first = next(b for b in live["innings"] if b["innings"]["innings_number"] == 3)
    assert live["active_innings"] == 3 and live["match"]["status"] == "IN_PROGRESS"
    assert first["innings"]["super_over"] == 1
    assert first["innings"]["batting_team"] == chased_second  # side that batted second bats first
    assert live["overs"] == 1 and first["max_wickets"] == 2 and live["target"] is None

    bat, _ = s.open_innings()
    s.ball(runs=6)
    s.ball(is_wicket=True, wicket_type="BOWLED")
    s.crease(striker_id=bat[2])
    res = s.ball(is_wicket=True, wicket_type="BOWLED")  # two wickets end a super-over innings
    assert res["events"]["innings_complete"]
    assert res["state"]["active_innings"] == 4 and res["state"]["target"] == 7

    s.open_innings()
    s.ball(runs=6)
    res = s.ball(runs=1)
    m = res["state"]["match"]
    assert m["status"] == "COMPLETED" and m["winner"] != chased_second
    assert "won the super over" in m["result_summary"]
    assert m["super_overs"][0]["round"] == 1 and m["super_overs"][0]["winner"] == m["winner"]

    # Super-over runs stay out of player stats: the six-hitter has no runs from the main innings.
    stats = client.get(f"/api/tournaments/{semi.tournament_id}/stats/").json()
    assert sum(r["runs"] for r in stats["batting"]) == 8  # 4 + 4 from the main innings only

    # The final can now be scheduled once the other semi has a result.
    other = semi.tournament.matches.filter(stage=Match.Stage.SEMI_FINAL).exclude(pk=semi.pk).get()
    _finish(other, 30, 10)
    assert client.post(f"/api/tournaments/{semi.tournament_id}/matches/generate-final/").status_code == 201


def test_tied_super_over_needs_another(semi, scorer_for):
    s = scorer_for(semi)
    tie_the_match(s)
    start(s)
    s.open_innings()
    play_over(s, [4])
    s.open_innings()
    res = play_over(s, [4])
    m = res["state"]["match"]
    assert m["status"] == "COMPLETED" and m["winner"] is None
    assert m["result_summary"] == "Super over tied — play another super over"
    round1_second = next(b for b in res["state"]["innings"] if b["innings"]["innings_number"] == 4)

    live = start(s)
    round2 = [b for b in live["innings"] if b["innings"]["super_over"] == 2]
    assert len(round2) == 2 and live["active_innings"] == 5
    assert round2[0]["innings"]["batting_team"] == round1_second["innings"]["batting_team"]


def test_undo_cancels_a_super_over_with_no_balls(semi, scorer_for):
    s = scorer_for(semi)
    tie_the_match(s)
    start(s)
    res = s.undo()
    assert res["undone_ball"] == {"cancelled_super_over": 1}
    m = res["state"]["match"]
    assert m["status"] == "COMPLETED" and m["result_summary"] == "Match tied — super over needed"
    assert not any(b["innings"]["super_over"] for b in res["state"]["innings"])


def test_undo_reopens_a_decided_super_over(semi, scorer_for):
    s = scorer_for(semi)
    tie_the_match(s)
    start(s)
    s.open_innings()
    play_over(s, [1])
    s.open_innings()
    res = s.ball(runs=2)
    assert res["state"]["match"]["winner"] is not None
    res = s.undo()
    m = res["state"]["match"]
    assert m["status"] == "IN_PROGRESS" and m["winner"] is None and m["super_overs"] == []


def test_no_super_over_in_league_matches(make_tournament, scorer_for):
    t = make_tournament(teams=4, players=3, overs=1)
    generate_fixtures(t)
    s = scorer_for(t.matches.first())
    s.toss()
    s.open_innings()
    play_over(s, [2])
    inn2 = s.innings(2)["innings"]
    bat, bowl = s.players(inn2["batting_team"]), s.players(inn2["bowling_team"])
    s.crease(striker_id=bat[0], non_striker_id=bat[1], bowler_id=bowl[0])
    res = play_over(s, [2])
    assert res["state"]["match"]["result_summary"] == "Match tied"
    start(s, expect=400)
