from django.db.models import Q
from django.shortcuts import get_object_or_404
from rest_framework import status, views
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated, IsAuthenticatedOrReadOnly
from rest_framework.response import Response

from apps.matches.models import Match
from apps.teams.models import Player
from apps.tournament.access import get_public_tournament, get_scorable_match

from . import engine
from .live import build_live_state, match_version
from .models import Ball
from .serializers import BallInputSerializer
from .stats import compute_player_stats, counted_balls


def _public_match(pk):
    return get_object_or_404(Match.objects.select_related("tournament"), pk=pk, tournament__is_deleted=False)


class LiveStateView(views.APIView):
    """Full match state (teams, innings, every ball). Public."""

    permission_classes = [IsAuthenticatedOrReadOnly]

    def get(self, request, match_id):
        return Response(build_live_state(_public_match(match_id), request.user))


class MatchVersionView(views.APIView):
    """Tiny endpoint for polling: the version changes whenever anything in the match changes."""

    permission_classes = [IsAuthenticatedOrReadOnly]

    def get(self, request, match_id):
        match = _public_match(match_id)
        return Response({"version": match_version(match), "status": match.status})


class RecordBallView(views.APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, match_id):
        match = get_scorable_match(request.user, match_id)
        serializer = BallInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        _, events = engine.record_ball(match, serializer.validated_data)
        return Response(
            {"events": events, "state": build_live_state(match, request.user)},
            status=status.HTTP_201_CREATED,
        )


class UndoBallView(views.APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, match_id):
        match = get_scorable_match(request.user, match_id)
        undone = engine.undo_last_ball(match)
        return Response({"undone_ball": undone, "state": build_live_state(match, request.user)})


class RevertBallView(views.APIView):
    """Rewind: delete every ball after `ball_id`."""

    permission_classes = [IsAuthenticated]

    def post(self, request, match_id):
        match = get_scorable_match(request.user, match_id)
        removed = engine.rewind_to(match, request.data.get("ball_id"))
        return Response({"removed": removed, "state": build_live_state(match, request.user)})


class CreaseView(views.APIView):
    """Set any of striker_id / non_striker_id / bowler_id, or {"swap": true} to change ends."""

    permission_classes = [IsAuthenticated]

    def post(self, request, match_id):
        match = get_scorable_match(request.user, match_id)
        if request.data.get("swap"):
            innings = engine.active_innings(match)
            if innings is None:
                raise ValidationError("No innings in progress.")
            engine.set_crease(match, innings.non_striker_id, innings.striker_id, ...)
        else:
            kwargs = {
                key: request.data[field]
                for key, field in (
                    ("striker_id", "striker_id"),
                    ("non_striker_id", "non_striker_id"),
                    ("bowler_id", "bowler_id"),
                )
                if field in request.data
            }
            engine.set_crease(match, **kwargs)
        return Response(build_live_state(match, request.user))


def _player_rows(stats, players):
    rows = []
    for p in players:
        s = stats.get(p.id)
        if not s:
            continue
        rows.append({"player_id": str(p.id), "name": p.name, "team_id": str(p.team_id),
                     "team": p.team.name, **s})
    return rows


class TournamentStatsView(views.APIView):
    """Leaderboards for a tournament. Public."""

    permission_classes = [IsAuthenticatedOrReadOnly]

    def get(self, request, tournament_id):
        tournament = get_public_tournament(tournament_id)
        stats = compute_player_stats(counted_balls().filter(innings__match__tournament=tournament))
        rows = _player_rows(stats, Player.objects.filter(team__tournament=tournament).select_related("team"))

        batting = sorted([r for r in rows if r["innings"]],
                         key=lambda r: (-r["runs"], -r["strike_rate"], r["balls"]))
        bowling = sorted([r for r in rows if r["bowl_balls"]],
                         key=lambda r: (-r["wickets"], r["economy"] if r["economy"] is not None else 99))
        fielding = sorted([r for r in rows if r["catches"] + r["stumpings"] + r["run_outs"]],
                          key=lambda r: -(r["catches"] + r["stumpings"] + r["run_outs"]))
        mvp = sorted(rows, key=lambda r: -r["points"])
        return Response({"batting": batting, "bowling": bowling, "fielding": fielding, "mvp": mvp})


class PlayerProfileView(views.APIView):
    """A player's tournament totals and match-by-match record. Public."""

    permission_classes = [IsAuthenticatedOrReadOnly]

    def get(self, request, player_id):
        player = get_object_or_404(
            Player.objects.select_related("team__tournament"), pk=player_id, team__tournament__is_deleted=False
        )
        balls = counted_balls().filter(innings__match__tournament=player.team.tournament)
        involved = balls.filter(
            Q(striker=player) | Q(non_striker=player) | Q(bowler=player) | Q(fielder=player)
        ).values_list("innings__match_id", flat=True).distinct()

        matches = []
        for match in Match.objects.filter(id__in=list(involved)).select_related("team1", "team2").order_by("match_number"):
            s = compute_player_stats(balls.filter(innings__match=match)).get(player.id)
            if s:
                opponent = match.team2 if match.team1_id == player.team_id else match.team1
                matches.append({
                    "match_id": str(match.id), "match_number": match.match_number, "stage": match.stage,
                    "opponent": opponent.name, "result": match.result_summary,
                    "is_mom": match.mom_player_id == player.id, **s,
                })
        totals = compute_player_stats(balls).get(player.id)
        return Response({
            "player": {"id": str(player.id), "name": player.name},
            "team": {"id": str(player.team_id), "name": player.team.name},
            "tournament": {"id": str(player.team.tournament_id), "name": player.team.tournament.name},
            "totals": totals,
            "matches": matches,
        })

