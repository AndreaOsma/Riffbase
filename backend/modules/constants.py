"""Environment-backed limits and feature flags for the Studio API."""
from __future__ import annotations

import os

# Canonical DB env var for the API runtime.
DB_PATH = os.environ.get("STUDIO_DB_PATH", "/data/studio.db")

# Product creator / copyright (footer). Not read from env. Keep in sync with
# apps/music-studio/src/config.ts — STUDIO_CREATOR_COPYRIGHT_NAME
STUDIO_CREATOR_ATTRIBUTION = "Andrea Osma Rafael"
MAX_TEXT_SHORT = 2048
MAX_TEXT_LONG = 12000
MAX_IMAGE_BYTES = 6 * 1024 * 1024
MAX_AUDIO_UPLOAD_BYTES = int(
    os.environ.get("STUDIO_MAX_AUDIO_UPLOAD_BYTES", str(256 * 1024 * 1024))
)
# Legacy cap for JSON data-url audio payloads.
MAX_AUDIO_BYTES = int(
    os.environ.get("STUDIO_MAX_AUDIO_DATA_URL_BYTES", str(MAX_AUDIO_UPLOAD_BYTES))
)
# Upload cap for audio-to-score transcription (multipart file on /api/songs/.../transcribe-audio).
MAX_TRANSCRIPTION_UPLOAD_BYTES = int(
    os.environ.get("TRANSCRIPTION_MAX_UPLOAD_BYTES", str(25 * 1024 * 1024))
)
# Max UTF-8 size for a single MusicXML document (PUT body, job result, DB row).
# Dense transcriptions (e.g. Basic Pitch) exceed ~1 MiB easily; cap below Flask MAX_CONTENT_LENGTH.
MAX_MUSICXML_BYTES = int(
    os.environ.get("STUDIO_MAX_MUSICXML_BYTES", str(24 * 1024 * 1024))
)
MAX_IMAGE_DATA_URL_CHARS = 9_000_000
MAX_AUDIO_DATA_URL_CHARS = int(
    os.environ.get("STUDIO_MAX_AUDIO_DATA_URL_CHARS", str(400_000_000))
)
MAX_FAVICON_DATA_URL_CHARS = 400_000
MAX_FAVICON_BYTES = 256 * 1024
CF_ACCESS_ACCOUNT_ID = os.environ.get("CF_ACCESS_ACCOUNT_ID", "").strip()
CF_ACCESS_API_TOKEN = os.environ.get("CF_ACCESS_API_TOKEN", "").strip()
CF_ACCESS_USERS_URL = os.environ.get("CF_ACCESS_USERS_URL", "").strip()
CF_ACCESS_STUDIO_DOMAIN = os.environ.get("CF_ACCESS_STUDIO_DOMAIN", "").strip().lower()
CF_ACCESS_MANAGED_POLICY_NAME = (
    os.environ.get("CF_ACCESS_MANAGED_POLICY_NAME", "studio-members-managed").strip()
    or "studio-members-managed"
)
APP_RUNTIME = os.environ.get("APP_RUNTIME", "selfhosted").strip().lower()
STUDIO_BAND_NAME = os.environ.get("STUDIO_BAND_NAME", "Band").strip() or "Band"
ICAL_PRODID = os.environ.get("STUDIO_ICAL_PRODID", "-//BandStudio//Studio//ES").strip() or "-//BandStudio//Studio//ES"
ICAL_CALNAME = os.environ.get("STUDIO_ICAL_CALNAME", f"{STUDIO_BAND_NAME} Studio").strip() or f"{STUDIO_BAND_NAME} Studio"
ICAL_UID_DOMAIN = os.environ.get("STUDIO_ICAL_UID_DOMAIN", "studio.local").strip() or "studio.local"
CALENDAR_WEBCAL_URL = os.environ.get(
    "STUDIO_CALENDAR_WEBCAL_URL",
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
