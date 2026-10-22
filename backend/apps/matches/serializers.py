from rest_framework import serializers

from .models import Innings, Match, SuperOver
from .rules import match_overs


class InningsSerializer(serializers.ModelSerializer):
    class Meta:
        model = Innings
        fields = (
            "id", "match", "innings_number", "super_over", "max_balls", "batting_team", "bowling_team",
            "total_runs", "total_wickets", "total_overs", "extras", "is_completed",
            "striker", "non_striker", "bowler",
        )
        read_only_fields = fields


class SuperOverSerializer(serializers.ModelSerializer):
    class Meta:
        model = SuperOver
        fields = ("id", "match", "round", "team1_runs", "team2_runs", "winner", "created_at")
        read_only_fields = fields


class MatchSerializer(serializers.ModelSerializer):
    innings = InningsSerializer(many=True, read_only=True)
    super_overs = SuperOverSerializer(many=True, read_only=True)
    team1_name = serializers.CharField(source="team1.name", read_only=True)
    team2_name = serializers.CharField(source="team2.name", read_only=True)
    tournament_name = serializers.CharField(source="tournament.name", read_only=True)
    effective_overs = serializers.SerializerMethodField()

    class Meta:
        model = Match
        fields = (
            "id", "tournament", "tournament_name", "team1", "team2", "team1_name", "team2_name", "pool", "stage",
            "match_number", "status", "toss_winner", "toss_decision",
            "winner", "mom_player", "result_summary", "innings", "super_overs",
            "overs", "effective_overs", "scheduled_at", "venue",
            "created_at", "updated_at",
        )
        read_only_fields = (
            "id", "tournament", "team1", "team2", "pool", "stage", "match_number", "status",
            "toss_winner", "toss_decision", "winner", "mom_player", "result_summary",
            "created_at", "updated_at",
        )

    def get_effective_overs(self, obj):
        return match_overs(obj)

    def validate_overs(self, value):
        if value is None:
            return value
        if value < 1 or value > 50:
            raise serializers.ValidationError("Overs must be between 1 and 50.")
        match = self.instance
        if match is not None and (
            match.status not in (Match.Status.SCHEDULED, Match.Status.TOSS)
            or match.innings.filter(balls__isnull=False).exists()
        ):
            raise serializers.ValidationError("Overs can only be changed before the first ball.")
        return value


class TossSerializer(serializers.Serializer):
    toss_winner_id = serializers.UUIDField()
    decision = serializers.ChoiceField(choices=Match.TossDecision.choices)


class SuperOverInputSerializer(serializers.Serializer):
    team1_runs = serializers.IntegerField(min_value=0, max_value=60)
    team2_runs = serializers.IntegerField(min_value=0, max_value=60)
