"""Everything a scoring console or a viewer needs for one match, in one payload."""

from apps.matches.models import Match
from apps.matches.rules import match_overs
from apps.matches.serializers import InningsSerializer, MatchSerializer
from apps.teams.serializers import TeamSerializer

from .engine import innings_balls, innings_max_wickets, innings_overs, next_ball_is_free_hit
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
    first_of_pair = {}  # super_over round -> first innings of that pair
    for inn in match.innings.select_related("batting_team", "bowling_team", "match__tournament").order_by("innings_number"):
        balls = innings_balls(inn)
        if active is None and not inn.is_completed:
            active = inn
        partner = first_of_pair.get(inn.super_over)
        if partner is None:
            first_of_pair[inn.super_over] = inn
        innings_payload.append({
            "innings": InningsSerializer(inn).data,
            "balls": BallSerializer(balls, many=True).data,
            "overs": innings_overs(inn),
            "max_wickets": innings_max_wickets(inn),
            # Runs needed to win, for the second innings of a pair once the first is over.
            "target": partner.total_runs + 1 if partner is not None and partner.is_completed else None,
            "free_hit_next": next_ball_is_free_hit(balls),
        })

    live = match.status in (Match.Status.TOSS, Match.Status.IN_PROGRESS, Match.Status.INNINGS_BREAK)
    current = next((b for b in innings_payload if active and b["innings"]["id"] == str(active.id)), None)
    main_chase = next((b for b in innings_payload if b["innings"]["innings_number"] == 2), None)
    shown = current if live and current else main_chase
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
        "active_innings": active.innings_number if live and active else None,
        # Overs and target of the innings being played (1 over in a super over).
        "overs": current["overs"] if live and current else match_overs(match),
        "target": shown["target"] if shown else None,
        "can_score": bool(user and tournament.can_score(user)),
        "is_owner": bool(user and tournament.is_owner(user)),
    }
