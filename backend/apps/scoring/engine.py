"""Ball-by-ball scoring engine.

Design:
  * Who is batting/bowling lives on the Innings (striker / non_striker / bowler),
    so every scorer device and a page refresh see the same crease.
  * Totals, innings completion and the match result are always *recomputed*
    from the recorded balls (`refresh_innings` + `sync_match`). Recording,
    undoing and rewinding therefore can never leave the score inconsistent.
  * Every write runs inside a transaction that locks the match row, so two quick
    taps (or two devices) can't record overlapping deliveries.
"""

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import APIException, ValidationError

from apps.matches.models import Innings, Match
from apps.matches.rules import balls_to_overs, match_overs, max_wickets

from .models import Ball

W = Ball.WicketType
LIVE_STATUSES = (Match.Status.TOSS, Match.Status.IN_PROGRESS, Match.Status.INNINGS_BREAK)
STRIKER_ONLY_DISMISSALS = {W.BOWLED, W.CAUGHT, W.LBW, W.STUMPED, W.HIT_WICKET}
ALLOWED_DISMISSALS = {
    None: set(W.values),
    "WIDE": {W.STUMPED, W.RUN_OUT, W.HIT_WICKET},
    "NO_BALL": {W.RUN_OUT},
    "BYE": {W.RUN_OUT},
    "LEG_BYE": {W.RUN_OUT},
}
EXTRA_TYPES = ("WIDE", "NO_BALL", "BYE", "LEG_BYE")


class ScoreConflict(APIException):
    status_code = 409
    default_detail = "The score changed on another device. Refreshing…"
    default_code = "score_conflict"


# ─── Read helpers ────────────────────────────────────────────────────────────

def innings_balls(innings):
    return list(Ball.objects.filter(innings=innings).order_by("sequence"))


def legal_count(balls):
    return sum(1 for b in balls if b.is_legal)


def dismissed_ids(balls):
    return {b.dismissed_player_id for b in balls if b.is_wicket and b.dismissed_player_id}


def next_ball_is_free_hit(balls):
    if not balls:
        return False
    last = balls[-1]
    return last.is_noball or (last.is_free_hit and last.is_wide)


def previous_over_bowler(balls):
    """Bowler of the last *completed* over (used to stop consecutive overs)."""
    legal = [b for b in balls if b.is_legal]
    if not legal or len(legal) % 6:
        return None
    return legal[-1].bowler_id


def bowler_legal_balls(balls, bowler_id):
    return sum(1 for b in balls if b.is_legal and b.bowler_id == bowler_id)


def active_innings(match):
    for inn in match.innings.order_by("innings_number"):
        if not inn.is_completed:
            return inn
    return None


def _lock(match):
    """Lock the match row for the rest of the transaction."""
    return Match.objects.select_for_update().select_related("tournament").get(pk=match.pk)


def touch(match):
    """Bump the match's updated_at (used as the live 'version') and notify listeners."""
    Match.objects.filter(pk=match.pk).update(updated_at=timezone.now())
    from apps.matches.realtime import broadcast_match_update

    transaction.on_commit(lambda: broadcast_match_update(match))


# ─── Crease ──────────────────────────────────────────────────────────────────

def validate_crease(innings, striker_id, non_striker_id, bowler_id, balls=None):
    """Raise ValidationError if the proposed crease is not allowed. Any id may be None."""
    balls = innings_balls(innings) if balls is None else balls
    batting = set(innings.batting_team.players.values_list("id", flat=True))
    bowling = set(innings.bowling_team.players.values_list("id", flat=True))
    out = dismissed_ids(balls)

    for pid, label in ((striker_id, "Striker"), (non_striker_id, "Non-striker")):
        if pid is None:
            continue
        if pid not in batting:
            raise ValidationError(f"{label} must be from {innings.batting_team.name}.")
        if pid in out:
            raise ValidationError(f"{label} is already out.")
    if striker_id and striker_id == non_striker_id:
        raise ValidationError("Striker and non-striker must be different players.")

    if bowler_id is None:
        return
    if bowler_id not in bowling:
        raise ValidationError(f"Bowler must be from {innings.bowling_team.name}.")

    legal = legal_count(balls)
    starting_over = legal % 6 == 0
    if starting_over and len(bowling) > 1 and bowler_id == previous_over_bowler(balls):
        raise ValidationError("A bowler can't bowl two overs in a row.")
    quota = innings.match.tournament.max_overs_per_bowler
    if quota and starting_over and bowler_legal_balls(balls, bowler_id) >= quota * 6:
        raise ValidationError(f"This bowler has already bowled their {quota} over(s).")


def _parse_uuid(value):
    import uuid

    if value in (None, ""):
        return None
    try:
        return uuid.UUID(str(value))
    except ValueError:
        raise ValidationError("Invalid player id.")


@transaction.atomic
def set_crease(match, striker_id=..., non_striker_id=..., bowler_id=...):
    """Update any of striker / non_striker / bowler on the active innings (Ellipsis = unchanged)."""
    match = _lock(match)
    if match.status not in LIVE_STATUSES:
        raise ValidationError("This match is not in progress.")
    innings = active_innings(match)
    if innings is None:
        raise ValidationError("No innings in progress.")

    s = innings.striker_id if striker_id is ... else _parse_uuid(striker_id)
    ns = innings.non_striker_id if non_striker_id is ... else _parse_uuid(non_striker_id)
    b = innings.bowler_id if bowler_id is ... else _parse_uuid(bowler_id)
    validate_crease(innings, s, ns, b)

    innings.striker_id, innings.non_striker_id, innings.bowler_id = s, ns, b
    innings.save(update_fields=["striker", "non_striker", "bowler"])
    if match.status == Match.Status.INNINGS_BREAK and innings.innings_number == 2 and s and ns and b:
        match.status = Match.Status.IN_PROGRESS
        match.save(update_fields=["status"])
    touch(match)
    return innings


def crease_after(ball):
    """(striker, non_striker, bowler) immediately after `ball` was bowled."""
    s, ns = ball.striker_id, ball.non_striker_id
    if (ball.runs_scored + ball.extra_runs) % 2 == 1:
        s, ns = ns, s
    if ball.is_wicket and ball.dismissed_player_id:
        if s == ball.dismissed_player_id:
            s = None
        elif ns == ball.dismissed_player_id:
            ns = None
    bowler = ball.bowler_id
    if ball.is_legal and ball.ball_number == 6:
        s, ns = ns, s
        bowler = None
    return s, ns, bowler


# ─── Recompute ───────────────────────────────────────────────────────────────

def refresh_innings(innings, balls=None):
    balls = innings_balls(innings) if balls is None else balls
    innings.total_runs = sum(b.total_runs for b in balls)
    innings.total_wickets = sum(1 for b in balls if b.is_wicket)
    innings.extras = sum(b.extra_runs + (1 if not b.is_legal else 0) for b in balls)
    innings.total_overs = balls_to_overs(legal_count(balls))
    innings.save(update_fields=["total_runs", "total_wickets", "extras", "total_overs"])
    return balls


def _innings_done(innings, balls, overs, chase_target=None):
    if legal_count(balls) >= overs * 6:
        return True
    if innings.total_wickets >= max_wickets(innings.batting_team, innings.match.tournament):
        return True
    return chase_target is not None and innings.total_runs >= chase_target


def _result(match, inn1, inn2, balls2, overs):
    """Return (winner_id, summary)."""
    if inn2.total_runs > inn1.total_runs:
        wkts_left = max_wickets(inn2.batting_team, match.tournament) - inn2.total_wickets
        balls_left = overs * 6 - legal_count(balls2)
        tail = f" ({balls_left} ball{'s' if balls_left != 1 else ''} left)" if balls_left > 0 else ""
        return inn2.batting_team_id, (
            f"{inn2.batting_team.name} won by {wkts_left} wicket{'s' if wkts_left != 1 else ''}{tail}"
        )
    if inn1.total_runs > inn2.total_runs:
        diff = inn1.total_runs - inn2.total_runs
        return inn1.batting_team_id, f"{inn1.batting_team.name} won by {diff} run{'s' if diff != 1 else ''}"

    decided = match.super_overs.filter(winner__isnull=False).order_by("-round").first()
    if decided:
        return decided.winner_id, f"Match tied — {decided.winner.name} won the super over"
    if match.stage == Match.Stage.POOL:
        return None, "Match tied"
    return None, "Match tied — super over needed"


def sync_match(match):
    """Recompute innings completion, match status and result from the balls."""
    from apps.tournament.lifecycle import on_match_result_changed

    if match.status in (Match.Status.FORFEITED, Match.Status.ABANDONED, Match.Status.SCHEDULED):
        return match
    innings = {i.innings_number: i for i in match.innings.select_related("batting_team", "match")}
    inn1, inn2 = innings.get(1), innings.get(2)
    if not inn1 or not inn2:
        return match

    overs = match_overs(match)
    balls1 = refresh_innings(inn1)
    balls2 = refresh_innings(inn2)
    done1 = _innings_done(inn1, balls1, overs)
    done2 = done1 and bool(balls2) and _innings_done(inn2, balls2, overs, chase_target=inn1.total_runs + 1)

    for inn, done in ((inn1, done1), (inn2, done2)):
        if inn.is_completed != done:
            inn.is_completed = done
            if done:
                inn.striker = inn.non_striker = inn.bowler = None
            inn.save(update_fields=["is_completed", "striker", "non_striker", "bowler"])

    old = (match.status, match.winner_id, match.result_summary)
    if done2:
        match.status = Match.Status.COMPLETED
        match.winner_id, match.result_summary = _result(match, inn1, inn2, balls2, overs)
        if inn1.total_runs != inn2.total_runs:
            match.super_overs.all().delete()
    else:
        match.winner_id, match.result_summary = None, ""
        match.super_overs.all().delete()
        if done1:
            started = balls2 or (inn2.striker_id and inn2.non_striker_id and inn2.bowler_id)
            match.status = Match.Status.IN_PROGRESS if started else Match.Status.INNINGS_BREAK
        else:
            match.status = Match.Status.IN_PROGRESS if balls1 else Match.Status.TOSS

    if (match.status, match.winner_id, match.result_summary) != old:
        match.save(update_fields=["status", "winner", "result_summary"])
        if match.status == Match.Status.COMPLETED or old[0] == Match.Status.COMPLETED:
            on_match_result_changed(match)
    return match


# ─── Record / undo / rewind ──────────────────────────────────────────────────

def _validate_delivery(data, innings, balls):
    extra = data.get("extra_type") or None
    if extra not in (None, *EXTRA_TYPES):
        raise ValidationError("Unknown extra type.")
    runs = int(data.get("runs", 0))
    if runs < 0 or runs > 7:
        raise ValidationError("Runs must be between 0 and 7.")

    wicket_type = data.get("wicket_type") or None
    if not data.get("is_wicket"):
        return extra, runs, None, None, None

    if wicket_type not in W.values:
        raise ValidationError("Choose how the batter got out.")
    if wicket_type not in ALLOWED_DISMISSALS[extra]:
        label = {"WIDE": "a wide", "NO_BALL": "a no-ball", "BYE": "a bye", "LEG_BYE": "a leg-bye"}[extra]
        raise ValidationError(f"A batter can't be {W(wicket_type).label.lower()} off {label}.")
    if next_ball_is_free_hit(balls) and wicket_type != W.RUN_OUT:
        raise ValidationError("It's a free hit — only a run out can dismiss the batter.")
    if wicket_type != W.RUN_OUT and runs:
        raise ValidationError("Only a run out can happen after runs were taken.")

    dismissed = _parse_uuid(data.get("dismissed_player_id")) or innings.striker_id
    if dismissed not in (innings.striker_id, innings.non_striker_id):
        raise ValidationError("The dismissed batter must be at the crease.")
    if wicket_type in STRIKER_ONLY_DISMISSALS and dismissed != innings.striker_id:
        raise ValidationError("Only the striker can be out that way.")

    fielder = _parse_uuid(data.get("fielder_id"))
    if wicket_type in (W.CAUGHT, W.STUMPED) and not fielder:
        raise ValidationError("Choose the fielder.")
    if fielder and not innings.bowling_team.players.filter(id=fielder).exists():
        raise ValidationError(f"Fielder must be from {innings.bowling_team.name}.")
    return extra, runs, wicket_type, dismissed, fielder


@transaction.atomic
def record_ball(match, data):
    """Record one delivery on the active innings. Returns (ball, events)."""
    match = _lock(match)
    if match.status not in LIVE_STATUSES:
        raise ValidationError("This match is not in progress.")
    innings = active_innings(match)
    if innings is None:
        raise ValidationError("No innings in progress.")
    innings = Innings.objects.select_related("batting_team", "bowling_team", "match__tournament").get(pk=innings.pk)
    balls = innings_balls(innings)

    expected = data.get("expected_sequence")
    if expected is not None and int(expected) != len(balls):
        raise ScoreConflict()
    if not (innings.striker_id and innings.non_striker_id and innings.bowler_id):
        raise ValidationError("Pick the striker, non-striker and bowler first.")
    validate_crease(innings, innings.striker_id, innings.non_striker_id, innings.bowler_id, balls)

    extra, runs, wicket_type, dismissed, fielder = _validate_delivery(data, innings, balls)
    is_wide, is_noball = extra == "WIDE", extra == "NO_BALL"
    is_bye, is_legbye = extra == "BYE", extra == "LEG_BYE"
    if is_noball and data.get("noball_extra") in ("BYE", "LEG_BYE"):
        is_bye, is_legbye = data["noball_extra"] == "BYE", data["noball_extra"] == "LEG_BYE"

    off_bat = runs if extra is None or (is_noball and not (is_bye or is_legbye)) else 0
    extra_runs = runs - off_bat
    penalty = 1 if (is_wide or is_noball) else 0
    legal_before = legal_count(balls)
    is_legal = not (is_wide or is_noball)

    ball = Ball.objects.create(
        innings=innings,
        sequence=len(balls) + 1,
        over_number=legal_before // 6,
        ball_number=(legal_before % 6) + 1 if is_legal else 0,
        runs_scored=off_bat,
        extra_runs=extra_runs,
        total_runs=off_bat + extra_runs + penalty,
        is_wide=is_wide,
        is_noball=is_noball,
        is_bye=is_bye,
        is_legbye=is_legbye,
        is_boundary=off_bat in (4, 6) and bool(data.get("is_boundary", True)),
        is_wicket=wicket_type is not None,
        wicket_type=wicket_type,
        dismissed_player_id=dismissed,
        fielder_id=fielder,
        striker_id=innings.striker_id,
        non_striker_id=innings.non_striker_id,
        bowler_id=innings.bowler_id,
        is_free_hit=next_ball_is_free_hit(balls),
    )

    innings.striker_id, innings.non_striker_id, innings.bowler_id = crease_after(ball)
    innings.save(update_fields=["striker", "non_striker", "bowler"])
    sync_match(match)
    touch(match)
    innings.refresh_from_db()

    events = {
        "over_complete": ball.is_legal and ball.ball_number == 6,
        "wicket": ball.is_wicket,
        "free_hit_next": next_ball_is_free_hit(balls + [ball]),
        "innings_complete": innings.is_completed,
        "match_complete": match.status == Match.Status.COMPLETED,
        "needs_batter": not innings.is_completed and not (innings.striker_id and innings.non_striker_id),
        "needs_bowler": not innings.is_completed and not innings.bowler_id,
    }
    return ball, events


def _guard_editable(match):
    if match.status in (Match.Status.FORFEITED, Match.Status.ABANDONED):
        raise ValidationError("This match was decided without play, so there is nothing to undo.")


@transaction.atomic
def undo_last_ball(match):
    """Delete the most recent delivery of the match and restore the crease before it."""
    match = _lock(match)
    _guard_editable(match)
    last = (
        Ball.objects.filter(innings__match=match)
        .select_related("innings")
        .order_by("-innings__innings_number", "-sequence")
        .first()
    )
    if last is None:
        raise ValidationError("There are no balls to undo.")

    innings = last.innings
    if innings.innings_number == 1:
        match.innings.filter(innings_number=2).update(striker=None, non_striker=None, bowler=None)
    innings.is_completed = False
    innings.striker_id, innings.non_striker_id, innings.bowler_id = (
        last.striker_id, last.non_striker_id, last.bowler_id,
    )
    innings.save(update_fields=["is_completed", "striker", "non_striker", "bowler"])
    undone = {"id": str(last.id), "over_number": last.over_number, "ball_number": last.ball_number,
              "total_runs": last.total_runs, "is_wicket": last.is_wicket}
    last.delete()
    sync_match(match)
    touch(match)
    return undone


@transaction.atomic
def rewind_to(match, ball_id):
    """Delete every delivery after `ball_id` (including later innings)."""
    match = _lock(match)
    _guard_editable(match)
    target = Ball.objects.filter(id=ball_id, innings__match=match).select_related("innings").first()
    if target is None:
        raise ValidationError("Ball not found in this match.")
    innings = target.innings

    removed = Ball.objects.filter(innings=innings, sequence__gt=target.sequence).delete()[0]
    later = match.innings.filter(innings_number__gt=innings.innings_number)
    removed += Ball.objects.filter(innings__in=later).delete()[0]
    later.update(striker=None, non_striker=None, bowler=None, is_completed=False)

    innings.is_completed = False
    innings.striker_id, innings.non_striker_id, innings.bowler_id = crease_after(target)
    innings.save(update_fields=["is_completed", "striker", "non_striker", "bowler"])
    sync_match(match)
    touch(match)
    return removed


@transaction.atomic
def start_second_innings(match, striker_id, non_striker_id, bowler_id):
    match = _lock(match)
    if match.status != Match.Status.INNINGS_BREAK:
        raise ValidationError("The first innings isn't finished yet.")
    return set_crease(match, striker_id, non_striker_id, bowler_id)
