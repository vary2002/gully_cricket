from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import generics, status, views
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated, IsAuthenticatedOrReadOnly
from rest_framework.response import Response

from . import lifecycle
from .access import get_owned_tournament, get_public_tournament
from .models import Pool, Tournament, normalize_code
from .serializers import STRUCTURAL_FIELDS, PoolSerializer, TournamentSerializer
from .standings import compute_standings

PUBLIC_LIST_LIMIT = 100


class TournamentListCreateView(generics.ListCreateAPIView):
    """Public list of tournaments; `?mine=1` lists the ones you organize or score.

    `?search=` matches part of the name or the exact tournament ID (e.g. "7K3M9P").
    """

    serializer_class = TournamentSerializer
    permission_classes = [IsAuthenticatedOrReadOnly]
    pagination_class = None

    def get_queryset(self):
        qs = Tournament.objects.filter(is_deleted=False).select_related("created_by")
        if self.request.query_params.get("mine"):
            user = self.request.user
            if not user.is_authenticated:
                return qs.none()
            return qs.filter(Q(created_by=user) | Q(scorers=user)).distinct()
        search = (self.request.query_params.get("search") or "").strip()[:100]
        if search:
            match = Q(name__icontains=search)
            code = normalize_code(search)
            if code:
                match |= Q(code=code)
            qs = qs.filter(match)
        return qs[:PUBLIC_LIST_LIMIT]

    @transaction.atomic
    def perform_create(self, serializer):
        if not self.request.user.can_organize:
            raise PermissionDenied(
                "Only Subscribers can create tournaments. Ask an admin to upgrade your account."
            )
        if settings.REQUIRE_EMAIL_VERIFICATION and not self.request.user.email_verified:
            raise PermissionDenied(
                "Confirm your email address first — check your inbox for the link we sent."
            )
        tournament = serializer.save(created_by=self.request.user)
        lifecycle.sync_pools(tournament)


class TournamentDetailView(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = TournamentSerializer
    permission_classes = [IsAuthenticatedOrReadOnly]

    def get_queryset(self):
        return Tournament.objects.filter(is_deleted=False).select_related("created_by")

    def check_object_permissions(self, request, obj):
        super().check_object_permissions(request, obj)
        if request.method not in ("GET", "HEAD", "OPTIONS") and not obj.is_owner(request.user):
            raise PermissionDenied("Only the tournament organizer can change this tournament.")

    @transaction.atomic
    def perform_update(self, serializer):
        old = {f: getattr(serializer.instance, f) for f in STRUCTURAL_FIELDS}
        tournament = serializer.save()
        if old["pool_count"] != tournament.pool_count:
            lifecycle.sync_pools(tournament)

    def perform_destroy(self, instance):
        instance.is_deleted = True
        instance.deleted_at = timezone.now()
        instance.save(update_fields=["is_deleted", "deleted_at"])


class TournamentResetView(views.APIView):
    """Delete all matches and go back to setup. Requires {"confirm": true}."""

    permission_classes = [IsAuthenticated]

    def post(self, request, tournament_id):
        tournament = get_owned_tournament(request.user, tournament_id)
        if request.data.get("confirm") is not True:
            raise ValidationError("Send {\"confirm\": true} to reset — this deletes all matches and scores.")
        lifecycle.reset_tournament(tournament)
        return Response(TournamentSerializer(tournament, context={"request": request}).data)


class TournamentProgressView(views.APIView):
    """What the organizer should do next."""

    permission_classes = [IsAuthenticatedOrReadOnly]

    def get(self, request, tournament_id):
        tournament = get_public_tournament(tournament_id)
        return Response({"status": tournament.status, "next_step": lifecycle.next_step(tournament)})


class ScorerListView(views.APIView):
    """Owner manages co-scorers by email."""

    permission_classes = [IsAuthenticated]

    def get(self, request, tournament_id):
        tournament = get_owned_tournament(request.user, tournament_id)
        return Response([
            {"id": str(u.id), "email": u.email, "username": u.username, "name": u.name}
            for u in tournament.scorers.all()
        ])

    def post(self, request, tournament_id):
        tournament = get_owned_tournament(request.user, tournament_id)
        email = (request.data.get("email") or "").strip().lower()
        user = get_user_model().objects.filter(email__iexact=email).first()
        if not user:
            raise ValidationError("No account uses that email. Ask them to sign up first.")
        if user == tournament.created_by:
            raise ValidationError("The organizer can already score.")
        if settings.REQUIRE_EMAIL_VERIFICATION and not user.email_verified:
            raise ValidationError("That person hasn't confirmed their email address yet.")
        tournament.scorers.add(user)
        return self.get(request, tournament_id)

    def delete(self, request, tournament_id):
        tournament = get_owned_tournament(request.user, tournament_id)
        tournament.scorers.remove(*tournament.scorers.filter(id=request.data.get("user_id")))
        return self.get(request, tournament_id)


class PoolListView(generics.ListAPIView):
    serializer_class = PoolSerializer
    permission_classes = [IsAuthenticatedOrReadOnly]
    pagination_class = None

    def get_queryset(self):
        return Pool.objects.filter(
            tournament_id=self.kwargs["tournament_id"], tournament__is_deleted=False
        )


class PoolRandomizeView(views.APIView):
    """Randomly assign teams to pools for a tournament."""

    permission_classes = [IsAuthenticated]

    def post(self, request, tournament_id):
        tournament = get_owned_tournament(request.user, tournament_id)
        if tournament.status != Tournament.Status.SETUP:
            raise ValidationError("Pools can only be changed during setup.")
        count = lifecycle.assign_pools_randomly(tournament)
        return Response({"detail": f"Shuffled {count} teams into {tournament.pool_count} pool(s)."})


class StandingsView(views.APIView):
    """Pool standings for a tournament."""

    permission_classes = [IsAuthenticatedOrReadOnly]

    def get(self, request, tournament_id):
        return Response(compute_standings(get_public_tournament(tournament_id)))


class MOTCalculationView(views.APIView):
    """Calculate and save Man of the Tournament."""

    permission_classes = [IsAuthenticated]

    def post(self, request, tournament_id):
        from apps.scoring.awards import finalize_mot
        from apps.teams.models import Player
        from apps.teams.serializers import PlayerSerializer

        tournament = get_owned_tournament(request.user, tournament_id)
        player_id = finalize_mot(tournament)
        if not player_id:
            return Response({"player": None})
        return Response({"player": PlayerSerializer(Player.objects.get(id=player_id)).data})


class LifecycleView(views.APIView):
    """POST-only wrappers around tournament progression steps."""

    permission_classes = [IsAuthenticated]
    action = None

    def post(self, request, tournament_id):
        tournament = get_owned_tournament(request.user, tournament_id)
        created = {
            "generate_fixtures": lifecycle.generate_fixtures,
            "generate_knockouts": lifecycle.generate_knockouts,
            "generate_final": lifecycle.generate_final,
        }[self.action](tournament)
        return Response(
            {"detail": f"{len(created)} match{'es' if len(created) != 1 else ''} created.",
             "match_ids": [m.id for m in created]},
            status=status.HTTP_201_CREATED,
        )
