from django.db import transaction
from rest_framework import serializers

from apps.tournament.models import Tournament

from .models import Player, Team


def _clean_name(value):
    value = " ".join((value or "").split())
    if not value:
        raise serializers.ValidationError("Name cannot be blank.")
    return value


class PlayerSerializer(serializers.ModelSerializer):
    class Meta:
        model = Player
        fields = ("id", "name", "team", "created_at")
        read_only_fields = ("id", "team", "created_at")

    def validate_name(self, value):
        value = _clean_name(value)
        team = self.context.get("team") or getattr(self.instance, "team", None)
        if team is not None:
            clash = team.players.filter(name__iexact=value)
            if self.instance is not None:
                clash = clash.exclude(pk=self.instance.pk)
            if clash.exists():
                raise serializers.ValidationError(f"{value} is already in this team.")
        return value


class TeamSerializer(serializers.ModelSerializer):
    players = PlayerSerializer(many=True, read_only=True)
    player_count = serializers.SerializerMethodField()

    class Meta:
        model = Team
        fields = ("id", "name", "tournament", "pool", "players", "player_count", "created_at")
        read_only_fields = ("id", "tournament", "created_at")

    def get_player_count(self, obj):
        return len(obj.players.all())

    def _tournament(self):
        return self.context.get("tournament") or getattr(self.instance, "tournament", None)

    def validate_name(self, value):
        value = _clean_name(value)
        tournament = self._tournament()
        if tournament is not None:
            clash = tournament.teams.filter(name__iexact=value)
            if self.instance is not None:
                clash = clash.exclude(pk=self.instance.pk)
            if clash.exists():
                raise serializers.ValidationError(f"A team called {value} is already registered.")
        return value

    def validate_pool(self, pool):
        tournament = self._tournament()
        if pool is not None and tournament is not None and pool.tournament_id != tournament.id:
            raise serializers.ValidationError("That pool belongs to another tournament.")
        if (
            self.instance is not None
            and pool != self.instance.pool
            and tournament.status != Tournament.Status.SETUP
        ):
            raise serializers.ValidationError("Pools can only be changed during setup.")
        return pool


class PublicTeamRegistrationSerializer(serializers.Serializer):
    """Lets a captain register their team and squad without an account."""

    team_name = serializers.CharField(max_length=100)
    player_names = serializers.ListField(
        child=serializers.CharField(max_length=100), min_length=2
    )

    def validate(self, data):
        tournament = self.context["tournament"]
        if tournament.status != Tournament.Status.SETUP or not tournament.registration_open:
            raise serializers.ValidationError("Registration is closed for this tournament.")
        if tournament.teams.count() >= tournament.total_teams:
            raise serializers.ValidationError("This tournament is already full.")

        data["team_name"] = _clean_name(data["team_name"])
        if tournament.teams.filter(name__iexact=data["team_name"]).exists():
            raise serializers.ValidationError({"team_name": "That team name is already taken."})

        names = [_clean_name(n) for n in data["player_names"] if n and n.strip()]
        if len(names) < 2:
            raise serializers.ValidationError({"player_names": "Add at least 2 players."})
        if len(names) > tournament.players_per_team:
            raise serializers.ValidationError(
                {"player_names": f"Too many players. Maximum is {tournament.players_per_team}."}
            )
        lowered = [n.lower() for n in names]
        if len(set(lowered)) != len(lowered):
            raise serializers.ValidationError({"player_names": "Each player name must be different."})
        data["player_names"] = names
        return data

    @transaction.atomic
    def create(self, validated_data):
        tournament = Tournament.objects.select_for_update().get(pk=self.context["tournament"].pk)
        if tournament.teams.count() >= tournament.total_teams:
            raise serializers.ValidationError("This tournament is already full.")
        team = Team.objects.create(name=validated_data["team_name"], tournament=tournament)
        for name in validated_data["player_names"]:  # one by one so the entry order is kept
            Player.objects.create(name=name, team=team)
        return team
