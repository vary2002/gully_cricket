"""Accounts, permissions, public pages and team registration."""

import pytest
from django.contrib.auth import get_user_model
from django.core import mail

from apps.tournament.lifecycle import generate_fixtures

pytestmark = pytest.mark.django_db


def test_register_logs_in_and_login_is_case_insensitive(anon):
    r = anon.post("/api/auth/register/", {"name": "New Bie", "email": "New@Example.com", "username": "newbie",
                                           "password": "a-Strong-pass-99"}, format="json")
    assert r.status_code == 201, r.data
    assert r.data["access"] and "refresh" not in r.data  # refresh token only travels as a cookie
    cookie = r.cookies["gc_refresh"]
    assert cookie["httponly"] and cookie["path"] == "/api/auth/"
    assert r.data["user"]["email_verified"] is False
    r = anon.post("/api/auth/login/", {"email": "NEW@example.com", "password": "a-Strong-pass-99"}, format="json")
    assert r.status_code == 200 and r.data["user"]["email"] == "new@example.com"


def test_register_rejects_weak_password_and_duplicate_email(anon, owner):
    r = anon.post("/api/auth/register/", {"name": "X", "email": "x@example.com", "username": "x", "password": "12345678"},
                  format="json")
    assert r.status_code == 400
    r = anon.post("/api/auth/register/", {"name": "Y", "email": "OWNER@example.com", "username": "y",
                                           "password": "a-Strong-pass-99"}, format="json")
    assert r.status_code == 400


def test_register_needs_unique_username_but_names_can_repeat(anon, owner):
    def register(**fields):
        return anon.post("/api/auth/register/", {"password": "a-Strong-pass-99", **fields}, format="json")

    r = register(name="Rahul", username="rahul1", email="r1@example.com")
    assert r.status_code == 201 and r.data["user"]["name"] == "Rahul"
    assert r.data["user"]["username"] == "rahul1"
    assert register(name="Rahul", username="rahul2", email="r2@example.com").status_code == 201
    r = register(name="Someone", username="RAHUL1", email="r3@example.com")
    assert r.status_code == 400 and "username" in r.data
    r = register(name="  ", username="rahul4", email="r4@example.com")
    assert r.status_code == 400 and "name" in r.data


def test_confirmation_email_has_a_button_and_a_text_fallback(anon):
    anon.post("/api/auth/register/", {"name": "<b>Ravi</b>", "email": "ravi@example.com", "username": "ravi",
                                       "password": "a-Strong-pass-99"}, format="json")
    msg = mail.outbox[-1]
    link = next(line for line in msg.body.splitlines() if "verify-email" in line)
    html, mimetype = msg.alternatives[0]
    assert mimetype == "text/html"
    assert ">Confirm email</a>" in html and f'href="{link.replace("&", "&amp;")}"' in html
    assert "&lt;b&gt;Ravi&lt;/b&gt;" in html and "<b>Ravi</b>" not in html  # names can't inject markup


def test_resend_reports_mail_server_failure(client, owner, monkeypatch):
    owner.email_verified = False
    owner.save()

    def broken(*args, **kwargs):
        raise OSError("connection refused")

    monkeypatch.setattr("apps.users.views.send_mail", broken)
    assert client.post("/api/auth/verify-email/resend/").status_code == 503


def test_refresh_cookie_rotates_and_logout_blacklists(anon, owner):
    anon.post("/api/auth/login/", {"email": owner.email, "password": "pw-Secret-123"}, format="json")
    first = anon.cookies["gc_refresh"].value

    r = anon.post("/api/auth/refresh/")  # no body: the cookie is enough
    assert r.status_code == 200 and r.data["access"] and "refresh" not in r.data
    rotated = anon.cookies["gc_refresh"].value
    assert rotated != first

    # The new cookie got lost (flaky signal): the old one still works for a minute
    # and hands back the same replacement instead of logging the user out.
    anon.cookies["gc_refresh"] = first
    r = anon.post("/api/auth/refresh/")
    assert r.status_code == 200 and anon.cookies["gc_refresh"].value == rotated

    anon.cookies["gc_refresh"] = rotated
    r = anon.post("/api/auth/logout/")
    assert r.status_code == 205 and r.cookies["gc_refresh"].value == ""
    for token in (rotated, first):  # logging out ends it, grace window or not
        anon.cookies["gc_refresh"] = token
        assert anon.post("/api/auth/refresh/").status_code == 401


def test_old_refresh_token_stops_working_after_the_grace_window(anon, owner):
    from django.core.cache import cache

    anon.post("/api/auth/login/", {"email": owner.email, "password": "pw-Secret-123"}, format="json")
    first = anon.cookies["gc_refresh"].value
    anon.post("/api/auth/refresh/")
    cache.clear()  # the grace window has passed
    anon.cookies["gc_refresh"] = first
    assert anon.post("/api/auth/refresh/").status_code == 401


def test_password_reset_flow(anon, owner):
    assert anon.post("/api/auth/password-reset/", {"email": owner.email}, format="json").status_code == 200
    assert len(mail.outbox) == 1
    link = next(line for line in mail.outbox[0].body.splitlines() if "reset-password" in line)
    query = dict(part.split("=") for part in link.split("?")[1].split("&"))
    r = anon.post("/api/auth/password-reset/confirm/", {**query, "password": "brand-New-pass-42"}, format="json")
    assert r.status_code == 200, r.data
    r = anon.post("/api/auth/login/", {"email": owner.email, "password": "brand-New-pass-42"}, format="json")
    assert r.status_code == 200
    # unknown email gives the same answer
    assert anon.post("/api/auth/password-reset/", {"email": "nobody@x.com"}, format="json").status_code == 200


def test_only_google_social_login(anon):
    r = anon.post("/api/auth/social-login/", {"provider": "apple", "token": "forged"}, format="json")
    assert r.status_code == 400


def test_public_can_read_everything(anon, make_tournament):
    t = make_tournament()
    generate_fixtures(t)
    match = t.matches.first()
    for url in (f"/api/tournaments/", f"/api/tournaments/{t.id}/", f"/api/tournaments/{t.id}/teams/",
                f"/api/tournaments/{t.id}/matches/", f"/api/tournaments/{t.id}/standings/",
                f"/api/tournaments/{t.id}/stats/", f"/api/matches/{match.id}/live/",
                f"/api/matches/{match.id}/version/"):
        assert anon.get(url).status_code == 200, url
    detail = anon.get(f"/api/tournaments/{t.id}/").data
    assert detail["is_owner"] is False and detail["can_score"] is False


def test_non_owner_cannot_modify(make_tournament, stranger):
    from rest_framework.test import APIClient

    t = make_tournament()
    c = APIClient()
    c.force_authenticate(stranger)
    team = t.teams.first()
    assert c.patch(f"/api/tournaments/{t.id}/", {"name": "x"}, format="json").status_code == 403
    assert c.delete(f"/api/teams/{team.id}/").status_code == 403
    assert c.post(f"/api/teams/{team.id}/players/", {"name": "Z"}, format="json").status_code == 403
    assert c.post(f"/api/tournaments/{t.id}/matches/generate/").status_code == 403
    assert c.get(f"/api/tournaments/{t.id}/export/").status_code == 403


def test_mine_lists_owned_and_scoring_tournaments(make_tournament, client, stranger):
    from rest_framework.test import APIClient

    t = make_tournament()
    assert [x["id"] for x in client.get("/api/tournaments/?mine=1").data] == [str(t.id)]
    c = APIClient()
    c.force_authenticate(stranger)
    assert c.get("/api/tournaments/?mine=1").data == []
    t.scorers.add(stranger)
    assert len(c.get("/api/tournaments/?mine=1").data) == 1


def test_public_search_by_name_or_tournament_id(anon, make_tournament):
    summer = make_tournament(teams=0)
    summer.name = "Summer Smash"
    summer.save()
    winter = make_tournament(teams=0)
    assert len(summer.code) == 6 and summer.code != winter.code

    def found(q):
        return [t["id"] for t in anon.get("/api/tournaments/", {"search": q}).data]

    assert found("smash") == [str(summer.id)]
    assert found(f" #{summer.code.lower()} ") == [str(summer.id)]
    assert set(found("")) == {str(summer.id), str(winter.id)}
    assert found("no such cup") == []
    assert anon.get(f"/api/tournaments/{summer.id}/").data["code"] == summer.code


def test_public_registration(anon, client, make_tournament):
    t = make_tournament(teams=2, players=3)
    url = f"/api/tournaments/{t.id}/teams/public-register/"
    payload = {"team_name": "Street Kings", "player_names": ["Ravi", "Sam", "Ali"]}
    assert anon.post(url, payload, format="json").status_code == 400  # closed by default

    t.registration_open = True
    t.save()
    r = anon.post(url, payload, format="json")
    assert r.status_code == 201, r.data
    assert r.data["player_count"] == 3
    assert anon.post(url, payload, format="json").status_code == 400  # duplicate name
    dup = {"team_name": "Other XI", "player_names": ["Ravi", "ravi"]}
    assert anon.post(url, dup, format="json").status_code == 400


def test_team_and_player_rules(make_tournament, client, scorer_for):
    t = make_tournament(teams=4, players=3)
    team = t.teams.first()
    assert client.post(f"/api/teams/{team.id}/players/", {"name": "Extra"}, format="json").status_code == 400  # full
    r = client.post(f"/api/tournaments/{t.id}/teams/", {"name": team.name.upper()}, format="json")
    assert r.status_code == 400  # duplicate (case-insensitive)

    generate_fixtures(t)
    assert client.delete(f"/api/teams/{team.id}/").status_code == 400  # has fixtures
    assert client.patch(f"/api/teams/{team.id}/", {"name": "Renamed"}, format="json").status_code == 200

    match = t.matches.first()
    s = scorer_for(match)
    s.toss()
    bat, _ = s.open_innings()
    s.ball(runs=1)
    assert client.delete(f"/api/players/{bat[0]}/").status_code == 400  # has batted


def test_bulk_add_players(make_tournament, client):
    t = make_tournament(teams=4, players=0)
    t.players_per_team = 5
    t.save()
    team = t.teams.first()
    r = client.post(f"/api/teams/{team.id}/players/", {"names": ["A", "B", "C"]}, format="json")
    assert r.status_code == 201 and len(r.data) == 3


def test_home_feed_lists_live_matches(anon, client, make_tournament, scorer_for):
    t = make_tournament()
    generate_fixtures(t)
    match = t.matches.first()
    scorer_for(match).toss()
    data = anon.get("/api/matches/feed/").json()
    assert [m["id"] for m in data["live"]] == [str(match.id)]
    assert data["live"][0]["tournament_name"] == t.name


def test_deleting_a_scored_tournament_cascades_but_player_is_protected(make_tournament, scorer_for):
    from django.db.models import RestrictedError

    from apps.teams.models import Player

    t = make_tournament()
    generate_fixtures(t)
    s = scorer_for(t.matches.first())
    s.toss()
    bat, _ = s.open_innings()
    s.ball(runs=1)
    with pytest.raises(RestrictedError):
        Player.objects.get(id=bat[0]).delete()
    t.created_by.delete()  # whole account → tournament → matches → balls
    assert not Player.objects.filter(id=bat[0]).exists()


def _link_params(body, path):
    link = next(line for line in body.splitlines() if path in line)
    return dict(part.split("=") for part in link.split("?")[1].split("&"))


def test_email_verification_flow_and_gate(anon):
    r = anon.post("/api/auth/register/", {"name": "Fresh", "email": "fresh@example.com", "username": "fresh",
                                           "password": "a-Strong-pass-99"}, format="json")
    anon.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")
    assert len(mail.outbox) == 1 and "verify-email" in mail.outbox[0].body
    get_user_model().objects.filter(email="fresh@example.com").update(role="SUBSCRIBER")

    payload = {"name": "Unverified Cup", "overs": 6, "total_teams": 4, "players_per_team": 6, "pool_count": 1}
    r = anon.post("/api/tournaments/", payload, format="json")
    assert r.status_code == 403 and "Confirm your email" in str(r.data)

    assert anon.post("/api/auth/verify-email/resend/").status_code == 200
    params = _link_params(mail.outbox[-1].body, "verify-email")
    assert anon.post("/api/auth/verify-email/", {"uid": params["uid"], "token": "bad"}, format="json").status_code == 400
    r = anon.post("/api/auth/verify-email/", params, format="json")
    assert r.status_code == 200 and r.data["user"]["email_verified"] is True
    assert anon.get("/api/auth/me/").data["email_verified"] is True
    assert anon.post("/api/tournaments/", payload, format="json").status_code == 201


def test_password_reset_link_cannot_verify_email(anon):
    from django.contrib.auth import get_user_model
    from django.contrib.auth.tokens import default_token_generator
    from django.utils.encoding import force_bytes
    from django.utils.http import urlsafe_base64_encode

    user = get_user_model().objects.create_user(email="x2@example.com", username="x2", password="pw-Secret-123")
    uid = urlsafe_base64_encode(force_bytes(user.pk))
    r = anon.post("/api/auth/verify-email/", {"uid": uid, "token": default_token_generator.make_token(user)},
                  format="json")
    assert r.status_code == 400


def test_unverified_user_cannot_be_added_as_scorer(client, make_tournament):
    from django.contrib.auth import get_user_model

    get_user_model().objects.create_user(email="new@example.com", username="newbie2", password="pw-Secret-123")
    t = make_tournament()
    r = client.post(f"/api/tournaments/{t.id}/scorers/", {"email": "new@example.com"}, format="json")
    assert r.status_code == 400 and "confirmed" in str(r.data)
