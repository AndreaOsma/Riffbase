"""Google Drive OAuth for linking heavy audio files without hosting blobs."""
from __future__ import annotations

import json
import logging
import re
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from flask import abort, request
from itsdangerous import BadSignature, SignatureExpired, URLSafeSerializer, URLSafeTimedSerializer

from modules.constants import (
    GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET,
    GOOGLE_DRIVE_SCOPES,
    RIFFBASE_PUBLIC_URL,
    RIFFBASE_SECRET_KEY,
)
from modules.db import db, get_setting, now_iso, set_setting

logger = logging.getLogger("riffbase-api")

SETTING_TOKEN = "integrations.google_drive.refresh_token_sealed"
SETTING_EMAIL = "integrations.google_drive.email"
SETTING_CONNECTED_AT = "integrations.google_drive.connected_at"
SETTING_CONNECTED_BY = "integrations.google_drive.connected_by_member_id"


def google_drive_configured() -> bool:
    return bool(GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)


def _token_serializer() -> URLSafeSerializer:
    secret = (RIFFBASE_SECRET_KEY or "dev-insecure-google-drive").strip()
    return URLSafeSerializer(secret, salt="google-drive-token-v1")


def _state_serializer() -> URLSafeTimedSerializer:
    secret = (RIFFBASE_SECRET_KEY or "dev-insecure-google-drive-state").strip()
    return URLSafeTimedSerializer(secret, salt="google-drive-oauth-state-v1")


def seal_token(token: str) -> str:
    return _token_serializer().dumps(token.strip())


def unseal_token(sealed: str | None) -> str | None:
    if not sealed:
        return None
    try:
        value = _token_serializer().loads(sealed)
        return str(value).strip() or None
    except BadSignature:
        return None


def make_oauth_state(member_id: int, song_id: int) -> str:
    return _state_serializer().dumps({"mid": int(member_id), "sid": int(song_id)})


def parse_oauth_state(state: str) -> tuple[int, int]:
    try:
        payload = _state_serializer().loads(state, max_age=600)
    except SignatureExpired:
        abort(400, description="google drive oauth state expired")
    except BadSignature:
        abort(400, description="invalid google drive oauth state")
    if not isinstance(payload, dict):
        abort(400, description="invalid google drive oauth state")
    return int(payload["mid"]), int(payload["sid"])


def public_base_url() -> str:
    base = (RIFFBASE_PUBLIC_URL or "").strip().rstrip("/")
    if base:
        return base
    proto = (request.headers.get("X-Forwarded-Proto") or request.scheme or "https").split(",")[0].strip()
    host = (request.headers.get("X-Forwarded-Host") or request.host or "").split(",")[0].strip()
    if not host:
        abort(500, description="cannot determine public URL; set RIFFBASE_PUBLIC_URL")
    return f"{proto}://{host}".rstrip("/")


def redirect_uri() -> str:
    return f"{public_base_url()}/api/integrations/google-drive/callback"


def build_authorize_url(member_id: int, song_id: int) -> str:
    if not google_drive_configured():
        abort(503, description="Google Drive integration is not configured")
    params = {
        "client_id": GOOGLE_CLIENT_ID,
        "redirect_uri": redirect_uri(),
        "response_type": "code",
        "scope": GOOGLE_DRIVE_SCOPES,
        "access_type": "offline",
        "prompt": "consent",
        "state": make_oauth_state(member_id, song_id),
    }
    return "https://accounts.google.com/o/oauth2/v2/auth?" + urllib.parse.urlencode(params)


def _http_post_form(url: str, data: dict[str, str]) -> dict[str, Any]:
    body = urllib.parse.urlencode(data).encode("utf-8")
    req = urllib.request.Request(url, data=body, method="POST")
    req.add_header("Content-Type", "application/x-www-form-urlencoded")
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")[:300]
        logger.warning("google_drive_http_error: %s", detail)
        abort(502, description="google drive token exchange failed")


def complete_oauth(code: str, member_id: int) -> None:
    payload = _http_post_form(
        "https://oauth2.googleapis.com/token",
        {
            "code": code,
            "client_id": GOOGLE_CLIENT_ID,
            "client_secret": GOOGLE_CLIENT_SECRET,
            "redirect_uri": redirect_uri(),
            "grant_type": "authorization_code",
        },
    )
    refresh = str(payload.get("refresh_token") or "").strip()
    if not refresh:
        abort(400, description="google did not return a refresh token")
    access = str(payload.get("access_token") or "").strip()
    email = ""
    if access:
        try:
            req = urllib.request.Request(
                "https://www.googleapis.com/oauth2/v2/userinfo",
                headers={"Authorization": f"Bearer {access}"},
            )
            with urllib.request.urlopen(req, timeout=15) as resp:
                info = json.loads(resp.read().decode("utf-8"))
                email = str(info.get("email") or "")
        except Exception:
            pass
    with db() as conn:
        set_setting(conn, SETTING_TOKEN, seal_token(refresh))
        set_setting(conn, SETTING_EMAIL, email)
        set_setting(conn, SETTING_CONNECTED_AT, now_iso())
        set_setting(conn, SETTING_CONNECTED_BY, str(member_id))


def disconnect_google_drive() -> None:
    with db() as conn:
        set_setting(conn, SETTING_TOKEN, None)
        set_setting(conn, SETTING_EMAIL, None)
        set_setting(conn, SETTING_CONNECTED_AT, None)
        set_setting(conn, SETTING_CONNECTED_BY, None)


def read_connection_status(conn) -> dict[str, object]:
    sealed = get_setting(conn, SETTING_TOKEN)
    return {
        "configured": google_drive_configured(),
        "connected": bool(unseal_token(sealed)),
        "email": get_setting(conn, SETTING_EMAIL) or None,
        "connected_at": get_setting(conn, SETTING_CONNECTED_AT) or None,
    }


def _access_token() -> str:
    with db() as conn:
        sealed = get_setting(conn, SETTING_TOKEN)
    refresh = unseal_token(sealed)
    if not refresh:
        abort(400, description="google drive not connected")
    payload = _http_post_form(
        "https://oauth2.googleapis.com/token",
        {
            "client_id": GOOGLE_CLIENT_ID,
            "client_secret": GOOGLE_CLIENT_SECRET,
            "refresh_token": refresh,
            "grant_type": "refresh_token",
        },
    )
    token = str(payload.get("access_token") or "").strip()
    if not token:
        abort(502, description="could not refresh google drive token")
    return token


def fetch_drive_file_metadata(file_id: str) -> dict[str, Any]:
    token = _access_token()
    url = (
        "https://www.googleapis.com/drive/v3/files/"
        + urllib.parse.quote(file_id)
        + "?fields=id,name,mimeType,webViewLink,webContentLink,size"
    )
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        abort(exc.code if exc.code in {400, 403, 404} else 502, description="could not read drive file")


def drive_recording_url(file_id: str) -> str:
    fid = (file_id or "").strip()
    if not fid:
        abort(400, description="drive_file_id is required")
    return f"drive://{fid}"


def parse_drive_file_id(raw: str) -> str | None:
    text = (raw or "").strip()
    if text.startswith("drive://"):
        return text[8:].strip() or None
    for pattern in (
        r"drive\.google\.com/file/d/([^/]+)",
        r"drive\.google\.com/open\?id=([^&]+)",
        r"docs\.google\.com/uc\?id=([^&]+)",
    ):
        m = re.search(pattern, text)
        if m:
            return m.group(1)
    if re.fullmatch(r"[a-zA-Z0-9_-]{10,}", text):
        return text
    return None
