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

from apps.matches import dls
from apps.matches.models import Innings, Interruption, Match
from apps.matches.rules import balls_to_overs, match_overs, max_wickets

from .models import Ball

W = Ball.WicketType
LIVE_STATUSES = (Match.Status.TOSS, Match.Status.IN_PROGRESS, Match.Status.INNINGS_BREAK)
SUPER_OVER_WICKETS = 2  # ICC: a super-over innings ends after one over or two wickets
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


def innings_balls_allowed(innings):
    """Legal balls this innings may last (6 in a super over; less after rain)."""
    if innings.super_over:
        return 6
    if innings.max_balls is not None:
        return innings.max_balls
    return match_overs(innings.match) * 6


def innings_overs(innings):
    balls = innings_balls_allowed(innings)
    return balls // 6 if balls % 6 == 0 else round(balls / 6, 3)


def innings_max_wickets(innings):
    full = max_wickets(innings.batting_team, innings.match.tournament)
    return min(SUPER_OVER_WICKETS, full) if innings.super_over else full


def _innings_done(innings, balls, chase_target=None):
    if legal_count(balls) >= innings_balls_allowed(innings):
        return True
    if innings.total_wickets >= innings_max_wickets(innings):
        return True
    return chase_target is not None and innings.total_runs >= chase_target


def _mark_done(innings, done):
    if innings.is_completed != done:
        innings.is_completed = done
        if done:
            innings.striker = innings.non_striker = innings.bowler = None
        innings.save(update_fields=["is_completed", "striker", "non_striker", "bowler"])


def match_dls(match, inn1, inn2):
    """DLS state of the match, or None if no stoppage has shortened either innings.

    Returns r1, r2 (resources %), target (once Team 1 are done), par_now (Team 2's par
    if play stopped this ball), team2_balls (allowance) and whether play was called off.
    """
    stoppages1 = list(inn1.interruptions.all())
    stoppages2 = list(inn2.interruptions.all())
    if not stoppages1 and not stoppages2:
        return None
    start = match_overs(match) * 6
    w1, w2 = innings_max_wickets(inn1), innings_max_wickets(inn2)
    r1 = dls.innings_resources(start, stoppages1, w1)
    r2 = dls.innings_resources(start, stoppages2, w2)
    state = {
        "r1": round(r1, 2), "r2": round(r2, 2), "target": None, "par_now": None,
        "team2_balls": innings_balls_allowed(inn2),
        "called_off": any(st.called_off for st in stoppages2),
        "minimum_overs_for_result": dls.minimum_overs_for_result(match_overs(match)),
    }
    if inn1.is_completed:
        state["target"] = dls.revised_target(inn1.total_runs, r1, r2)
        if not inn2.is_completed:
            left = innings_balls_allowed(inn2) - legal_count(innings_balls(inn2))
            r2_now = r2 - dls.resource(left, inn2.total_wickets, w2)
            state["par_now"] = dls.par_score(inn1.total_runs, r1, r2_now)
    return state


def _dls_result(inn1, inn2, balls2, state):
    """(winner_id, summary) under DLS, or (None, None) on a tie (rule 7)."""
    target, runs = state["target"], inn2.total_runs
    par = target - 1
    t1, t2 = inn1.batting_team, inn2.batting_team
    plural = lambda n, word: f"{n} {word}{'s' if n != 1 else ''}"  # noqa: E731
    if state["called_off"]:
        if runs > par:
            return t2.id, f"{t2.name} won by {plural(runs - par, 'run')} (DLS method)"
        if runs == par:
            return None, None
        return t1.id, f"{t1.name} won by {plural(par - runs, 'run')} (DLS method)"
    if runs >= target:
        wkts_left = innings_max_wickets(inn2) - inn2.total_wickets
        balls_left = state["team2_balls"] - legal_count(balls2)
        tail = f", {plural(balls_left, 'ball')} left" if balls_left > 0 else ""
        return t2.id, f"{t2.name} won by {plural(wkts_left, 'wicket')} (DLS method{tail})"
    if runs == par:
        return None, None
    return t1.id, f"{t1.name} won by {plural(par - runs, 'run')} (DLS method)"


def _main_result(inn1, inn2, balls2, overs):
    """(winner_id, summary) for the main innings, or (None, None) on a tie."""
    if inn2.total_runs > inn1.total_runs:
        wkts_left = innings_max_wickets(inn2) - inn2.total_wickets
        balls_left = innings_balls_allowed(inn2) - legal_count(balls2)
        tail = f" ({balls_left} ball{'s' if balls_left != 1 else ''} left)" if balls_left > 0 else ""
        return inn2.batting_team_id, (
            f"{inn2.batting_team.name} won by {wkts_left} wicket{'s' if wkts_left != 1 else ''}{tail}"
        )
    if inn1.total_runs > inn2.total_runs:
        diff = inn1.total_runs - inn2.total_runs
        return inn1.batting_team_id, f"{inn1.batting_team.name} won by {diff} run{'s' if diff != 1 else ''}"
    return None, None


def _drop_super_overs(match, after_round=0):
    match.innings.filter(super_over__gt=after_round).delete()
    match.super_overs.filter(round__gt=after_round).delete()


def _ordinal(n):
    return {1: "", 2: " 2nd", 3: " 3rd"}.get(n, f" {n}th")


def _sync_super_overs(match, innings):
    """Resolve super-over rounds in order. Returns (status, winner_id, summary)."""
    from apps.matches.models import SuperOver

    rounds = {}
    for inn in innings:
        if inn.super_over:
            rounds.setdefault(inn.super_over, []).append(inn)

    for rnd in sorted(rounds):
        first, second = sorted(rounds[rnd], key=lambda i: i.innings_number)
        balls_a, balls_b = refresh_innings(first), refresh_innings(second)
        done_a = _innings_done(first, balls_a)
        done_b = done_a and bool(balls_b) and _innings_done(second, balls_b, chase_target=first.total_runs + 1)
        _mark_done(first, done_a)
        _mark_done(second, done_b)
        if not done_b:
            match.super_overs.filter(round__gte=rnd).delete()
            _drop_super_overs(match, after_round=rnd)
            return Match.Status.IN_PROGRESS, None, f"Match tied —{_ordinal(rnd)} super over in progress"

        runs = {first.batting_team_id: first.total_runs, second.batting_team_id: second.total_runs}
        winner = None
        if second.total_runs != first.total_runs:
            winner = max(runs, key=runs.get)
        SuperOver.objects.update_or_create(
            match=match, round=rnd,
            defaults={"team1_runs": runs[match.team1_id], "team2_runs": runs[match.team2_id], "winner_id": winner},
        )
        if winner:
            _drop_super_overs(match, after_round=rnd)
            name = match.team1.name if winner == match.team1_id else match.team2.name
            return Match.Status.COMPLETED, winner, f"Match tied — {name} won the{_ordinal(rnd)} super over"

    # No ball-by-ball round in progress: use any result typed in by hand.
    decided = match.super_overs.filter(winner__isnull=False).order_by("-round").first()
    if decided:
        return Match.Status.COMPLETED, decided.winner_id, f"Match tied — {decided.winner.name} won the super over"
    if match.super_overs.exists():
        return Match.Status.COMPLETED, None, "Super over tied — play another super over"
    return Match.Status.COMPLETED, None, "Match tied — super over needed"


def sync_match(match):
    """Recompute innings completion, match status and result from the balls."""
    from apps.tournament.lifecycle import on_match_result_changed

    if match.status in (Match.Status.FORFEITED, Match.Status.ABANDONED, Match.Status.SCHEDULED):
        return match
    all_innings = list(match.innings.select_related("batting_team", "match__tournament").order_by("innings_number"))
    main = {i.innings_number: i for i in all_innings if not i.super_over}
    inn1, inn2 = main.get(1), main.get(2)
    if not inn1 or not inn2:
        return match

    overs = match_overs(match)
    balls1 = refresh_innings(inn1)
    balls2 = refresh_innings(inn2)
    done1 = _innings_done(inn1, balls1)
    _mark_done(inn1, done1)
    rain = match_dls(match, inn1, inn2)
    target = rain["target"] if rain and rain["target"] else inn1.total_runs + 1
    called_off = bool(rain and rain["called_off"])
    done2 = done1 and (bool(balls2) or called_off) and _innings_done(inn2, balls2, chase_target=target)
    _mark_done(inn2, done2)

    old = (match.status, match.winner_id, match.result_summary)
    if done2:
        winner, summary = _dls_result(inn1, inn2, balls2, rain) if rain else _main_result(inn1, inn2, balls2, overs)
        if winner:
            match.status, match.winner_id, match.result_summary = Match.Status.COMPLETED, winner, summary
            _drop_super_overs(match)
        elif match.stage == Match.Stage.POOL:
            tied = "Match tied (DLS method)" if rain else "Match tied"
            match.status, match.winner_id, match.result_summary = Match.Status.COMPLETED, None, tied
            _drop_super_overs(match)
        else:
            match.status, match.winner_id, match.result_summary = _sync_super_overs(match, all_innings)
    else:
        match.winner_id, match.result_summary = None, ""
        _drop_super_overs(match)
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


def _recompute_allowance(innings):
    """An innings' length is whatever its latest remaining stoppage left it with."""
    last = innings.interruptions.order_by("created_at").last()
    innings.max_balls = last.balls_after if last else None
    innings.save(update_fields=["max_balls"])


def _drop_stoppages_after(match, innings, legal_balls):
    """Forget stoppages that happened after the point we're going back to."""
    innings.interruptions.filter(balls_bowled__gt=legal_balls).delete()
    for later in match.innings.filter(innings_number__gt=innings.innings_number, super_over=0):
        later.interruptions.filter(balls_bowled__gt=0).delete()
    for inn in match.innings.filter(super_over=0):
        _recompute_allowance(inn)


def _last_stoppage(match):
    """The most recent stoppage, ignoring second-innings records made by a first-innings one."""
    return (
        Interruption.objects.filter(innings__match=match, innings__super_over=0, linked_to__isnull=True)
        .order_by("-created_at")
        .first()
    )


def _guard_editable(match):
    if match.status in (Match.Status.FORFEITED, Match.Status.ABANDONED):
        raise ValidationError("This match was decided without play, so there is nothing to undo.")


@transaction.atomic
def undo_last_ball(match):
    """Delete the most recent delivery of the match and restore the crease before it."""
    match = _lock(match)
    _guard_editable(match)
    latest_round = match.innings.filter(super_over__gt=0).order_by("-innings_number").first()
    if latest_round is not None:
        pair = match.innings.filter(super_over=latest_round.super_over)
        if not Ball.objects.filter(innings__in=pair).exists():
            pair.delete()  # started by mistake: cancel it
            sync_match(match)
            touch(match)
            return {"cancelled_super_over": latest_round.super_over}

    last = (
        Ball.objects.filter(innings__match=match)
        .select_related("innings")
        .order_by("-innings__innings_number", "-sequence")
        .first()
    )
    # Undo reverses whatever happened last: a ball, or a rain stoppage / "no more play".
    stoppage = _last_stoppage(match)
    if stoppage and (last is None or stoppage.created_at >= last.timestamp):
        stopped = stoppage.innings
        stoppage.delete()  # also removes the linked second-innings record
        for inn in match.innings.filter(super_over=0):
            _recompute_allowance(inn)
        if stoppage.called_off:
            stopped.is_completed = False
            stopped.save(update_fields=["is_completed"])
        sync_match(match)
        touch(match)
        return {"reverted_stoppage": "called_off" if stoppage.called_off else "overs_reduced"}

    if last is None:
        raise ValidationError("There are no balls to undo.")

    innings = last.innings
    match.innings.filter(innings_number__gt=innings.innings_number).update(striker=None, non_striker=None, bowler=None)
    innings.is_completed = False
    innings.striker_id, innings.non_striker_id, innings.bowler_id = (
        last.striker_id, last.non_striker_id, last.bowler_id,
    )
    innings.save(update_fields=["is_completed", "striker", "non_striker", "bowler"])
    undone = {"id": str(last.id), "over_number": last.over_number, "ball_number": last.ball_number,
              "total_runs": last.total_runs, "is_wicket": last.is_wicket}
    last.delete()
    if not innings.super_over:
        _drop_stoppages_after(match, innings, legal_count(innings_balls(innings)))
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
    if not innings.super_over:
        _drop_stoppages_after(match, innings, legal_count(innings_balls(innings)))
    sync_match(match)
    touch(match)
    return removed


# ─── Rain / delays (DLS) ─────────────────────────────────────────────────────

def _main_innings_in_play(match):
    if match.status not in LIVE_STATUSES:
        raise ValidationError("This match is not in progress.")
    innings = active_innings(match)
    if innings is None or innings.super_over:
        raise ValidationError("Overs can't be changed during a super over.")
    return Innings.objects.select_related("batting_team", "match__tournament").get(pk=innings.pk)


@transaction.atomic
def reduce_overs(match, overs, second_innings_overs=None):
    """Shorten the innings in play (and, during the first innings, the second) after a stoppage."""
    match = _lock(match)
    innings = _main_innings_in_play(match)
    balls = innings_balls(innings)
    bowled = legal_count(balls)
    try:
        new_balls = int(overs) * 6
    except (TypeError, ValueError):
        raise ValidationError("Enter the number of overs.")
    allowed = innings_balls_allowed(innings)

    if innings.innings_number == 1 and bowled == 0 and not innings.interruptions.exists():
        # Nothing bowled yet: simply a shorter match for both sides, no DLS needed.
        if not 1 <= int(overs) < match_overs(match):
            raise ValidationError(f"Choose fewer than {match_overs(match)} overs.")
        match.overs = int(overs)
        match.save(update_fields=["overs"])
        touch(match)
        return None

    if new_balls >= allowed:
        raise ValidationError(f"Choose fewer than {balls_to_overs(allowed)} overs — this is for shortening an innings.")
    if new_balls < bowled:
        raise ValidationError(f"{balls_to_overs(bowled)} overs have already been bowled.")

    stoppage = Interruption.objects.create(innings=innings, balls_bowled=bowled, wickets_lost=innings.total_wickets,
                                           balls_before=allowed, balls_after=new_balls)
    innings.max_balls = new_balls
    innings.save(update_fields=["max_balls"])

    if innings.innings_number == 1:
        second = match.innings.get(innings_number=2, super_over=0)
        second_balls = int(second_innings_overs if second_innings_overs not in (None, "") else overs) * 6
        second_allowed = innings_balls_allowed(second)
        if not 6 <= second_balls <= second_allowed:
            raise ValidationError(f"The second innings can have 1 to {balls_to_overs(second_allowed)} overs.")
        if second_balls != second_allowed:
            # Team 2's shorter allocation counts as resources lost before their innings starts.
            Interruption.objects.create(innings=second, balls_bowled=0, wickets_lost=0, linked_to=stoppage,
                                        balls_before=second_allowed, balls_after=second_balls)
            second.max_balls = second_balls
            second.save(update_fields=["max_balls"])

    sync_match(match)
    touch(match)
    return new_balls


@transaction.atomic
def call_off_with_dls(match):
    """No more play possible during the chase: decide by the DLS par score if enough overs were bowled.

    Returns True if a result was produced, False if there weren't enough overs.
    """
    match = _lock(match)
    innings = _main_innings_in_play(match)
    if innings.innings_number != 2:
        return False
    bowled = legal_count(innings_balls(innings))
    if bowled < dls.minimum_overs_for_result(match_overs(match)) * 6:
        return False
    Interruption.objects.create(innings=innings, balls_bowled=bowled, wickets_lost=innings.total_wickets,
                                balls_before=innings_balls_allowed(innings), balls_after=bowled, called_off=True)
    innings.max_balls = bowled
    innings.striker = innings.non_striker = innings.bowler = None
    innings.save(update_fields=["max_balls", "striker", "non_striker", "bowler"])
    sync_match(match)
    touch(match)
    return True


@transaction.atomic
def start_super_over(match):
    """Add the next super-over round (two one-over innings) to a tied knockout match."""
    match = _lock(match)
    if match.stage == Match.Stage.POOL:
        raise ValidationError("Super overs are only for knockout matches.")
    if match.status != Match.Status.COMPLETED or match.winner_id:
        raise ValidationError("A super over is only needed when a knockout match is tied.")

    innings = list(match.innings.order_by("innings_number"))
    previous = innings[-1]  # the side that batted second last time bats first now (ICC)
    played = max([i.super_over for i in innings] + list(match.super_overs.values_list("round", flat=True)))
    rnd = played + 1
    Innings.objects.create(match=match, innings_number=previous.innings_number + 1, super_over=rnd,
                           batting_team_id=previous.batting_team_id, bowling_team_id=previous.bowling_team_id)
    Innings.objects.create(match=match, innings_number=previous.innings_number + 2, super_over=rnd,
                           batting_team_id=previous.bowling_team_id, bowling_team_id=previous.batting_team_id)
    match.status, match.result_summary = Match.Status.IN_PROGRESS, f"Match tied —{_ordinal(rnd)} super over in progress"
    match.save(update_fields=["status", "result_summary"])
    from apps.tournament.lifecycle import on_match_result_changed

    on_match_result_changed(match)
    touch(match)
    return rnd


@transaction.atomic
def start_second_innings(match, striker_id, non_striker_id, bowler_id):
    match = _lock(match)
    if match.status != Match.Status.INNINGS_BREAK:
        raise ValidationError("The first innings isn't finished yet.")
    return set_crease(match, striker_id, non_striker_id, bowler_id)
