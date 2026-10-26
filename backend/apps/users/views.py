"""Accounts.

Sessions: the short-lived access token is returned in the response body and kept in
memory by the frontend; the refresh token is only ever sent as an httpOnly cookie
scoped to /api/auth/, so page scripts can never read it.
"""

import logging

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.contrib.auth.tokens import default_token_generator
from django.core.cache import cache
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.mail import send_mail
from django.db.models import Count, Q
from django.template.loader import render_to_string
from django.utils.encoding import force_bytes, force_str
from django.utils.http import urlsafe_base64_decode, urlsafe_base64_encode
from django.utils.text import slugify
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token
from rest_framework import generics, permissions, status
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView
from rest_framework.exceptions import AuthenticationFailed, ValidationError
from rest_framework_simplejwt.exceptions import InvalidToken, TokenError
from rest_framework_simplejwt.serializers import TokenRefreshSerializer
from rest_framework_simplejwt.tokens import RefreshToken, UntypedToken
from rest_framework_simplejwt.views import TokenObtainPairView

from .serializers import (
    ManagedUserSerializer, PasswordResetConfirmSerializer, RegisterSerializer, UserSerializer,
)
from .tokens import email_verification_token

logger = logging.getLogger(__name__)
User = get_user_model()


# ─── Session cookie helpers ──────────────────────────────────────────────────

def _set_refresh_cookie(response, refresh):
    response.set_cookie(
        settings.AUTH_REFRESH_COOKIE,
        str(refresh),
        max_age=int(settings.SIMPLE_JWT["REFRESH_TOKEN_LIFETIME"].total_seconds()),
        httponly=True,
        secure=settings.AUTH_COOKIE_SECURE,
        samesite="Lax",
        path=settings.AUTH_COOKIE_PATH,
    )
    return response


def _clear_refresh_cookie(response):
    response.delete_cookie(settings.AUTH_REFRESH_COOKIE, path=settings.AUTH_COOKIE_PATH, samesite="Lax")
    return response


def _session_response(user, code=status.HTTP_200_OK, **extra):
    refresh = RefreshToken.for_user(user)
    response = Response(
        {"access": str(refresh.access_token), "user": UserSerializer(user).data, **extra}, status=code
    )
    return _set_refresh_cookie(response, refresh)


def _refresh_from(request):
    return request.COOKIES.get(settings.AUTH_REFRESH_COOKIE) or request.data.get("refresh") or ""


def _unique_username(preferred):
    base = slugify(preferred or "")[:30] or "player"
    candidate, n = base, 1
    while User.objects.filter(username__iexact=candidate).exists():
        n += 1
        candidate = f"{base}-{n}"
    return candidate


def _send_action_email(user, *, subject, heading, intro, button, link, ignore):
    """An email whose point is one button: HTML with the button, plus a plain-text fallback.

    Returns False (and logs why) instead of raising when the mail server fails.
    """
    name = user.name or user.username
    days = max(1, settings.PASSWORD_RESET_TIMEOUT // 86400)  # both token generators use this lifetime
    text = (f"Hi {name},\n\n{intro}\n{link}\n\n"
            f"This link works once and expires in {days} day{'s' if days != 1 else ''}. {ignore}")
    html = render_to_string("users/action_email.html", {
        "subject": subject, "preheader": intro, "heading": heading, "name": name, "intro": intro,
        "button": button, "link": link, "days": days, "ignore": ignore,
    })
    try:
        send_mail(subject, text, settings.DEFAULT_FROM_EMAIL, [user.email], html_message=html)
        return True
    except Exception:
        logger.exception("Could not send %r to %s (check the EMAIL_* settings)", subject, user.email)
        return False


def send_verification_email(user):
    uid = urlsafe_base64_encode(force_bytes(user.pk))
    token = email_verification_token.make_token(user)
    return _send_action_email(
        user,
        subject="Confirm your Gully Cricket email",
        heading="Confirm your email",
        intro="Confirm your email address to start creating tournaments.",
        button="Confirm email",
        link=f"{settings.FRONTEND_URL}/verify-email?uid={uid}&token={token}",
        ignore="If you didn't sign up, you can ignore this email.",
    )


class AuthThrottleMixin:
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth"


# ─── Login / register / refresh / logout ─────────────────────────────────────

class LoginView(AuthThrottleMixin, TokenObtainPairView):
    """Email + password login. Emails are matched case-insensitively."""

    def post(self, request, *args, **kwargs):
        data = request.data.copy()
        email = (data.get("email") or "").strip()
        user = User.objects.filter(email__iexact=email).first()
        data["email"] = user.email if user else email
        serializer = self.get_serializer(data=data)
        serializer.is_valid(raise_exception=True)
        response = Response({
            "access": serializer.validated_data["access"],
            "user": UserSerializer(serializer.user).data,
        })
        return _set_refresh_cookie(response, serializer.validated_data["refresh"])


class RegisterView(AuthThrottleMixin, generics.CreateAPIView):
    """Create an account, email a verification link and log straight in."""

    serializer_class = RegisterSerializer
    permission_classes = [permissions.AllowAny]

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        send_verification_email(user)
        return _session_response(user, status.HTTP_201_CREATED)


def _rotation_key(jti):
    return f"auth:rotated:{jti}"


def _recent_replacement(raw):
    """If `raw` was rotated moments ago, the still-valid token that replaced it.

    The new cookie can be lost on a flaky connection (or when the page is left
    mid-request). Without this, the next attempt would present the old, now
    blacklisted token and the user would be logged out.
    """
    try:
        jti = UntypedToken(raw)["jti"]  # signature and expiry are still checked
    except TokenError:
        return None
    for _ in range(3):  # follow a short chain of quick successive rotations
        replacement = cache.get(_rotation_key(jti))
        if not replacement:
            return None
        try:
            RefreshToken(replacement)  # raises if it was blacklisted too (e.g. logged out)
            return replacement
        except TokenError:
            jti = UntypedToken(replacement)["jti"]
    return None


class RefreshView(APIView):
    """Swap the refresh cookie for a new access token (and a rotated cookie)."""

    permission_classes = [permissions.AllowAny]
    authentication_classes = []

    def post(self, request):
        raw = _refresh_from(request)
        serializer = TokenRefreshSerializer(data={"refresh": raw})
        try:
            serializer.is_valid(raise_exception=True)
        except AuthenticationFailed:  # the account was blacklisted
            return _clear_refresh_cookie(Response({"error": "This account has been blocked."},
                                                  status=status.HTTP_401_UNAUTHORIZED))
        except User.DoesNotExist:  # the account was deleted
            return _clear_refresh_cookie(Response({"error": "Session expired. Please log in again."},
                                                  status=status.HTTP_401_UNAUTHORIZED))
        except (InvalidToken, TokenError, ValidationError):
            replacement = _recent_replacement(raw) if raw else None
            if replacement:
                response = Response({"access": str(RefreshToken(replacement).access_token)})
                return _set_refresh_cookie(response, replacement)
            return _clear_refresh_cookie(Response({"error": "Session expired. Please log in again."},
                                                  status=status.HTTP_401_UNAUTHORIZED))
        response = Response({"access": serializer.validated_data["access"]})
        new_refresh = serializer.validated_data.get("refresh")
        if new_refresh:
            cache.set(_rotation_key(UntypedToken(raw)["jti"]), new_refresh,
                      settings.AUTH_REFRESH_REUSE_GRACE_SECONDS)
            _set_refresh_cookie(response, new_refresh)
        return response


class LogoutView(APIView):
    """Blacklist the refresh token and clear the cookie."""

    permission_classes = [permissions.AllowAny]
    authentication_classes = []

    def post(self, request):
        try:
            RefreshToken(_refresh_from(request)).blacklist()
        except TokenError:
            pass  # already invalid — nothing to do
        return _clear_refresh_cookie(Response(status=status.HTTP_205_RESET_CONTENT))


class MeView(generics.RetrieveAPIView):
    """Return the currently authenticated user."""

    serializer_class = UserSerializer

    def get_object(self):
        return self.request.user


class AuthProvidersView(APIView):
    """Which social sign-in options are configured on this server."""

    permission_classes = [permissions.AllowAny]

    def get(self, request):
        return Response({"google": bool(settings.GOOGLE_CLIENT_ID)})


class SocialLoginView(AuthThrottleMixin, APIView):
    """Sign in with a Google ID token (from Google Identity Services)."""

    permission_classes = [permissions.AllowAny]

    def post(self, request):
        provider = request.data.get("provider")
        token = request.data.get("token")
        if provider != "google" or not token:
            return Response({"error": "Send a Google sign-in token."}, status=status.HTTP_400_BAD_REQUEST)
        if not settings.GOOGLE_CLIENT_ID:
            return Response({"error": "Google sign-in is not set up on this server."},
                            status=status.HTTP_400_BAD_REQUEST)
        try:
            info = id_token.verify_oauth2_token(token, google_requests.Request(), settings.GOOGLE_CLIENT_ID)
        except ValueError:
            logger.info("Rejected Google sign-in token", exc_info=True)
            return Response({"error": "Google sign-in failed. Please try again."},
                            status=status.HTTP_401_UNAUTHORIZED)

        email = (info.get("email") or "").lower()
        if not email or not info.get("email_verified"):
            return Response({"error": "Your Google account email is not verified."},
                            status=status.HTTP_401_UNAUTHORIZED)

        user = User.objects.filter(email__iexact=email).first()
        if user and not user.is_active:
            return Response({"error": "This account has been blocked."}, status=status.HTTP_403_FORBIDDEN)
        created = user is None
        if created:
            user = User(email=email, name=(info.get("name") or "")[:150],
                        username=_unique_username(info.get("name") or email.split("@")[0]), email_verified=True)
            user.set_unusable_password()
            user.save()
        elif not user.email_verified:
            user.email_verified = True  # Google has confirmed they own this address
            user.save(update_fields=["email_verified"])
        return _session_response(user, created=created)


# ─── Email verification ──────────────────────────────────────────────────────

def _user_from_uid(uid):
    try:
        return User.objects.get(pk=force_str(urlsafe_base64_decode(uid)))
    except (User.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        return None


class VerifyEmailView(AuthThrottleMixin, APIView):
    """{uid, token} from the emailed link."""

    permission_classes = [permissions.AllowAny]

    def post(self, request):
        user = _user_from_uid(request.data.get("uid", ""))
        if user and user.email_verified:
            return Response({"detail": "Your email is already confirmed.", "user": UserSerializer(user).data})
        if user is None or not email_verification_token.check_token(user, request.data.get("token", "")):
            return Response({"error": "This confirmation link is invalid or has expired."},
                            status=status.HTTP_400_BAD_REQUEST)
        user.email_verified = True
        user.save(update_fields=["email_verified"])
        return Response({"detail": "Email confirmed. You can create tournaments now.",
                         "user": UserSerializer(user).data})


class ResendVerificationView(APIView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "verify_resend"

    def post(self, request):
        if request.user.email_verified:
            return Response({"detail": "Your email is already confirmed."})
        if not send_verification_email(request.user):
            return Response({"error": "We couldn't send the email right now. Please try again later."},
                            status=status.HTTP_503_SERVICE_UNAVAILABLE)
        return Response({"detail": f"We sent a new link to {request.user.email}."})


# ─── Password reset ──────────────────────────────────────────────────────────

class PasswordResetRequestView(AuthThrottleMixin, APIView):
    """Email a reset link. Always answers the same way so emails can't be probed."""

    permission_classes = [permissions.AllowAny]

    def post(self, request):
        email = (request.data.get("email") or "").strip()
        user = User.objects.filter(email__iexact=email, is_active=True).first()
        if user:
            uid = urlsafe_base64_encode(force_bytes(user.pk))
            token = default_token_generator.make_token(user)
            _send_action_email(
                user,
                subject="Reset your Gully Cricket password",
                heading="Choose a new password",
                intro="Someone (hopefully you) asked to reset your Gully Cricket password.",
                button="Reset password",
                link=f"{settings.FRONTEND_URL}/reset-password?uid={uid}&token={token}",
                ignore="If you didn't ask for this, you can ignore this email — your password stays the same.",
            )
        return Response({"detail": "If that email has an account, a reset link is on its way."})


class PasswordResetConfirmView(AuthThrottleMixin, APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        serializer = PasswordResetConfirmSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        user = _user_from_uid(data["uid"])
        if user is None or not default_token_generator.check_token(user, data["token"]):
            return Response({"error": "This reset link is invalid or has expired."},
                            status=status.HTTP_400_BAD_REQUEST)
        try:
            validate_password(data["password"], user)
        except DjangoValidationError as e:
            return Response({"password": list(e.messages)}, status=status.HTTP_400_BAD_REQUEST)
        user.set_password(data["password"])
        # Resetting by email proves the address is theirs.
        user.email_verified = True
        user.save(update_fields=["password", "email_verified"])
        return Response({"detail": "Password updated. You can log in now."})


# ─── User management (Admins only) ───────────────────────────────────────────

class IsSiteAdmin(permissions.BasePermission):
    message = "Only admins can manage users."

    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and request.user.is_admin)


class ManagedUserListView(generics.ListAPIView):
    """Every account, newest first. `?search=` name/username/email, `?role=`, `?status=active|blacklisted`."""

    serializer_class = ManagedUserSerializer
    permission_classes = [IsSiteAdmin]

    def get_queryset(self):
        qs = User.objects.annotate(
            tournament_count=Count("tournaments", filter=Q(tournaments__is_deleted=False))
        )
        params = self.request.query_params
        search = (params.get("search") or "").strip()
        if search:
            qs = qs.filter(Q(name__icontains=search) | Q(username__icontains=search) | Q(email__icontains=search))
        role = params.get("role")
        if role == User.Role.ADMIN:
            qs = qs.filter(Q(role=role) | Q(is_superuser=True))
        elif role in User.Role.values:
            qs = qs.filter(role=role, is_superuser=False)
        status_filter = params.get("status")
        if status_filter in ("active", "blacklisted"):
            qs = qs.filter(is_active=status_filter == "active")
        return qs

    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        everyone = User.objects.all()
        admins = Q(role=User.Role.ADMIN) | Q(is_superuser=True)
        response.data["totals"] = {
            "all": everyone.count(),
            "USER": everyone.filter(role=User.Role.USER, is_superuser=False).count(),
            "SUBSCRIBER": everyone.filter(role=User.Role.SUBSCRIBER, is_superuser=False).count(),
            "ADMIN": everyone.filter(admins).count(),
            "blacklisted": everyone.filter(is_active=False).count(),
        }
        return response


class ManagedUserDetailView(generics.UpdateAPIView):
    """PATCH {role} or {is_active}. Admins can't change themselves or superusers."""

    serializer_class = ManagedUserSerializer
    permission_classes = [IsSiteAdmin]
    http_method_names = ["patch"]

    def get_queryset(self):
        return User.objects.annotate(
            tournament_count=Count("tournaments", filter=Q(tournaments__is_deleted=False))
        )
