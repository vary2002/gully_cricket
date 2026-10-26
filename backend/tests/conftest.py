import pytest
from django.contrib.auth import get_user_model
from django.core.cache import cache
from rest_framework.test import APIClient

from apps.teams.models import Player, Team
from apps.tournament.lifecycle import sync_pools
from apps.tournament.models import Tournament


@pytest.fixture(autouse=True)
def _clear_throttle_cache():
    cache.clear()


@pytest.fixture
def owner(db):
    return get_user_model().objects.create_user(
        email="owner@example.com", username="owner", password="pw-Secret-123", email_verified=True,
        role="SUBSCRIBER",
    )


@pytest.fixture
def stranger(db):
    return get_user_model().objects.create_user(
        email="other@example.com", username="other", password="pw-Secret-123", email_verified=True
    )


@pytest.fixture
def client(owner):
    c = APIClient()
    c.force_authenticate(owner)
    return c


@pytest.fixture
def anon():
    return APIClient()


@pytest.fixture
def make_tournament(owner):
    def _make(teams=4, players=3, pools=1, overs=2, **kwargs):
        t = Tournament.objects.create(
            name="Test Cup", overs=overs, total_teams=max(teams, 4) + (max(teams, 4) % 2),
            players_per_team=players, pool_count=pools, created_by=owner, **kwargs,
        )
        sync_pools(t)
        for i in range(teams):
            team = Team.objects.create(name=f"Team {chr(65 + i)}", tournament=t)
            for j in range(players):
                Player.objects.create(name=f"{chr(65 + i)}{j + 1}", team=team)
        return t
    return _make


class Scorer:
    """Drives a match through the API like the scoring console does."""

    def __init__(self, client, match):
        self.client = client
        self.match = match
        self.state = None

    def url(self, suffix):
        return f"/api/matches/{self.match.id}/{suffix}/"

    def toss(self, winner=None, decision="BAT"):
        r = self.client.post(self.url("toss"), {"toss_winner_id": str(winner or self.match.team1_id),
                                                "decision": decision}, format="json")
        assert r.status_code == 200, r.data
        return r.json()

    def live(self):
        r = self.client.get(self.url("live"))
        assert r.status_code == 200, r.data
        self.state = r.json()
        return r.json()

    def innings(self, number=None):
        state = self.live()
        number = number or state["active_innings"]
        return next(i for i in state["innings"] if i["innings"]["innings_number"] == number)

    def players(self, team_id):
        state = self.state or self.live()
        team = next(t for t in state["teams"] if t["id"] == str(team_id))
        return [p["id"] for p in team["players"]]

    def crease(self, expect=200, **kwargs):
        r = self.client.post(self.url("crease"), kwargs, format="json")
        assert r.status_code == expect, r.data
        return r.json()

    def ball(self, expect=201, **kwargs):
        r = self.client.post(self.url("ball"), kwargs, format="json")
        assert r.status_code == expect, r.data
        return r.json()

    def undo(self, expect=200):
        r = self.client.post(self.url("undo-ball"))
        assert r.status_code == expect, r.data
        return r.json()

    def open_innings(self):
        inn = self.innings()["innings"]
        bat, bowl = self.players(inn["batting_team"]), self.players(inn["bowling_team"])
        self.crease(striker_id=bat[0], non_striker_id=bat[1], bowler_id=bowl[0])
        return bat, bowl


@pytest.fixture
def scorer_for(client):
    def _make(match, c=None):
        return Scorer(c or client, match)
    return _make
