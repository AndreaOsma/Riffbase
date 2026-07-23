"""Environment-backed limits and feature flags for the Riffbase API."""
from __future__ import annotations

import os

# Canonical DB env var for the API runtime.
DB_PATH = os.environ.get("RIFFBASE_DB_PATH", "/data/riffbase.db")
# Optional Vite dist directory for the all-in-one image (SPA + API in one process).
RIFFBASE_STATIC_DIR = (os.environ.get("RIFFBASE_STATIC_DIR") or "").strip()

# Product creator / copyright (footer). Not read from env. Keep in sync with
# src/config.ts — RIFFBASE_CREATOR_COPYRIGHT_NAME
RIFFBASE_CREATOR_ATTRIBUTION = "Andrea Osma Rafael"
MAX_TEXT_SHORT = 2048
MAX_TEXT_LONG = 12000
MAX_IMAGE_BYTES = 6 * 1024 * 1024
# IR / tone sample uploads (WAV impulse responses, short captures).
MAX_TONE_UPLOAD_BYTES = int(
    os.environ.get("RIFFBASE_MAX_TONE_UPLOAD_BYTES", str(8 * 1024 * 1024))
)
MAX_TONE_DATA_URL_CHARS = int(
    os.environ.get("RIFFBASE_MAX_TONE_DATA_URL_CHARS", str(12 * 1024 * 1024))
)
MAX_TONE_CHAIN_JSON_BYTES = 16_384
MAX_AUDIO_UPLOAD_BYTES = int(
    os.environ.get("RIFFBASE_MAX_AUDIO_UPLOAD_BYTES", str(256 * 1024 * 1024))
)
# Legacy cap for JSON data-url audio payloads.
MAX_AUDIO_BYTES = int(
    os.environ.get("RIFFBASE_MAX_AUDIO_DATA_URL_BYTES", str(MAX_AUDIO_UPLOAD_BYTES))
)
# Upload cap for audio-to-score transcription (multipart file on /api/songs/.../transcribe-audio).
MAX_TRANSCRIPTION_UPLOAD_BYTES = int(
    os.environ.get("TRANSCRIPTION_MAX_UPLOAD_BYTES", str(MAX_AUDIO_UPLOAD_BYTES))
)
# Max UTF-8 size for a single MusicXML document (PUT body, job result, DB row).
# Dense transcriptions (e.g. Basic Pitch) exceed ~1 MiB easily; cap below Flask MAX_CONTENT_LENGTH.
MAX_MUSICXML_BYTES = int(
    os.environ.get("RIFFBASE_MAX_MUSICXML_BYTES", str(24 * 1024 * 1024))
)
MAX_IMAGE_DATA_URL_CHARS = 9_000_000
MAX_AUDIO_DATA_URL_CHARS = int(
    os.environ.get("RIFFBASE_MAX_AUDIO_DATA_URL_CHARS", str(400_000_000))
)
MAX_FAVICON_DATA_URL_CHARS = 400_000
MAX_FAVICON_BYTES = 256 * 1024
CF_ACCESS_ACCOUNT_ID = os.environ.get("CF_ACCESS_ACCOUNT_ID", "").strip()
CF_ACCESS_API_TOKEN = os.environ.get("CF_ACCESS_API_TOKEN", "").strip()
CF_ACCESS_USERS_URL = os.environ.get("CF_ACCESS_USERS_URL", "").strip()
CF_ACCESS_APP_DOMAIN = os.environ.get("CF_ACCESS_APP_DOMAIN", "").strip().lower()
CF_ACCESS_MANAGED_POLICY_NAME = (
    os.environ.get("CF_ACCESS_MANAGED_POLICY_NAME", "riffbase-members-managed").strip()
    or "riffbase-members-managed"
)
APP_RUNTIME = os.environ.get("APP_RUNTIME", "selfhosted").strip().lower()
RIFFBASE_BAND_NAME = os.environ.get("RIFFBASE_BAND_NAME", "Band").strip() or "Band"
# Optional visual CSS skin id for frontend (html[data-band-skin]).
RIFFBASE_BAND_SKIN = (os.environ.get("RIFFBASE_BAND_SKIN", "") or "").strip().lower()
ICAL_PRODID = os.environ.get("RIFFBASE_ICAL_PRODID", "-//Riffbase//App//EN").strip() or "-//Riffbase//App//EN"
ICAL_CALNAME = (
    os.environ.get("RIFFBASE_ICAL_CALNAME", RIFFBASE_BAND_NAME).strip() or RIFFBASE_BAND_NAME
)
ICAL_UID_DOMAIN = os.environ.get("RIFFBASE_ICAL_UID_DOMAIN", "riffbase.local").strip() or "riffbase.local"
CALENDAR_WEBCAL_URL = os.environ.get(
    "RIFFBASE_CALENDAR_WEBCAL_URL",
    f"webcal://{ICAL_UID_DOMAIN}/calendar-feed/calendar.ics",
).strip() or f"webcal://{ICAL_UID_DOMAIN}/calendar-feed/calendar.ics"


def env_bool(name: str, default: bool = False) -> bool:
    value = os.environ.get(name)
    if value is None:
        return default
    normalized = value.strip().lower()
    if normalized in {"1", "true", "yes", "on"}:
        return True
    if normalized in {"0", "false", "no", "off"}:
        return False
    return default


BILLING_ENABLED = env_bool("BILLING_ENABLED", False)
SAAS_PORTAL_ENABLED = env_bool("SAAS_PORTAL_ENABLED", False)
MULTITENANCY_ENABLED = env_bool("MULTITENANCY_ENABLED", False)
if APP_RUNTIME != "saas":
    BILLING_ENABLED = False
    SAAS_PORTAL_ENABLED = False
    MULTITENANCY_ENABLED = False

SAAS_PRO_GRANTS_OPERATOR_EMAIL = os.environ.get("SAAS_PRO_GRANTS_OPERATOR_EMAIL", "").strip().lower()

# If true, /api/health calls the Cloudflare API to verify the Account ID and count Access users.
# Set CF_ACCESS_HEALTH_PROBE=1 while debugging a mismatch between the API and the Zero Trust UI.
CF_ACCESS_HEALTH_PROBE = env_bool("CF_ACCESS_HEALTH_PROBE", False)

# Safety default: never remove emails from the managed policy on member updates/deletes.
# Set CF_ACCESS_POLICY_APPEND_ONLY=0 only if you explicitly want removals.
CF_ACCESS_POLICY_APPEND_ONLY = env_bool("CF_ACCESS_POLICY_APPEND_ONLY", True)

# Set RIFFBASE_INSECURE_COOKIES=1 to force Secure=False on session cookies.
# When unset, Secure follows the request scheme / X-Forwarded-Proto (HTTP local
# works; HTTPS production keeps Secure cookies).
INSECURE_COOKIES = env_bool("RIFFBASE_INSECURE_COOKIES", False)

# Set RIFFBASE_NATIVE_AUTH_ENABLED=0 to disable the native login flow entirely.
# Use this when an external proxy (e.g. Cloudflare Access) handles authentication
# and you don't want the login/setup page to appear for unauthenticated requests.
NATIVE_AUTH_ENABLED = env_bool("RIFFBASE_NATIVE_AUTH_ENABLED", True)

# Instagram Graph / Business Login (Meta app credentials — server only).
META_APP_ID = (
    os.environ.get("META_APP_ID", "").strip()
    or os.environ.get("INSTAGRAM_APP_ID", "").strip()
)
META_APP_SECRET = (
    os.environ.get("META_APP_SECRET", "").strip()
    or os.environ.get("INSTAGRAM_APP_SECRET", "").strip()
)
META_GRAPH_VERSION = (os.environ.get("META_GRAPH_VERSION", "v21.0").strip() or "v21.0")
# Canonical public origin for OAuth redirect (e.g. https://riffbase.example.com). Required behind reverse proxies.
RIFFBASE_PUBLIC_URL = os.environ.get("RIFFBASE_PUBLIC_URL", "").strip().rstrip("/")
# Used to seal Instagram tokens and OAuth state; should match Flask SECRET_KEY in production.
RIFFBASE_SECRET_KEY = os.environ.get("RIFFBASE_SECRET_KEY", "").strip()

# SaaS fleet: unique band identifier for grants / provisioning.
RIFFBASE_BAND_KEY = os.environ.get("RIFFBASE_BAND_KEY", "").strip().lower()
# Override seat cap on band instances (set by fleet provisioner).
SAAS_SEAT_LIMIT = os.environ.get("SAAS_SEAT_LIMIT", "").strip()
# Control-plane instance: org panel, billing, fleet API (separate from per-band instances).
SAAS_CONTROL_PLANE = env_bool("SAAS_CONTROL_PLANE", False)
if APP_RUNTIME != "saas":
    SAAS_CONTROL_PLANE = False
# Require authenticated member for /api/* on public SaaS (default on).
SAAS_API_REQUIRE_AUTH = env_bool("SAAS_API_REQUIRE_AUTH", APP_RUNTIME == "saas")
# Bearer token for fleet provisioning API.
FLEET_PROVISION_TOKEN = os.environ.get("FLEET_PROVISION_TOKEN", "").strip()
SAAS_SUPPORT_EMAIL = os.environ.get("SAAS_SUPPORT_EMAIL", "").strip()

# Stripe (control plane only).
STRIPE_SECRET_KEY = os.environ.get("STRIPE_SECRET_KEY", "").strip()
STRIPE_WEBHOOK_SECRET = os.environ.get("STRIPE_WEBHOOK_SECRET", "").strip()
STRIPE_PRICE_MONTHLY = os.environ.get("STRIPE_PRICE_MONTHLY", "").strip()
STRIPE_PRICE_ANNUAL = os.environ.get("STRIPE_PRICE_ANNUAL", "").strip()

# Google Drive OAuth (optional per instance).
GOOGLE_CLIENT_ID = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
GOOGLE_CLIENT_SECRET = os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()
GOOGLE_DRIVE_SCOPES = "https://www.googleapis.com/auth/drive.readonly"
