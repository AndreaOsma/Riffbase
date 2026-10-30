"""Cross-instance band lookup for the topbar band switcher.

Asks riffbase.org (or whatever RIFFBASE_WAITLIST_API_URL points at) which
other bands the current member's email owns, and — if that email is itself
an accepted riffbase.org signup — its personal "create another band" link.
Each band is a fully separate instance/database, so this app has no other
way to know about any of this. Purely optional: unset on every self-hosted
instance, which disables the feature without any hardcoded dependency on
riffbase.org in the open-source app.
"""
from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request

from modules.constants import RIFFBASE_WAITLIST_API_URL
from modules.sso import landing_headers

logger = logging.getLogger("riffbase-band-directory")


def fetch_band_directory(email: str) -> dict[str, object] | None:
    """Returns {"bands": [{name, url}, ...], "signup_url": str|None}, or None
    on any failure (feature disabled, network hiccup, bad response) — callers
    should fall back to whatever they'd show otherwise, never surface this
    as an error."""
    if not RIFFBASE_WAITLIST_API_URL or not email:
        return None
    payload = json.dumps({"email": email}).encode("utf-8")
    req = urllib.request.Request(
        f"{RIFFBASE_WAITLIST_API_URL}/api/bands-for-email",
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
        logger.warning("could not fetch band directory for %s: %s", email, e)
        return None
    if not isinstance(data, dict):
        return None
    bands = data.get("bands")
    out: list[dict[str, str]] = []
    if isinstance(bands, list):
        for b in bands:
            if not isinstance(b, dict):
                continue
            name = str(b.get("name") or "").strip()
            url = str(b.get("url") or "").strip()
            if name and url:
                out.append({"name": name, "url": url})
    signup_url = data.get("signup_url")
    if not isinstance(signup_url, str) or not signup_url.startswith("https://"):
        signup_url = None
    return {"bands": out, "signup_url": signup_url}
