"""Man of the Match / Man of the Tournament."""

from apps.matches.models import Match

from .stats import compute_player_stats, counted_balls


def calculate_player_points(match_or_tournament):
    """{player_id: MVP points} for a Match or a Tournament."""
    if isinstance(match_or_tournament, Match):
        balls = counted_balls().filter(innings__match=match_or_tournament)
    else:
        balls = counted_balls().filter(innings__match__tournament=match_or_tournament)
    return {pid: s["points"] for pid, s in compute_player_stats(balls).items()}


def _best(stats, prefer_team_players=None):
    if not stats:
        return None
    prefer = prefer_team_players or set()

    def key(pid):
        s = stats[pid]
        return (s["points"], pid in prefer, s["runs"] + s["wickets"] * 20, s["wickets"])

    return max(stats, key=key)


def get_recommended_mom(match):
    """Highest MVP points in the match; ties go to the winning side."""
    stats = compute_player_stats(counted_balls().filter(innings__match=match))
    winners = set(match.winner.players.values_list("id", flat=True)) if match.winner_id else set()
    return _best(stats, winners)


def set_default_mom(match):
    """Pick a Man of the Match automatically if the organizer hasn't chosen one."""
    if match.mom_player_id:
        return
    player_id = get_recommended_mom(match)
    if player_id:
        Match.objects.filter(pk=match.pk).update(mom_player_id=player_id)
        match.mom_player_id = player_id


def finalize_mot(tournament):
    """Determine the Man of the Tournament and save it."""
    stats = compute_player_stats(counted_balls().filter(innings__match__tournament=tournament))
    mot_id = _best(stats)
    tournament.mot_player_id = mot_id
    tournament.save(update_fields=["mot_player"])
    return mot_id
