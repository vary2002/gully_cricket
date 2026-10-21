"""Everything a scoring console or a viewer needs for one match, in one payload."""

from apps.matches.models import Match
from apps.matches.rules import match_overs, max_wickets
from apps.matches.serializers import InningsSerializer, MatchSerializer
from apps.teams.serializers import TeamSerializer

from .engine import innings_balls, next_ball_is_free_hit
from .serializers import BallSerializer


def match_version(match):
    return match.updated_at.isoformat()


def build_live_state(match, user=None):
    match = (
        Match.objects.select_related("tournament", "team1", "team2", "winner")
        .prefetch_related("innings", "super_overs", "team1__players", "team2__players")
        .get(pk=match.pk)
    )
    tournament = match.tournament
    innings_payload = []
    active = None
    target = None
    for inn in match.innings.select_related("batting_team", "bowling_team").order_by("innings_number"):
        balls = innings_balls(inn)
        if active is None and not inn.is_completed:
            active = inn.innings_number
        if inn.innings_number == 1 and inn.is_completed:
            target = inn.total_runs + 1
        innings_payload.append({
            "innings": InningsSerializer(inn).data,
            "balls": BallSerializer(balls, many=True).data,
            "max_wickets": max_wickets(inn.batting_team, tournament),
            "free_hit_next": next_ball_is_free_hit(balls),
        })

    live = match.status in (Match.Status.TOSS, Match.Status.IN_PROGRESS, Match.Status.INNINGS_BREAK)
    return {
        "version": match_version(match),
        "match": MatchSerializer(match).data,
        "tournament": {
            "id": str(tournament.id),
            "name": tournament.name,
            "status": tournament.status,
            "max_overs_per_bowler": tournament.max_overs_per_bowler,
        },
        "teams": TeamSerializer([match.team1, match.team2], many=True).data,
        "innings": innings_payload,
        "active_innings": active if live else None,
        "overs": match_overs(match),
        "target": target,
        "can_score": bool(user and tournament.can_score(user)),
        "is_owner": bool(user and tournament.is_owner(user)),
    }
