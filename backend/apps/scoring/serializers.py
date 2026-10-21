from rest_framework import serializers

from .engine import EXTRA_TYPES
from .models import Ball


class BallSerializer(serializers.ModelSerializer):
    class Meta:
        model = Ball
        fields = (
            "id", "innings", "sequence", "over_number", "ball_number",
            "runs_scored", "is_wide", "is_noball", "is_bye", "is_legbye", "is_wicket", "is_boundary",
            "extra_runs", "total_runs", "wicket_type",
            "striker", "non_striker", "bowler", "fielder",
            "dismissed_player", "is_free_hit", "timestamp",
        )
        read_only_fields = fields


class BallInputSerializer(serializers.Serializer):
    """One delivery. Who is batting/bowling comes from the server-side crease.

    runs        – runs off the bat, or the byes / leg-byes / wide runs taken
    extra_type  – null, WIDE, NO_BALL, BYE or LEG_BYE
    noball_extra – for a no-ball, whether `runs` were BYE / LEG_BYE instead of off the bat
    """

    runs = serializers.IntegerField(min_value=0, max_value=7, default=0)
    extra_type = serializers.ChoiceField(choices=EXTRA_TYPES, required=False, allow_null=True)
    noball_extra = serializers.ChoiceField(choices=("BYE", "LEG_BYE"), required=False, allow_null=True)
    is_boundary = serializers.BooleanField(default=True)
    is_wicket = serializers.BooleanField(default=False)
    wicket_type = serializers.ChoiceField(choices=Ball.WicketType.choices, required=False, allow_null=True)
    dismissed_player_id = serializers.UUIDField(required=False, allow_null=True)
    fielder_id = serializers.UUIDField(required=False, allow_null=True)
    expected_sequence = serializers.IntegerField(required=False, min_value=0)
