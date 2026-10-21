from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework import generics, permissions, status, views
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticatedOrReadOnly
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle

from apps.tournament.access import get_owned_tournament, get_public_tournament
from apps.tournament.models import Tournament

from .models import Player, Team
from .serializers import PlayerSerializer, PublicTeamRegistrationSerializer, TeamSerializer

SAFE = ("GET", "HEAD", "OPTIONS")


def _require_owner(request, tournament):
    if not tournament.is_owner(request.user):
        raise PermissionDenied("Only the tournament organizer can change teams and players.")


class TeamListCreateView(generics.ListCreateAPIView):
    serializer_class = TeamSerializer
    permission_classes = [IsAuthenticatedOrReadOnly]
    pagination_class = None

    def get_tournament(self):
        if not hasattr(self, "_tournament"):
            self._tournament = get_public_tournament(self.kwargs["tournament_id"])
        return self._tournament

    def get_queryset(self):
        return Team.objects.filter(tournament=self.get_tournament()).prefetch_related("players")

    def get_serializer_context(self):
        return {**super().get_serializer_context(), "tournament": self.get_tournament()}

    def perform_create(self, serializer):
        tournament = get_owned_tournament(self.request.user, self.kwargs["tournament_id"])
        if tournament.status != Tournament.Status.SETUP:
            raise ValidationError("Teams can only be added during setup.")
        if tournament.teams.count() >= tournament.total_teams:
            raise ValidationError(f"All {tournament.total_teams} team slots are taken.")
        serializer.save(tournament=tournament)


class TeamDetailView(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = TeamSerializer
    permission_classes = [IsAuthenticatedOrReadOnly]

    def get_queryset(self):
        return Team.objects.filter(tournament__is_deleted=False).select_related("tournament")

    def check_object_permissions(self, request, obj):
        super().check_object_permissions(request, obj)
        if request.method not in SAFE:
            _require_owner(request, obj.tournament)

    def perform_destroy(self, instance):
        if instance.matches_as_team1.exists() or instance.matches_as_team2.exists():
            raise ValidationError(
                "This team already has fixtures. Reset the tournament or forfeit its matches instead."
            )
        instance.delete()


class PlayerListCreateView(generics.ListCreateAPIView):
    """List a team's players; POST {"name": ...} or {"names": [...]} to add."""

    serializer_class = PlayerSerializer
    permission_classes = [IsAuthenticatedOrReadOnly]
    pagination_class = None

    def get_team(self):
        if not hasattr(self, "_team"):
            self._team = get_object_or_404(
                Team.objects.select_related("tournament"),
                id=self.kwargs["team_id"], tournament__is_deleted=False,
            )
        return self._team

    def get_queryset(self):
        return Player.objects.filter(team=self.get_team())

    def get_serializer_context(self):
        return {**super().get_serializer_context(), "team": self.get_team()}

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        team = self.get_team()
        _require_owner(request, team.tournament)

        names = request.data.get("names")
        if names is None:
            names = [request.data.get("name", "")]
        if not isinstance(names, list):
            raise ValidationError({"names": "Send a list of player names."})
        names = [n for n in names if isinstance(n, str) and n.strip()]
        if not names:
            raise ValidationError({"name": "Enter a player name."})

        limit = team.tournament.players_per_team
        if team.players.count() + len(names) > limit:
            raise ValidationError(
                f"A squad can have at most {limit} players ({team.players.count()} already added)."
            )

        created = []
        for name in names:
            serializer = self.get_serializer(data={"name": name})
            serializer.is_valid(raise_exception=True)
            created.append(serializer.save(team=team))
        data = PlayerSerializer(created, many=True).data
        return Response(data if "names" in request.data else data[0], status=status.HTTP_201_CREATED)


class PlayerDetailView(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = PlayerSerializer
    permission_classes = [IsAuthenticatedOrReadOnly]

    def get_queryset(self):
        return Player.objects.filter(team__tournament__is_deleted=False).select_related("team__tournament")

    def check_object_permissions(self, request, obj):
        super().check_object_permissions(request, obj)
        if request.method not in SAFE:
            _require_owner(request, obj.team.tournament)

    def perform_destroy(self, instance):
        from apps.scoring.models import Ball

        if Ball.objects.filter(striker=instance).exists() or Ball.objects.filter(bowler=instance).exists() \
                or Ball.objects.filter(non_striker=instance).exists():
            raise ValidationError("This player has already batted or bowled, so they can't be removed.")
        instance.delete()


class PublicTeamRegistrationView(views.APIView):
    """Captains register their own team while the organizer has registration open."""

    permission_classes = [permissions.AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "public_register"

    def post(self, request, tournament_id):
        tournament = get_public_tournament(tournament_id)
        serializer = PublicTeamRegistrationSerializer(
            data=request.data, context={"tournament": tournament}
        )
        serializer.is_valid(raise_exception=True)
        team = serializer.save()
        return Response(TeamSerializer(team).data, status=status.HTTP_201_CREATED)
