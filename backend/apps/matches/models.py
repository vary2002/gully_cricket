import uuid

from django.db import models


class Match(models.Model):
    """A match between two teams."""

    class Stage(models.TextChoices):
        POOL = "POOL", "Pool"
        SEMI_FINAL = "SEMI_FINAL", "Semi Final"
        THIRD_PLACE = "THIRD_PLACE", "Third Place"
        FINAL = "FINAL", "Final"

    class Status(models.TextChoices):
        SCHEDULED = "SCHEDULED", "Scheduled"
        TOSS = "TOSS", "Toss"
        IN_PROGRESS = "IN_PROGRESS", "In Progress"
        INNINGS_BREAK = "INNINGS_BREAK", "Innings Break"
        COMPLETED = "COMPLETED", "Completed"
        FORFEITED = "FORFEITED", "Forfeited"
        ABANDONED = "ABANDONED", "Abandoned"

    class TossDecision(models.TextChoices):
        BAT = "BAT", "Bat"
        BOWL = "BOWL", "Bowl"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    tournament = models.ForeignKey(
        "tournament.Tournament", on_delete=models.CASCADE, related_name="matches"
    )
    team1 = models.ForeignKey(
        "teams.Team", on_delete=models.CASCADE, related_name="matches_as_team1"
    )
    team2 = models.ForeignKey(
        "teams.Team", on_delete=models.CASCADE, related_name="matches_as_team2"
    )
    pool = models.ForeignKey(
        "tournament.Pool",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="matches",
    )
    stage = models.CharField(max_length=20, choices=Stage.choices, default=Stage.POOL)
    match_number = models.PositiveIntegerField()
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.SCHEDULED
    )
    toss_winner = models.ForeignKey(
        "teams.Team",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="toss_wins",
    )
    toss_decision = models.CharField(
        max_length=4, choices=TossDecision.choices, null=True, blank=True
    )
    winner = models.ForeignKey(
        "teams.Team",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="match_wins",
    )
    mom_player = models.ForeignKey(
        "teams.Player",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="mom_awards",
    )
    result_summary = models.CharField(max_length=200, blank=True, default="")
    # Overs per innings for this match only (rain / late start); falls back to the tournament.
    overs = models.PositiveIntegerField(null=True, blank=True)
    scheduled_at = models.DateTimeField(null=True, blank=True)
    venue = models.CharField(max_length=100, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "matches"
        ordering = ["match_number"]

    def __str__(self):
        return f"Match {self.match_number}: {self.team1} vs {self.team2}"


class Innings(models.Model):
    """An innings within a match (each match has 2)."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    match = models.ForeignKey(Match, on_delete=models.CASCADE, related_name="innings")
    innings_number = models.PositiveIntegerField()  # 1, 2, then 3, 4, ... for super overs
    # 0 = a normal innings; 1, 2, ... = which super over this innings belongs to.
    super_over = models.PositiveSmallIntegerField(default=0)
    # Legal balls this innings may last, once rain/delay has changed it (null = the match's overs).
    max_balls = models.PositiveIntegerField(null=True, blank=True)
    batting_team = models.ForeignKey(
        "teams.Team", on_delete=models.CASCADE, related_name="batting_innings"
    )
    bowling_team = models.ForeignKey(
        "teams.Team", on_delete=models.CASCADE, related_name="bowling_innings"
    )
    total_runs = models.PositiveIntegerField(default=0)
    total_wickets = models.PositiveIntegerField(default=0)
    total_overs = models.DecimalField(max_digits=4, decimal_places=1, default=0.0)
    extras = models.PositiveIntegerField(default=0)
    is_completed = models.BooleanField(default=False)
    # Who is at the crease / bowling right now. Kept on the server so a page
    # refresh or a second scorer device sees the same state.
    striker = models.ForeignKey(
        "teams.Player", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    non_striker = models.ForeignKey(
        "teams.Player", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    bowler = models.ForeignKey(
        "teams.Player", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "innings"
        unique_together = ("match", "innings_number")
        ordering = ["innings_number"]

    def __str__(self):
        return f"{self.match} – Innings {self.innings_number}"


class SuperOver(models.Model):
    """A tie-breaker super over for a knockout match."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    match = models.ForeignKey(Match, on_delete=models.CASCADE, related_name="super_overs")
    round = models.PositiveIntegerField(default=1)
    team1_runs = models.PositiveIntegerField(default=0)
    team2_runs = models.PositiveIntegerField(default=0)
    winner = models.ForeignKey("teams.Team", on_delete=models.SET_NULL, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "super_overs"
        unique_together = ("match", "round")
        ordering = ["round"]

    def __str__(self):
        return f"Super Over {self.round} – Match {self.match.match_number}"


class Interruption(models.Model):
    """A stoppage (rain, bad light, late start) that changed an innings' length.

    Recorded at the moment play stopped so the resources lost can be worked out
    with the DLS method: balls bowled and wickets down then, and the innings
    allowance in balls before and after.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    innings = models.ForeignKey(Innings, on_delete=models.CASCADE, related_name="interruptions")
    balls_bowled = models.PositiveIntegerField()
    wickets_lost = models.PositiveIntegerField()
    balls_before = models.PositiveIntegerField()
    balls_after = models.PositiveIntegerField()
    # True when play was abandoned for good (the result then comes from the par score).
    called_off = models.BooleanField(default=False)
    # A first-innings stoppage that also shortened the second innings creates a linked
    # record on the second innings; undoing the first removes both.
    linked_to = models.ForeignKey("self", on_delete=models.CASCADE, null=True, blank=True, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "interruptions"
        ordering = ["created_at"]

    def __str__(self):
        return f"{self.innings}: {self.balls_before} → {self.balls_after} balls at {self.balls_bowled}"
