from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from rest_framework import serializers

User = get_user_model()


class RegisterSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, min_length=8)

    class Meta:
        model = User
        fields = ("id", "name", "email", "username", "password")
        extra_kwargs = {"name": {"required": True, "allow_blank": False}}

    def validate_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Enter your name.")
        return value

    def validate_email(self, value):
        value = value.strip().lower()
        if User.objects.filter(email__iexact=value).exists():
            raise serializers.ValidationError("An account with this email already exists.")
        return value

    def validate_username(self, value):
        value = value.strip()
        if User.objects.filter(username__iexact=value).exists():
            raise serializers.ValidationError("That username is taken. Try another.")
        return value

    def validate(self, attrs):
        validate_password(attrs["password"], User(email=attrs.get("email"), username=attrs.get("username")))
        return attrs

    def create(self, validated_data):
        return User.objects.create_user(**validated_data)


class UserSerializer(serializers.ModelSerializer):
    role = serializers.CharField(source="effective_role", read_only=True)
    can_organize = serializers.BooleanField(read_only=True)

    class Meta:
        model = User
        fields = ("id", "name", "email", "username", "email_verified", "date_joined", "role", "can_organize")
        read_only_fields = fields


class ManagedUserSerializer(serializers.ModelSerializer):
    """A row on the admin's Users page. Admins may change `role` and `is_active` (blacklist)."""

    role = serializers.ChoiceField(choices=User.Role.choices, source="effective_role")
    tournament_count = serializers.IntegerField(read_only=True)

    class Meta:
        model = User
        fields = ("id", "name", "email", "username", "email_verified", "date_joined", "role", "is_active",
                  "is_superuser", "tournament_count")
        read_only_fields = ("id", "name", "email", "username", "email_verified", "date_joined", "is_superuser")

    def validate(self, attrs):
        admin, user = self.context["request"].user, self.instance
        if user.pk == admin.pk:
            raise serializers.ValidationError("You can't change your own role or block yourself.")
        if user.is_superuser:
            raise serializers.ValidationError("Superusers are managed from the Django admin (/admin).")
        return attrs

    def update(self, instance, validated_data):
        if "effective_role" in validated_data:
            instance.role = validated_data["effective_role"]
        if "is_active" in validated_data:
            instance.is_active = validated_data["is_active"]
        instance.save(update_fields=["role", "is_active"])
        return instance


class PasswordResetConfirmSerializer(serializers.Serializer):
    uid = serializers.CharField()
    token = serializers.CharField()
    password = serializers.CharField(min_length=8)
