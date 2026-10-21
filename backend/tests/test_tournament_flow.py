"""Standings, fixtures, knockouts, final and completion."""

from collections import Counter

import pytest

from apps.matches.models import Innings, Match
from apps.tournament.lifecycle import generate_fixtures
from apps.tournament.models import Tournament
from apps.tournament.standings import compute_standings

pytestmark = pytest.mark.django_db


def finish(match, runs1, runs2, wkts2=0, overs="2.0"):
    """Write a finished match straight to the DB (team1 bats first)."""
    Innings.objects.create(match=match, innings_number=1, batting_team=match.team1, bowling_team=match.team2,
                           total_runs=runs1, total_overs="2.0", is_completed=True)
    Innings.objects.create(match=match, innings_number=2, batting_team=match.team2, bowling_team=match.team1,
                           total_runs=runs2, total_wickets=wkts2, total_overs=overs, is_completed=True)
    match.status = Match.Status.COMPLETED
    match.winner = match.team1 if runs1 > runs2 else match.team2 if runs2 > runs1 else None
    match.save()


def test_fixtures_are_round_robin_and_spread(make_tournament):
    t = make_tournament(teams=6, players=2, pools=1)
    matches = generate_fixtures(t)
    assert len(matches) == 15
    pairs = {frozenset((m.team1_id, m.team2_id)) for m in matches}
    assert len(pairs) == 15
    # First round: every team plays exactly once
    first_round = matches[:3]
    teams = Counter([m.team1_id for m in first_round] + [m.team2_id for m in first_round])
    assert set(teams.values()) == {1}
    t.refresh_from_db()
    assert t.status == Tournament.Status.POOL_STAGE


def test_fixture_generation_needs_players(make_tournament):
    from rest_framework.exceptions import ValidationError

    t = make_tournament(teams=4, players=1)
    with pytest.raises(ValidationError):
        generate_fixtures(t)


def test_standings_points_nrr_ties_and_no_results(make_tournament):
    t = make_tournament(teams=4, players=3, overs=2)
    generate_fixtures(t)
    a, b, c, d = sorted(t.teams.all(), key=lambda x: x.name)
    m = {frozenset((x.team1_id, x.team2_id)): x for x in t.matches.all()}

    def play(x, y, rx, ry):
        match = m[frozenset((x.id, y.id))]
        if match.team1_id == x.id:
            finish(match, rx, ry)
        else:
            finish(match, ry, rx)

    play(a, b, 30, 20)   # A beats B
    play(c, d, 25, 25)   # tie
    abandoned = m[frozenset((a.id, c.id))]
    abandoned.status = Match.Status.ABANDONED
    abandoned.save()

    rows = {r["name"]: r for r in compute_standings(t)[0]["standings"]}
    assert rows["Team A"]["Pts"] == 3 and rows["Team A"]["W"] == 1 and rows["Team A"]["NR"] == 1
    assert rows["Team B"]["Pts"] == 0 and rows["Team B"]["L"] == 1
    assert rows["Team C"]["Pts"] == 2 and rows["Team C"]["T"] == 1
    assert rows["Team D"]["Pts"] == 1
    assert rows["Team A"]["NRR"] == pytest.approx(5.0)   # (30-20)/2 overs
    assert rows["Team A"]["pos"] == 1


def test_all_out_side_charged_full_overs_for_nrr(make_tournament):
    t = make_tournament(teams=4, players=3, overs=2)
    generate_fixtures(t)
    match = t.matches.first()
    finish(match, 40, 10, wkts2=2, overs="1.0")  # chasing side all out after 1 over
    rows = {r["id"]: r for r in compute_standings(t)[0]["standings"]}
    # team2 is charged 2 overs, not 1: (10/2) - (40/2) = -15
    assert rows[str(match.team2_id)]["NRR"] == pytest.approx(-15.0)


def _play_all_pool(t, scores=None):
    for i, match in enumerate(t.matches.filter(stage=Match.Stage.POOL)):
        finish(match, 30 + i, 10)


def test_full_lifecycle_through_api(make_tournament, client):
    t = make_tournament(teams=4, players=3, overs=2, third_place_match=True)
    base = f"/api/tournaments/{t.id}"

    assert client.post(f"{base}/matches/generate/").status_code == 201
    assert client.get(f"{base}/progress/").data["next_step"] == "play_pool_matches"
    r = client.post(f"{base}/matches/generate-knockouts/")
    assert r.status_code == 400  # pool matches unfinished

    _play_all_pool(t)
    assert client.get(f"{base}/progress/").data["next_step"] == "generate_knockouts"
    r = client.post(f"{base}/matches/generate-knockouts/")
    assert r.status_code == 201, r.data
    semis = list(t.matches.filter(stage=Match.Stage.SEMI_FINAL).order_by("match_number"))
    assert len(semis) == 2

    finish(semis[0], 50, 40)
    finish(semis[1], 30, 30)  # tie — needs a super over
    r = client.post(f"{base}/matches/generate-final/")
    assert r.status_code == 400 and "super over" in str(r.data)

    r = client.post(f"/api/matches/{semis[1].id}/super-over/", {"team1_runs": 8, "team2_runs": 8}, format="json")
    assert r.status_code == 201 and r.json()["winner"] is None
    r = client.post(f"/api/matches/{semis[1].id}/super-over/", {"team1_runs": 6, "team2_runs": 12}, format="json")
    assert r.json()["winner"] == str(semis[1].team2_id)

    r = client.post(f"{base}/matches/generate-final/")
    assert r.status_code == 201, r.data
    final = t.matches.get(stage=Match.Stage.FINAL)
    assert {final.team1_id, final.team2_id} == {semis[0].team1_id, semis[1].team2_id}
    assert t.matches.filter(stage=Match.Stage.THIRD_PLACE).count() == 1

    from apps.tournament.lifecycle import on_match_result_changed

    finish(final, 60, 20)
    on_match_result_changed(final)
    t.refresh_from_db()
    assert t.status == Tournament.Status.COMPLETED


def test_structural_edit_blocked_after_setup_and_reset(make_tournament, client):
    t = make_tournament(teams=4, players=3)
    generate_fixtures(t)
    url = f"/api/tournaments/{t.id}/"
    assert client.patch(url, {"overs": 10}, format="json").status_code == 400
    assert client.patch(url, {"name": "Renamed Cup"}, format="json").status_code == 200
    assert t.matches.count() == 6

    assert client.post(f"/api/tournaments/{t.id}/reset/", {}, format="json").status_code == 400
    assert client.post(f"/api/tournaments/{t.id}/reset/", {"confirm": True}, format="json").status_code == 200
    t.refresh_from_db()
    assert t.status == Tournament.Status.SETUP and t.matches.count() == 0
    assert t.teams.count() == 4


def test_abandon_only_for_pool_and_forfeit_once(make_tournament, client):
    t = make_tournament(teams=4, players=3)
    generate_fixtures(t)
    m1, m2 = t.matches.order_by("match_number")[:2]
    assert client.post(f"/api/matches/{m1.id}/abandon/").status_code == 200
    assert client.post(f"/api/matches/{m1.id}/forfeit/", {"forfeiting_team_id": str(m1.team1_id)},
                       format="json").status_code == 400
    r = client.post(f"/api/matches/{m2.id}/forfeit/", {"forfeiting_team_id": str(m2.team1_id)}, format="json")
    assert r.status_code == 200 and r.json()["winner"] == str(m2.team2_id)
