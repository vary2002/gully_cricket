from rest_framework import serializers

from .models import Pool, Tournament

STRUCTURAL_FIELDS = ("overs", "total_teams", "players_per_team", "pool_count")


class TournamentSerializer(serializers.ModelSerializer):
    is_owner = serializers.SerializerMethodField()
    can_score = serializers.SerializerMethodField()
    team_count = serializers.SerializerMethodField()
    organizer = serializers.CharField(source="created_by.username", read_only=True)

    class Meta:
        model = Tournament
        fields = (
            "id", "code", "name", "overs", "total_teams", "players_per_team",
            "pool_count", "status", "created_by", "organizer", "created_at", "updated_at",
            "mot_player", "registration_open", "max_overs_per_bowler", "third_place_match",
            "is_owner", "can_score", "team_count",
        )
        read_only_fields = ("id", "code", "status", "created_by", "created_at", "updated_at", "mot_player")

    def _user(self):
        request = self.context.get("request")
        return getattr(request, "user", None)

    def get_is_owner(self, obj):
        user = self._user()
        return bool(user and obj.is_owner(user))

    def get_can_score(self, obj):
        user = self._user()
        return bool(user and obj.can_score(user))

    def get_team_count(self, obj):
        return obj.teams.count()

    def validate_total_teams(self, value):
        if value < 4 or value % 2 != 0:
            raise serializers.ValidationError("Must be an even number of at least 4.")
        return value

    def validate_overs(self, value):
        if value < 1 or value > 50:
            raise serializers.ValidationError("Overs must be between 1 and 50.")
        return value

    def validate_players_per_team(self, value):
        if value < 2 or value > 15:
            raise serializers.ValidationError("Players per team must be between 2 and 15.")
        return value

    def validate_pool_count(self, value):
        if value not in (1, 2, 4):
            raise serializers.ValidationError("Pool count must be 1, 2, or 4.")
        return value

    def validate(self, attrs):
        instance = self.instance
        get = lambda f: attrs.get(f, getattr(instance, f, None))  # noqa: E731

        total_teams, pool_count, overs = get("total_teams"), get("pool_count"), get("overs")
        if total_teams and pool_count and total_teams // pool_count < 2:
            raise serializers.ValidationError(
                {"pool_count": "Each pool needs at least 2 teams. Use fewer pools or more teams."}
            )
        if pool_count == 1 and total_teams and total_teams < 4:
            raise serializers.ValidationError({"total_teams": "Knockouts need at least 4 teams."})

        max_bowler = get("max_overs_per_bowler") or 0
        if overs and max_bowler and max_bowler > overs:
            raise serializers.ValidationError(
                {"max_overs_per_bowler": "Cannot be more than the overs in an innings."}
            )

        if instance is not None:
            changed = [f for f in STRUCTURAL_FIELDS if f in attrs and attrs[f] != getattr(instance, f)]
            if changed and instance.status != Tournament.Status.SETUP:
                raise serializers.ValidationError(
                    "Overs, teams, squad size and pools can only be changed during setup. "
                    "Reset the tournament first if you really need to change them."
                )
            if "total_teams" in changed and instance.teams.count() > attrs["total_teams"]:
                raise serializers.ValidationError(
                    {"total_teams": f"{instance.teams.count()} teams are already registered."}
                )
        return attrs


class PoolSerializer(serializers.ModelSerializer):
    class Meta:
        model = Pool
        fields = ("id", "name", "tournament", "created_at")
        read_only_fields = ("id", "created_at")
