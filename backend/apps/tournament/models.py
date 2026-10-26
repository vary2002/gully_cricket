import secrets
import uuid

from django.conf import settings
from django.db import models

# No 0/O, 1/I/L — easy to read out loud and type from a poster.
CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
CODE_LENGTH = 6


def new_tournament_code():
    while True:
        code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))
        if not Tournament.objects.filter(code=code).exists():
            return code


def normalize_code(text):
    """'#7k3-m9p ' -> '7K3M9P'."""
    return "".join(ch for ch in text.upper() if ch.isalnum())


class Tournament(models.Model):
    """A gully cricket tournament."""

    class Status(models.TextChoices):
        SETUP = "SETUP", "Setup"
        POOL_STAGE = "POOL_STAGE", "Pool Stage"
        KNOCKOUTS = "KNOCKOUTS", "Knockouts"
        COMPLETED = "COMPLETED", "Completed"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    # Short public ID that viewers can search for, e.g. "7K3M9P".
    code = models.CharField(max_length=CODE_LENGTH, unique=True, default=new_tournament_code, editable=False)
    name = models.CharField(max_length=100)
    overs = models.PositiveIntegerField()
    total_teams = models.PositiveIntegerField()
    players_per_team = models.PositiveIntegerField()
    pool_count = models.PositiveIntegerField()
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.SETUP
    )
    is_deleted = models.BooleanField(default=False)
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="tournaments",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    mot_player = models.ForeignKey(
        "teams.Player",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="mot_awards",
    )
    # Public self-registration is off until the organizer opens it.
    registration_open = models.BooleanField(default=False)
    # 0 = no limit on overs per bowler.
    max_overs_per_bowler = models.PositiveIntegerField(default=0)
    third_place_match = models.BooleanField(default=False)
    # Co-scorers can run the toss and score matches, but cannot change setup.
    scorers = models.ManyToManyField(
        settings.AUTH_USER_MODEL, blank=True, related_name="scoring_tournaments"
    )

    class Meta:
        db_table = "tournaments"
        ordering = ["-created_at"]

    def __str__(self):
        return self.name

    def is_owner(self, user):
        """May manage this tournament: its organizer, or a site Admin."""
        return user.is_authenticated and (self.created_by_id == user.id or user.is_admin)

    def can_score(self, user):
        if not user.is_authenticated:
            return False
        return self.is_owner(user) or self.scorers.filter(id=user.id).exists()


class Pool(models.Model):
    """A pool/group within a tournament."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=50)
    tournament = models.ForeignKey(
        Tournament, on_delete=models.CASCADE, related_name="pools"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "pools"
        unique_together = ("name", "tournament")
        ordering = ["name"]

    def __str__(self):
        return f"{self.tournament.name} – {self.name}"
