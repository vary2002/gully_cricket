"""Production settings — Docker / cloud instance."""

import dj_database_url
from decouple import config
from django.core.exceptions import ImproperlyConfigured

from .base import *  # noqa: F401,F403

DEBUG = False

if not SECRET_KEY or SECRET_KEY.startswith("change-me"):  # noqa: F405
    raise ImproperlyConfigured("Set DJANGO_SECRET_KEY to a long random value in production.")

# Database — PostgreSQL via DATABASE_URL env var
DATABASES = {
    "default": dj_database_url.config(
        default="postgres://postgres:postgres@db:5432/gullycricket",
        conn_max_age=600,
    )
}

# Security hardening
SECURE_CONTENT_TYPE_NOSNIFF = True
SESSION_COOKIE_SECURE = True
CSRF_COOKIE_SECURE = True
X_FRAME_OPTIONS = "DENY"
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SECURE_REFERRER_POLICY = "same-origin"
# Turn these on once the site is served over HTTPS.
SECURE_SSL_REDIRECT = config("SECURE_SSL_REDIRECT", default=False, cast=bool)
SECURE_HSTS_SECONDS = config("SECURE_HSTS_SECONDS", default=0, cast=int)
SECURE_HSTS_INCLUDE_SUBDOMAINS = SECURE_HSTS_SECONDS > 0

# Rate limits key on the client's IP. Behind nginx it's the last X-Forwarded-For entry; anything
# earlier was sent by the client and can be faked. Add 1 per extra proxy (e.g. a cloud load balancer).
REST_FRAMEWORK["NUM_PROXIES"] = config("NUM_PROXIES", default=1, cast=int)  # noqa: F405

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "root": {"handlers": ["console"], "level": "INFO"},
}
