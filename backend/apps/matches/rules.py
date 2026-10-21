"""Small cricket-rule helpers shared by scoring, standings and exports."""

from decimal import Decimal


def overs_to_balls(overs) -> int:
    """Convert cricket overs notation (e.g. Decimal("4.3")) to legal balls (27)."""
    value = Decimal(str(overs or 0))
    full = int(value)
    balls = int(round((value - full) * 10))
    return full * 6 + balls


def balls_to_overs(balls: int) -> Decimal:
    """Convert legal balls to cricket overs notation (27 -> Decimal("4.3"))."""
    return Decimal(f"{balls // 6}.{balls % 6}")


def match_overs(match) -> int:
    """Overs per innings for a match (a match-level override wins over the tournament)."""
    return getattr(match, "overs", None) or match.tournament.overs


def max_wickets(team, tournament) -> int:
    """Wickets that end an innings: one fewer than the batters actually available."""
    squad = team.players.count()
    available = min(squad, tournament.players_per_team) if squad else tournament.players_per_team
    return max(available - 1, 1)
