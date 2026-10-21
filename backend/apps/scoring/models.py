import uuid

from django.db import models


class Ball(models.Model):
    """A single delivery in an innings.

    Runs are split three ways:
      runs_scored  – runs off the bat (credited to the batter and charged to the bowler)
      extra_runs   – byes / leg-byes, or runs taken off a wide
      penalty      – the automatic 1 for a wide or no-ball (derived, not stored)
    total_runs = runs_scored + extra_runs + penalty
    """

    class WicketType(models.TextChoices):
        BOWLED = "BOWLED", "Bowled"
        CAUGHT = "CAUGHT", "Caught"
        LBW = "LBW", "LBW"
        RUN_OUT = "RUN_OUT", "Run Out"
        STUMPED = "STUMPED", "Stumped"
        HIT_WICKET = "HIT_WICKET", "Hit Wicket"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    innings = models.ForeignKey(
        "matches.Innings", on_delete=models.CASCADE, related_name="balls"
    )
    # Order of deliveries within the innings (1, 2, 3, ...).
    sequence = models.PositiveIntegerField(default=0)
    over_number = models.PositiveIntegerField()      # 0-indexed
    ball_number = models.PositiveIntegerField()       # legal ball within over (1-6), 0 for wide/no-ball
    runs_scored = models.PositiveIntegerField(default=0)
    is_wide = models.BooleanField(default=False)
    is_noball = models.BooleanField(default=False)
    is_bye = models.BooleanField(default=False)
    is_legbye = models.BooleanField(default=False)
    is_wicket = models.BooleanField(default=False)
    is_boundary = models.BooleanField(default=False)
    extra_runs = models.PositiveIntegerField(default=0)
    total_runs = models.PositiveIntegerField(default=0)
    wicket_type = models.CharField(
        max_length=20, choices=WicketType.choices, null=True, blank=True
    )
    # RESTRICT: a player with balls recorded can't be deleted on their own (it would corrupt
    # scores), but deleting the whole match/tournament still cascades normally.
    striker = models.ForeignKey(
        "teams.Player", on_delete=models.RESTRICT, related_name="balls_as_striker"
    )
    non_striker = models.ForeignKey(
        "teams.Player", on_delete=models.RESTRICT, related_name="balls_as_non_striker"
    )
    bowler = models.ForeignKey(
        "teams.Player", on_delete=models.RESTRICT, related_name="balls_as_bowler"
    )
    fielder = models.ForeignKey(
        "teams.Player",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="fielding_events",
    )
    dismissed_player = models.ForeignKey(
        "teams.Player",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="dismissals",
    )
    is_free_hit = models.BooleanField(default=False)
    timestamp = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "balls"
        ordering = ["sequence", "timestamp"]

    def __str__(self):
        return f"Over {self.over_number}.{self.ball_number} – {self.total_runs} runs"

    @property
    def is_legal(self):
        return not self.is_wide and not self.is_noball

    @property
    def bowler_runs(self):
        """Runs charged to the bowler (byes and leg-byes are not)."""
        if self.is_wide:
            return self.total_runs
        if self.is_bye or self.is_legbye:
            return self.total_runs - self.extra_runs
        return self.total_runs

    @property
    def is_bowler_wicket(self):
        return self.is_wicket and self.wicket_type not in (
            self.WicketType.RUN_OUT,
        )
