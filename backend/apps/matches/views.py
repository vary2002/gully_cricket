from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import generics, status, views
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated, IsAuthenticatedOrReadOnly
from rest_framework.response import Response

from apps.tournament.access import get_public_tournament, get_scorable_match
from apps.tournament.lifecycle import on_match_result_changed
from apps.tournament.models import Tournament

from .models import Innings, Match, SuperOver
from .serializers import MatchSerializer, SuperOverInputSerializer, TossSerializer

FINISHED = (Match.Status.COMPLETED, Match.Status.FORFEITED, Match.Status.ABANDONED)


def _match_qs():
    return Match.objects.filter(tournament__is_deleted=False).select_related(
        "tournament", "team1", "team2", "pool", "winner"
    ).prefetch_related("innings", "super_overs")


def _owned_match(user, pk):
    match = get_object_or_404(_match_qs(), pk=pk)
    if not match.tournament.is_owner(user):
        raise PermissionDenied("Only the tournament organizer can do this.")
    return match


def _response(match, code=status.HTTP_200_OK):
    return Response(MatchSerializer(_match_qs().get(pk=match.pk)).data, status=code)


class MatchListView(generics.ListAPIView):
    serializer_class = MatchSerializer
    permission_classes = [IsAuthenticatedOrReadOnly]
    pagination_class = None

    def get_queryset(self):
        tournament = get_public_tournament(self.kwargs["tournament_id"])
        return _match_qs().filter(tournament=tournament)


class MatchFeedView(views.APIView):
    """Home page feed across all tournaments: live now, coming up next, latest results."""

    permission_classes = [IsAuthenticatedOrReadOnly]

    def get(self, request):
        qs = _match_qs()
        live = qs.filter(status__in=[Match.Status.TOSS, Match.Status.IN_PROGRESS, Match.Status.INNINGS_BREAK])
        upcoming = qs.filter(status=Match.Status.SCHEDULED, scheduled_at__gte=timezone.now()).order_by("scheduled_at")
        recent = qs.filter(status__in=FINISHED).order_by("-updated_at")
        return Response({
            "live": MatchSerializer(live.order_by("-updated_at")[:20], many=True).data,
            "upcoming": MatchSerializer(upcoming[:8], many=True).data,
            "recent": MatchSerializer(recent[:8], many=True).data,
        })


class MatchDetailView(generics.RetrieveUpdateAPIView):
    """GET is public. PATCH (organizer) can set scheduled_at, venue and overs."""

    serializer_class = MatchSerializer
    permission_classes = [IsAuthenticatedOrReadOnly]

    def get_queryset(self):
        return _match_qs()

    def check_object_permissions(self, request, obj):
        super().check_object_permissions(request, obj)
        if request.method not in ("GET", "HEAD", "OPTIONS") and not obj.tournament.is_owner(request.user):
            raise PermissionDenied("Only the tournament organizer can edit match details.")


class TossView(views.APIView):
    """Record (or redo, before the first ball) the toss."""

    permission_classes = [IsAuthenticated]

    @transaction.atomic
    def post(self, request, pk):
        match = get_scorable_match(request.user, pk)
        if match.tournament.status == Tournament.Status.SETUP:
            raise ValidationError("Generate fixtures before starting matches.")
        if match.status not in (Match.Status.SCHEDULED, Match.Status.TOSS):
            raise ValidationError("The toss can only be done before the match starts.")
        if match.innings.filter(balls__isnull=False).exists():
            raise ValidationError("Balls have already been bowled — the toss can't be changed.")

        serializer = TossSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        winner_id = serializer.validated_data["toss_winner_id"]
        decision = serializer.validated_data["decision"]
        if winner_id not in (match.team1_id, match.team2_id):
            raise ValidationError("Toss winner must be one of the two teams.")
        other_id = match.team2_id if winner_id == match.team1_id else match.team1_id
        batting, bowling = (winner_id, other_id) if decision == Match.TossDecision.BAT else (other_id, winner_id)

        match.innings.all().delete()
        Innings.objects.create(match=match, innings_number=1, batting_team_id=batting, bowling_team_id=bowling)
        Innings.objects.create(match=match, innings_number=2, batting_team_id=bowling, bowling_team_id=batting)
        match.toss_winner_id, match.toss_decision, match.status = winner_id, decision, Match.Status.TOSS
        match.save(update_fields=["toss_winner", "toss_decision", "status"])
        _touch(match)
        return _response(match)


class StartInningsView(views.APIView):
    """Start the chase: {striker_id, non_striker_id, bowler_id}."""

    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        from apps.scoring.engine import start_second_innings

        match = get_scorable_match(request.user, pk)
        start_second_innings(
            match,
            request.data.get("striker_id"),
            request.data.get("non_striker_id"),
            request.data.get("bowler_id"),
        )
        return _response(match)


class ForfeitView(views.APIView):
    """Award the match to the other side: {forfeiting_team_id}."""

    permission_classes = [IsAuthenticated]

    @transaction.atomic
    def post(self, request, pk):
        match = _owned_match(request.user, pk)
        if match.status in FINISHED:
            raise ValidationError("This match already has a result.")
        forfeiting = str(request.data.get("forfeiting_team_id"))
        if forfeiting not in (str(match.team1_id), str(match.team2_id)):
            raise ValidationError("Forfeiting team must be one of the two teams.")
        winner = match.team2 if forfeiting == str(match.team1_id) else match.team1
        match.status, match.winner = Match.Status.FORFEITED, winner
        match.result_summary = f"{winner.name} won by forfeit"
        match.save(update_fields=["status", "winner", "result_summary"])
        on_match_result_changed(match)
        _touch(match)
        return _response(match)


class ReduceOversView(views.APIView):
    """Rain or a delay: {overs, second_innings_overs?}. Targets are revised with DLS."""

    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        from apps.scoring.engine import reduce_overs

        match = get_scorable_match(request.user, pk)
        reduce_overs(match, request.data.get("overs"), request.data.get("second_innings_overs"))
        return _response(match)


class AbandonView(views.APIView):
    """No more play possible.

    During the chase, once Team 2 have faced the minimum overs, the result comes from the
    DLS par score. Otherwise it's no result (pool matches: a point each).
    """

    permission_classes = [IsAuthenticated]

    @transaction.atomic
    def post(self, request, pk):
        from apps.matches import dls
        from apps.matches.rules import match_overs
        from apps.scoring.engine import LIVE_STATUSES, call_off_with_dls

        match = get_scorable_match(request.user, pk)
        if match.status in FINISHED:
            raise ValidationError("This match already has a result.")
        if match.status in LIVE_STATUSES and call_off_with_dls(match):
            return _response(match)
        if not match.tournament.is_owner(request.user):
            raise PermissionDenied("Only the tournament organizer can call this a no result.")
        if match.stage != Match.Stage.POOL:
            minimum = dls.minimum_overs_for_result(match_overs(match))
            raise ValidationError(
                f"Not enough play for a result: the side batting second needs to face {minimum} "
                f"over{'s' if minimum != 1 else ''}. A knockout needs a winner — replay it, play a super over, "
                "or record a forfeit."
            )
        match.status, match.winner = Match.Status.ABANDONED, None
        match.result_summary = "No result — match abandoned"
        match.save(update_fields=["status", "winner", "result_summary"])
        _touch(match)
        return _response(match)


class SuperOverStartView(views.APIView):
    """Start the next super-over round of a tied knockout, to be scored ball by ball."""

    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        from apps.scoring.engine import start_super_over

        match = get_scorable_match(request.user, pk)
        start_super_over(match)
        return _response(match, status.HTTP_201_CREATED)


class SuperOverView(views.APIView):
    """Record a super over for a tied knockout: {team1_runs, team2_runs}."""

    permission_classes = [IsAuthenticated]

    @transaction.atomic
    def post(self, request, pk):
        match = get_scorable_match(request.user, pk)
        if match.stage == Match.Stage.POOL:
            raise ValidationError("Super overs are only for knockout matches.")
        if match.status != Match.Status.COMPLETED or match.winner_id:
            raise ValidationError("A super over is only needed when a knockout match is tied.")

        serializer = SuperOverInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        r1, r2 = serializer.validated_data["team1_runs"], serializer.validated_data["team2_runs"]
        winner = match.team1 if r1 > r2 else match.team2 if r2 > r1 else None
        SuperOver.objects.create(
            match=match, round=match.super_overs.count() + 1, team1_runs=r1, team2_runs=r2, winner=winner,
        )
        if winner:
            match.winner = winner
            match.result_summary = f"Match tied — {winner.name} won the super over"
            match.save(update_fields=["winner", "result_summary"])
            on_match_result_changed(match)
        _touch(match)
        return _response(match, status.HTTP_201_CREATED)


class MOMRecommendationView(views.APIView):
    permission_classes = [IsAuthenticatedOrReadOnly]

    def get(self, request, pk):
        from apps.scoring.awards import get_recommended_mom
        from apps.teams.models import Player
        from apps.teams.serializers import PlayerSerializer

        match = get_object_or_404(_match_qs(), pk=pk)
        player_id = get_recommended_mom(match)
        if not player_id:
            return Response({"player": None})
        return Response({"player": PlayerSerializer(Player.objects.get(id=player_id)).data})


class MOMOverrideView(views.APIView):
    """Organizer picks the Man of the Match: {mom_player_id}."""

    permission_classes = [IsAuthenticated]

    def patch(self, request, pk):
        from apps.teams.models import Player

        match = _owned_match(request.user, pk)
        player = get_object_or_404(Player, id=request.data.get("mom_player_id"))
        if player.team_id not in (match.team1_id, match.team2_id):
            raise ValidationError("Player must be from one of the match teams.")
        match.mom_player = player
        match.save(update_fields=["mom_player"])
        _touch(match)
        return _response(match)


def _touch(match):
    from apps.scoring.engine import touch

    touch(match)
