"""Cross-instance SSO handoff for the topbar band switcher.

riffbase.org brokers a one-time, 60s-lived token per email. Every call to it
carries RIFFBASE_INTERNAL_TOKEN, so a compromised tenant could mint handoffs
for any email — the same trust boundary as the Resend key it already holds.
Same opt-out shape as band_directory.py: unset RIFFBASE_WAITLIST_API_URL
disables this entirely.
"""
from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request

from modules.constants import (
    RIFFBASE_INTERNAL_TOKEN,
    RIFFBASE_INTERNAL_TOKEN_HEADER,
    RIFFBASE_WAITLIST_API_URL,
)

logger = logging.getLogger("riffbase-sso")


def landing_headers() -> dict[str, str]:
    headers = {
        "Content-Type": "application/json",
        "User-Agent": "riffbase-backend/1.0 (+https://riffbase.org)",
    }
    if RIFFBASE_INTERNAL_TOKEN:
        headers[RIFFBASE_INTERNAL_TOKEN_HEADER] = RIFFBASE_INTERNAL_TOKEN
    return headers


def request_sso_token(email: str) -> str | None:
    """Called right after a normal login succeeds. Returns a token the
    frontend can hand to another of this email's tenants, or None on any
    failure — callers should just fall back to plain (password) links."""
    if not RIFFBASE_WAITLIST_API_URL or not email:
        return None
    payload = json.dumps({"email": email}).encode("utf-8")
    req = urllib.request.Request(
        f"{RIFFBASE_WAITLIST_API_URL}/api/sso/issue",
        data=payload,
        method="POST",
        headers=landing_headers(),
    )
    try:
        with urllib.request.urlopen(req, timeout=3) as resp:
            if resp.status != 200:
                return None
            data = json.loads(resp.read())
    except (urllib.error.URLError, TimeoutError, ValueError) as e:
        logger.warning("could not request sso token for %s: %s", email, e)
        return None
    token = data.get("token") if isinstance(data, dict) else None
    return token if isinstance(token, str) and token else None


def verify_sso_token(token: str) -> str | None:
    """Redeems a token issued by another tenant. Returns the email it was
    issued for, or None if missing/expired/already used/verification
    itself failed — every case must be treated identically by the caller
    (fall through to a normal login screen), never surfaced as a distinct
    error to avoid leaking which case it was."""
    if not RIFFBASE_WAITLIST_API_URL or not token:
        return None
    payload = json.dumps({"token": token}).encode("utf-8")
    req = urllib.request.Request(
        f"{RIFFBASE_WAITLIST_API_URL}/api/sso/verify",
        data=payload,
        method="POST",
        headers=landing_headers(),
    )
    try:
        with urllib.request.urlopen(req, timeout=3) as resp:
            if resp.status != 200:
                return None
            data = json.loads(resp.read())
    except (urllib.error.URLError, TimeoutError, ValueError) as e:
        logger.warning("could not verify sso token: %s", e)
        return None
    email = data.get("email") if isinstance(data, dict) else None
    return email if isinstance(email, str) and email else None


def verify_central_password(email: str, password: str) -> bool | None:
    """Checks a password against the central account at riffbase.org instead
    of this tenant's own (increasingly vestigial) local hash.

    Returns True/False when riffbase.org answered clearly, or None when it
    didn't (unreachable, RIFFBASE_WAITLIST_API_URL unset, or this email has
    no central account yet) — None is the signal callers use to fall back to
    the local password hash rather than reject outright, so a not-yet-
    migrated account or a riffbase.org outage never locks someone out who'd
    otherwise still pass the old check."""
    if not RIFFBASE_WAITLIST_API_URL or not email or not password:
        return None
    payload = json.dumps({"email": email, "password": password}).encode("utf-8")
    req = urllib.request.Request(
        f"{RIFFBASE_WAITLIST_API_URL}/api/auth/verify-password",
        data=payload,
        method="POST",
        headers=landing_headers(),
    )
    try:
        with urllib.request.urlopen(req, timeout=3) as resp:
            if resp.status != 200:
                return None
            data = json.loads(resp.read())
    except (urllib.error.URLError, TimeoutError, ValueError) as e:
        logger.warning("could not verify central password for %s: %s", email, e)
        return None
    if not isinstance(data, dict) or not data.get("exists"):
        return None
    return bool(data.get("ok"))
