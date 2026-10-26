"""Roles (User / Subscriber / Admin), blacklisting and the admin Users page API."""

import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

pytestmark = pytest.mark.django_db

PAYLOAD = {"name": "Role Cup", "overs": 6, "total_teams": 4, "players_per_team": 6, "pool_count": 1}


def make_user(role="USER", **kwargs):
    n = get_user_model().objects.count()
    defaults = {"email": f"u{n}@example.com", "username": f"u{n}", "password": "pw-Secret-123",
                "email_verified": True, "role": role}
    return get_user_model().objects.create_user(**{**defaults, **kwargs})


def as_user(user):
    c = APIClient()
    c.force_authenticate(user)
    return c


def test_only_subscribers_and_admins_create_tournaments():
    r = as_user(make_user("USER")).post("/api/tournaments/", PAYLOAD, format="json")
    assert r.status_code == 403 and "Subscriber" in str(r.data)
    assert as_user(make_user("SUBSCRIBER")).post("/api/tournaments/", PAYLOAD, format="json").status_code == 201
    assert as_user(make_user("ADMIN")).post("/api/tournaments/", PAYLOAD, format="json").status_code == 201


def test_me_reports_role_and_superusers_count_as_admins():
    me = as_user(make_user("USER")).get("/api/auth/me/").data
    assert me["role"] == "USER" and me["can_organize"] is False
    boss = get_user_model().objects.create_superuser(email="boss@example.com", username="boss",
                                                     password="pw-Secret-123")
    me = as_user(boss).get("/api/auth/me/").data
    assert me["role"] == "ADMIN" and me["can_organize"] is True


def test_admins_manage_every_tournament(make_tournament):
    t = make_tournament()  # organized by someone else
    admin = as_user(make_user("ADMIN"))
    assert admin.get(f"/api/tournaments/{t.id}/").data["is_owner"] is True
    assert admin.patch(f"/api/tournaments/{t.id}/", {"name": "Renamed"}, format="json").status_code == 200
    assert as_user(make_user("SUBSCRIBER")).patch(
        f"/api/tournaments/{t.id}/", {"name": "Nope"}, format="json").status_code == 403


def test_only_admins_see_the_user_list():
    for role in ("USER", "SUBSCRIBER"):
        assert as_user(make_user(role)).get("/api/users/").status_code == 403
    assert APIClient().get("/api/users/").status_code == 401
    r = as_user(make_user("ADMIN")).get("/api/users/")
    assert r.status_code == 200 and r.data["totals"]["ADMIN"] == 1
    assert {"date_joined", "role", "is_active", "tournament_count"} <= set(r.data["results"][0])


def test_list_filters():
    admin = as_user(make_user("ADMIN"))
    make_user("SUBSCRIBER", name="Rahul Sharma")
    make_user("USER", is_active=False)
    assert [u["name"] for u in admin.get("/api/users/", {"search": "rahul"}).data["results"]] == ["Rahul Sharma"]
    assert [u["role"] for u in admin.get("/api/users/", {"role": "SUBSCRIBER"}).data["results"]] == ["SUBSCRIBER"]
    assert len(admin.get("/api/users/", {"status": "blacklisted"}).data["results"]) == 1


def test_admin_changes_roles_but_not_their_own_or_a_superusers():
    me = make_user("ADMIN")
    admin = as_user(me)
    target = make_user("USER")
    r = admin.patch(f"/api/users/{target.id}/", {"role": "SUBSCRIBER"}, format="json")
    assert r.status_code == 200 and r.data["role"] == "SUBSCRIBER"
    assert admin.patch(f"/api/users/{target.id}/", {"role": "ADMIN"}, format="json").data["role"] == "ADMIN"
    assert admin.patch(f"/api/users/{target.id}/", {"role": "OWNER"}, format="json").status_code == 400
    assert admin.patch(f"/api/users/{me.id}/", {"role": "USER"}, format="json").status_code == 400
    assert admin.patch(f"/api/users/{me.id}/", {"is_active": False}, format="json").status_code == 400
    boss = get_user_model().objects.create_superuser(email="boss@example.com", username="boss",
                                                     password="pw-Secret-123")
    assert admin.patch(f"/api/users/{boss.id}/", {"is_active": False}, format="json").status_code == 400


def test_blacklisted_user_is_locked_out_until_restored():
    admin = as_user(make_user("ADMIN"))
    victim = make_user("SUBSCRIBER", email="v@example.com")
    c = APIClient()
    r = c.post("/api/auth/login/", {"email": "v@example.com", "password": "pw-Secret-123"}, format="json")
    access = r.data["access"]

    assert admin.patch(f"/api/users/{victim.id}/", {"is_active": False}, format="json").data["is_active"] is False
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {access}")
    assert c.get("/api/auth/me/").status_code == 401  # the current login stops working at once
    c.credentials()
    assert c.post("/api/auth/refresh/").status_code == 401  # and can't be renewed
    assert c.post("/api/auth/login/", {"email": "v@example.com", "password": "pw-Secret-123"},
                  format="json").status_code == 401
    assert c.get("/api/tournaments/").status_code == 200  # public pages still work, as a spectator

    admin.patch(f"/api/users/{victim.id}/", {"is_active": True}, format="json")
    assert c.post("/api/auth/login/", {"email": "v@example.com", "password": "pw-Secret-123"},
                  format="json").status_code == 200


def test_refresh_for_a_deleted_account_logs_out_cleanly():
    make_user("USER", email="gone@example.com")
    c = APIClient()
    c.post("/api/auth/login/", {"email": "gone@example.com", "password": "pw-Secret-123"}, format="json")
    get_user_model().objects.filter(email="gone@example.com").delete()
    r = c.post("/api/auth/refresh/")
    assert r.status_code == 401 and r.cookies["gc_refresh"].value == ""
