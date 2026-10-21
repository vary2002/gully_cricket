"""Tournament progression: setup -> pool stage -> knockouts -> completed."""

import random
import string

from django.db import transaction
from rest_framework.exceptions import ValidationError

from apps.matches.models import Match

from .models import Pool, Tournament
from .standings import compute_standings

FINISHED_STATUSES = (Match.Status.COMPLETED, Match.Status.FORFEITED, Match.Status.ABANDONED)


def sync_pools(tournament):
    """Make the tournament have exactly `pool_count` pools (Pool A, Pool B, ...)."""
    existing = list(tournament.pools.order_by("name"))
    for i in range(len(existing), tournament.pool_count):
        Pool.objects.create(name=f"Pool {string.ascii_uppercase[i]}", tournament=tournament)
    for pool in existing[tournament.pool_count:]:
        pool.teams.update(pool=None)
        pool.delete()


def _round_robin_rounds(teams):
    """Circle-method round robin: list of rounds, each a list of (home, away) pairs."""
    teams = list(teams)
    if len(teams) % 2:
        teams.append(None)  # bye
    n = len(teams)
    rounds = []
    for _ in range(n - 1):
        pairs = [(teams[i], teams[n - 1 - i]) for i in range(n // 2)]
        rounds.append([(a, b) for a, b in pairs if a is not None and b is not None])
        teams = [teams[0], teams[-1]] + teams[1:-1]
    return rounds


@transaction.atomic
def assign_pools_randomly(tournament):
    pools = list(tournament.pools.order_by("name"))
    teams = list(tournament.teams.all())
    random.shuffle(teams)
    for i, team in enumerate(teams):
        team.pool = pools[i % len(pools)]
        team.save(update_fields=["pool"])
    return len(teams)


@transaction.atomic
def generate_fixtures(tournament):
    tournament = Tournament.objects.select_for_update().get(pk=tournament.pk)
    if tournament.status != Tournament.Status.SETUP:
        raise ValidationError("Fixtures can only be generated during setup.")

    teams = list(tournament.teams.prefetch_related("players"))
    pools = list(tournament.pools.order_by("name"))
    if not pools:
        raise ValidationError("No pools found for this tournament.")
    min_teams = max(4, 2 * len(pools))
    if len(teams) < min_teams:
        raise ValidationError(f"At least {min_teams} teams are needed (you have {len(teams)}).")
    short = [t.name for t in teams if t.players.count() < 2]
    if short:
        raise ValidationError(f"These teams need at least 2 players: {', '.join(short)}.")

    # Fill pools evenly with any unassigned teams.
    unassigned = [t for t in teams if t.pool_id is None]
    random.shuffle(unassigned)
    for team in unassigned:
        smallest = min(pools, key=lambda p: p.teams.count())
        team.pool = smallest
        team.save(update_fields=["pool"])
    for pool in pools:
        if pool.teams.count() < 2:
            raise ValidationError(f"{pool.name} needs at least 2 teams.")

    # Interleave rounds across pools so no team plays back-to-back where avoidable.
    pool_rounds = [_round_robin_rounds(pool.teams.order_by("name")) for pool in pools]
    match_number = 0
    created = []
    for r in range(max(len(rounds) for rounds in pool_rounds)):
        for pool, rounds in zip(pools, pool_rounds):
            if r >= len(rounds):
                continue
            for team1, team2 in rounds[r]:
                match_number += 1
                created.append(Match.objects.create(
                    tournament=tournament, team1=team1, team2=team2, pool=pool,
                    stage=Match.Stage.POOL, match_number=match_number,
                ))

    tournament.status = Tournament.Status.POOL_STAGE
    tournament.registration_open = False
    tournament.save(update_fields=["status", "registration_open"])
    return created


def _next_match_number(tournament):
    last = Match.objects.filter(tournament=tournament).order_by("-match_number").first()
    return (last.match_number if last else 0) + 1


@transaction.atomic
def generate_knockouts(tournament):
    tournament = Tournament.objects.select_for_update().get(pk=tournament.pk)
    if tournament.status != Tournament.Status.POOL_STAGE:
        raise ValidationError("Semi-finals can only be generated after the pool stage.")
    pending = Match.objects.filter(tournament=tournament, stage=Match.Stage.POOL).exclude(
        status__in=FINISHED_STATUSES
    ).count()
    if pending:
        raise ValidationError(f"{pending} pool match(es) still need a result.")

    tables = [p["standings"] for p in compute_standings(tournament)]
    if len(tables) == 1:
        t = tables[0]
        if len(t) < 4:
            raise ValidationError("At least 4 teams are needed for semi-finals.")
        pairs = [(t[0], t[3]), (t[1], t[2])]
    elif len(tables) == 2:
        a, b = tables
        pairs = [(a[0], b[1]), (b[0], a[1])]
    elif len(tables) == 4:
        a, b, c, d = tables
        pairs = [(a[0], b[0]), (c[0], d[0])]
    else:
        raise ValidationError("Unsupported number of pools for knockouts.")

    number = _next_match_number(tournament)
    created = []
    for i, (home, away) in enumerate(pairs):
        created.append(Match.objects.create(
            tournament=tournament, team1_id=home["id"], team2_id=away["id"],
            stage=Match.Stage.SEMI_FINAL, match_number=number + i,
        ))
    tournament.status = Tournament.Status.KNOCKOUTS
    tournament.save(update_fields=["status"])
    return created


def _loser(match):
    return match.team2_id if match.winner_id == match.team1_id else match.team1_id


@transaction.atomic
def generate_final(tournament):
    tournament = Tournament.objects.select_for_update().get(pk=tournament.pk)
    if tournament.status != Tournament.Status.KNOCKOUTS:
        raise ValidationError("The final can only be generated during the knockouts.")
    if Match.objects.filter(tournament=tournament, stage=Match.Stage.FINAL).exists():
        raise ValidationError("The final has already been scheduled.")
    semis = list(
        Match.objects.filter(tournament=tournament, stage=Match.Stage.SEMI_FINAL).order_by("match_number")
    )
    if len(semis) != 2:
        raise ValidationError("Both semi-finals must exist before the final.")
    for semi in semis:
        if not semi.winner_id:
            raise ValidationError(
                f"Match {semi.match_number} needs a winner first"
                + (" (it is tied — play a super over)." if semi.status == Match.Status.COMPLETED else ".")
            )

    number = _next_match_number(tournament)
    created = []
    if tournament.third_place_match:
        created.append(Match.objects.create(
            tournament=tournament, team1_id=_loser(semis[0]), team2_id=_loser(semis[1]),
            stage=Match.Stage.THIRD_PLACE, match_number=number,
        ))
        number += 1
    created.append(Match.objects.create(
        tournament=tournament, team1_id=semis[0].winner_id, team2_id=semis[1].winner_id,
        stage=Match.Stage.FINAL, match_number=number,
    ))
    return created


def on_match_result_changed(match):
    """Keep the tournament status in step with the final's result."""
    from apps.scoring.awards import finalize_mot, set_default_mom

    if match.winner_id or match.status in (Match.Status.FORFEITED, Match.Status.ABANDONED):
        set_default_mom(match)

    if match.stage != Match.Stage.FINAL:
        return
    tournament = Tournament.objects.get(pk=match.tournament_id)  # the cached copy may be stale
    if match.winner_id and tournament.status == Tournament.Status.KNOCKOUTS:
        tournament.status = Tournament.Status.COMPLETED
        tournament.save(update_fields=["status"])
        finalize_mot(tournament)
    elif not match.winner_id and tournament.status == Tournament.Status.COMPLETED:
        tournament.status = Tournament.Status.KNOCKOUTS
        tournament.save(update_fields=["status"])


@transaction.atomic
def reset_tournament(tournament):
    """Delete every match and ball and go back to setup (teams and players are kept)."""
    Match.objects.filter(tournament=tournament).delete()
    tournament.status = Tournament.Status.SETUP
    tournament.mot_player = None
    tournament.save(update_fields=["status", "mot_player"])


def next_step(tournament):
    """A short machine-readable hint for what the organizer should do next."""
    matches = Match.objects.filter(tournament=tournament)
    if tournament.status == Tournament.Status.SETUP:
        return "generate_fixtures"
    if tournament.status == Tournament.Status.POOL_STAGE:
        pending = matches.filter(stage=Match.Stage.POOL).exclude(status__in=FINISHED_STATUSES)
        return "play_pool_matches" if pending.exists() else "generate_knockouts"
    if tournament.status == Tournament.Status.KNOCKOUTS:
        if not matches.filter(stage=Match.Stage.FINAL).exists():
            semis = matches.filter(stage=Match.Stage.SEMI_FINAL)
            return "generate_final" if semis.count() == 2 and not semis.filter(winner__isnull=True).exists() \
                else "play_semi_finals"
        return "play_final"
    return "completed"
