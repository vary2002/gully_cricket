import uuid

from django.contrib.auth.models import AbstractUser
from django.db import models


class User(AbstractUser):
    """Custom user model with UUID primary key.

    Roles: everyone signs up as a User (can watch, and score where added as a scorer).
    Subscribers can also create tournaments. Admins manage users and every tournament.
    Django superusers always count as Admins. Blacklisting sets `is_active` to False.
    """

    class Role(models.TextChoices):
        USER = "USER", "User"
        SUBSCRIBER = "SUBSCRIBER", "Subscriber"
        ADMIN = "ADMIN", "Admin"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    role = models.CharField(max_length=20, choices=Role.choices, default=Role.USER)
    email = models.EmailField(unique=True)
    # Display name. Unlike `username` (a unique handle), several people can share one.
    name = models.CharField(max_length=150, blank=True)
    # Set once the user clicks the link we email them (or signs in with Google).
    email_verified = models.BooleanField(default=False)

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = ["username"]

    class Meta:
        db_table = "users"
        ordering = ["-date_joined"]

    def __str__(self):
        return self.email

    @property
    def effective_role(self):
        return self.Role.ADMIN if self.is_superuser else self.role

    @property
    def is_admin(self):
        return self.effective_role == self.Role.ADMIN

    @property
    def can_organize(self):
        return self.effective_role in (self.Role.SUBSCRIBER, self.Role.ADMIN)
