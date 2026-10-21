"""Lookup helpers that enforce who may do what.

Owners manage a tournament's setup; owners and co-scorers can run matches;
everyone can read.
"""

from django.shortcuts import get_object_or_404
from rest_framework.exceptions import PermissionDenied

from .models import Tournament


def get_public_tournament(tournament_id):
    return get_object_or_404(Tournament, id=tournament_id, is_deleted=False)


def get_owned_tournament(user, tournament_id):
    tournament = get_public_tournament(tournament_id)
    if not tournament.is_owner(user):
        raise PermissionDenied("Only the tournament organizer can do this.")
    return tournament


def get_scorable_match(user, match_id):
    from apps.matches.models import Match

    match = get_object_or_404(
        Match.objects.select_related("tournament", "team1", "team2"),
        id=match_id,
        tournament__is_deleted=False,
    )
    if not match.tournament.can_score(user):
        raise PermissionDenied("Only the organizer or a scorer can update this match.")
    return match
