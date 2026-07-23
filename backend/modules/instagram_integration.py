"""Instagram Business Login (OAuth) and cached media feed for the band socials page."""
from __future__ import annotations

import json
import logging
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any

from flask import abort, request
from itsdangerous import BadSignature, SignatureExpired, URLSafeSerializer, URLSafeTimedSerializer

from modules.constants import (
    META_APP_ID,
    META_APP_SECRET,
    META_GRAPH_VERSION,
    RIFFBASE_PUBLIC_URL,
    RIFFBASE_SECRET_KEY,
)
from modules.db import db, get_setting, now_iso, set_setting

logger = logging.getLogger("riffbase-api")

SETTING_TOKEN = "integrations.instagram.access_token_sealed"
SETTING_USER_ID = "integrations.instagram.user_id"
SETTING_USERNAME = "integrations.instagram.username"
SETTING_TOKEN_EXPIRES = "integrations.instagram.token_expires_at"
SETTING_CONNECTED_AT = "integrations.instagram.connected_at"
SETTING_LAST_SYNC = "integrations.instagram.last_sync_at"
SETTING_LAST_SYNC_ERROR = "integrations.instagram.last_sync_error"

OAUTH_SCOPES = "instagram_business_basic"
MAX_FEED_ITEMS = 24
MAX_PUBLISH_IMAGE_BYTES = 8 * 1024 * 1024
MAX_PUBLISH_VIDEO_BYTES = 100 * 1024 * 1024
PUBLISH_STAGING_TTL_SECONDS = 7200
CONTAINER_POLL_INTERVAL_S = 2.0
CONTAINER_POLL_MAX_WAIT_S = 120.0

SETTING_OAUTH_SCOPES = "integrations.instagram.oauth_scopes"


def instagram_oauth_configured() -> bool:
    return bool(META_APP_ID and META_APP_SECRET)


def _token_serializer() -> URLSafeSerializer:
    secret = (RIFFBASE_SECRET_KEY or "dev-insecure-instagram-token").strip()
    return URLSafeSerializer(secret, salt="instagram-access-token-v1")


def _state_serializer() -> URLSafeTimedSerializer:
    secret = (RIFFBASE_SECRET_KEY or "dev-insecure-instagram-state").strip()
    return URLSafeTimedSerializer(secret, salt="instagram-oauth-state-v1")


def seal_access_token(token: str) -> str:
    return _token_serializer().dumps(token.strip())


def unseal_access_token(sealed: str | None) -> str | None:
    if not sealed:
        return None
    try:
        value = _token_serializer().loads(sealed)
        return str(value).strip() or None
    except BadSignature:
        return None


def make_oauth_state(member_id: int) -> str:
    return _state_serializer().dumps({"mid": int(member_id)})


def parse_oauth_state(state: str) -> int:
    try:
        payload = _state_serializer().loads(state, max_age=600)
    except SignatureExpired:
        abort(400, description="instagram oauth state expired")
    except BadSignature:
        abort(400, description="invalid instagram oauth state")
    if not isinstance(payload, dict) or "mid" not in payload:
        abort(400, description="invalid instagram oauth state")
    return int(payload["mid"])


def public_base_url() -> str:
    base = (RIFFBASE_PUBLIC_URL or "").strip().rstrip("/")
    if base:
        return base
    proto = (request.headers.get("X-Forwarded-Proto") or request.scheme or "https").split(",")[0].strip()
    host = (request.headers.get("X-Forwarded-Host") or request.host or "").split(",")[0].strip()
    if not host:
        abort(500, description="cannot determine public URL for Instagram OAuth; set RIFFBASE_PUBLIC_URL")
    return f"{proto}://{host}".rstrip("/")


def oauth_redirect_uri() -> str:
    return f"{public_base_url()}/api/integrations/instagram/callback"


def build_authorize_url(member_id: int) -> str:
    if not instagram_oauth_configured():
        abort(503, description="Instagram integration is not configured on the server")
    state = make_oauth_state(member_id)
    params = {
        "client_id": META_APP_ID,
        "redirect_uri": oauth_redirect_uri(),
        "response_type": "code",
        "scope": OAUTH_SCOPES,
        "state": state,
    }
    return "https://www.instagram.com/oauth/authorize?" + urllib.parse.urlencode(params)


def _http_request(
    method: str,
    url: str,
    *,
    form: dict[str, str] | None = None,
    timeout: float = 30.0,
) -> dict[str, Any]:
    data = urllib.parse.urlencode(form).encode("utf-8") if form else None
    req = urllib.request.Request(url, data=data, method=method.upper())
    if form:
        req.add_header("Content-Type", "application/x-www-form-urlencoded")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        logger.warning("instagram_api_http_error url=%s status=%s body=%s", url, exc.code, body[:500])
        raise RuntimeError(f"Instagram API error ({exc.code})") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError("Instagram API unreachable") from exc
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise RuntimeError("Instagram API returned invalid JSON") from exc
    if not isinstance(parsed, dict):
        raise RuntimeError("Instagram API returned unexpected payload")
    return parsed


def exchange_authorization_code(code: str) -> tuple[str, str]:
    payload = _http_request(
        "POST",
        "https://api.instagram.com/oauth/access_token",
        form={
            "client_id": META_APP_ID,
            "client_secret": META_APP_SECRET,
            "grant_type": "authorization_code",
            "redirect_uri": oauth_redirect_uri(),
            "code": code.strip(),
        },
    )
    token = str(payload.get("access_token") or "").strip()
    user_id = str(payload.get("user_id") or "").strip()
    if not token or not user_id:
        raise RuntimeError("Instagram token exchange did not return credentials")
    return token, user_id


def exchange_long_lived_token(short_token: str) -> tuple[str, int]:
    qs = urllib.parse.urlencode(
        {
            "grant_type": "ig_exchange_token",
            "client_secret": META_APP_SECRET,
            "access_token": short_token,
        }
    )
    payload = _http_request("GET", f"https://graph.instagram.com/access_token?{qs}")
    token = str(payload.get("access_token") or "").strip()
    expires_in = int(payload.get("expires_in") or 0)
    if not token:
        raise RuntimeError("Instagram long-lived token exchange failed")
    return token, expires_in


def refresh_long_lived_token(access_token: str) -> tuple[str, int]:
    qs = urllib.parse.urlencode(
        {
            "grant_type": "ig_refresh_token",
            "access_token": access_token,
        }
    )
    payload = _http_request("GET", f"https://graph.instagram.com/refresh_access_token?{qs}")
    token = str(payload.get("access_token") or "").strip()
    expires_in = int(payload.get("expires_in") or 0)
    if not token:
        raise RuntimeError("Instagram token refresh failed")
    return token, expires_in


def fetch_instagram_profile(access_token: str) -> dict[str, str]:
    qs = urllib.parse.urlencode({"fields": "user_id,username", "access_token": access_token})
    payload = _http_request(
        "GET",
        f"https://graph.instagram.com/{META_GRAPH_VERSION}/me?{qs}",
    )
    user_id = str(payload.get("user_id") or payload.get("id") or "").strip()
    username = str(payload.get("username") or "").strip().lstrip("@")
    if not user_id:
        raise RuntimeError("Instagram profile response missing user id")
    return {"user_id": user_id, "username": username}


def _token_expires_iso(expires_in_seconds: int) -> str:
    when = datetime.now(timezone.utc) + timedelta(seconds=max(0, expires_in_seconds - 3600))
    return when.strftime("%Y-%m-%dT%H:%M:%SZ")


def has_publish_scope(conn) -> bool:
    stored = (get_setting(conn, SETTING_OAUTH_SCOPES) or "").strip().lower()
    return "instagram_business_content_publish" in stored


def read_connection_status(conn) -> dict[str, object]:
    user_id = (get_setting(conn, SETTING_USER_ID) or "").strip()
    username = (get_setting(conn, SETTING_USERNAME) or "").strip().lstrip("@")
    token_sealed = get_setting(conn, SETTING_TOKEN)
    connected = bool(user_id and token_sealed and unseal_access_token(token_sealed))
    profile_url = f"https://www.instagram.com/{urllib.parse.quote(username)}/" if username else ""
    publish_granted = has_publish_scope(conn) if connected else False
    return {
        "configured": instagram_oauth_configured(),
        "connected": connected,
        "can_publish": connected and publish_granted,
        "needs_reconnect_for_publish": connected and not publish_granted,
        "user_id": user_id or None,
        "username": username or None,
        "profile_url": profile_url,
        "connected_at": (get_setting(conn, SETTING_CONNECTED_AT) or "").strip() or None,
        "last_sync_at": (get_setting(conn, SETTING_LAST_SYNC) or "").strip() or None,
        "last_sync_error": (get_setting(conn, SETTING_LAST_SYNC_ERROR) or "").strip() or None,
        "token_expires_at": (get_setting(conn, SETTING_TOKEN_EXPIRES) or "").strip() or None,
    }


def load_access_token(conn) -> str | None:
    sealed = get_setting(conn, SETTING_TOKEN)
    return unseal_access_token(sealed)


def ensure_fresh_access_token(conn) -> str:
    token = load_access_token(conn)
    if not token:
        abort(409, description="Instagram is not connected")
    expires_raw = (get_setting(conn, SETTING_TOKEN_EXPIRES) or "").strip()
    refresh_needed = True
    if expires_raw:
        try:
            expires_at = datetime.strptime(expires_raw, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
            refresh_needed = expires_at <= datetime.now(timezone.utc) + timedelta(days=7)
        except ValueError:
            refresh_needed = True
    if not refresh_needed:
        return token
    try:
        new_token, expires_in = refresh_long_lived_token(token)
    except RuntimeError as exc:
        logger.warning("instagram_token_refresh_failed", exc_info=True)
        set_setting(conn, SETTING_LAST_SYNC_ERROR, str(exc)[:500])
        return token
    set_setting(conn, SETTING_TOKEN, seal_access_token(new_token))
    if expires_in > 0:
        set_setting(conn, SETTING_TOKEN_EXPIRES, _token_expires_iso(expires_in))
    return new_token


def persist_connection(
    conn,
    *,
    access_token: str,
    user_id: str,
    username: str,
    expires_in: int,
) -> None:
    now = now_iso()
    set_setting(conn, SETTING_TOKEN, seal_access_token(access_token))
    set_setting(conn, SETTING_USER_ID, user_id)
    set_setting(conn, SETTING_USERNAME, username.lstrip("@"))
    set_setting(conn, SETTING_CONNECTED_AT, now)
    if expires_in > 0:
        set_setting(conn, SETTING_TOKEN_EXPIRES, _token_expires_iso(expires_in))
    set_setting(conn, SETTING_LAST_SYNC_ERROR, None)
    set_setting(conn, SETTING_OAUTH_SCOPES, OAUTH_SCOPES)


def disconnect_instagram(conn) -> None:
    for key in (
        SETTING_TOKEN,
        SETTING_USER_ID,
        SETTING_USERNAME,
        SETTING_TOKEN_EXPIRES,
        SETTING_CONNECTED_AT,
        SETTING_LAST_SYNC,
        SETTING_LAST_SYNC_ERROR,
        SETTING_OAUTH_SCOPES,
    ):
        set_setting(conn, key, None)
    conn.execute("DELETE FROM instagram_media_cache")


def complete_oauth_connection(code: str) -> dict[str, object]:
    short_token, _oauth_user_id = exchange_authorization_code(code)
    long_token, expires_in = exchange_long_lived_token(short_token)
    profile = fetch_instagram_profile(long_token)
    with db() as conn:
        persist_connection(
            conn,
            access_token=long_token,
            user_id=profile["user_id"],
            username=profile["username"],
            expires_in=expires_in,
        )
        sync_instagram_media(conn)
        return read_connection_status(conn)


def _media_thumbnail(item: dict[str, Any]) -> str:
    thumb = str(item.get("thumbnail_url") or "").strip()
    if thumb:
        return thumb
    return str(item.get("media_url") or "").strip()


def sync_instagram_media(conn) -> int:
    user_id = (get_setting(conn, SETTING_USER_ID) or "").strip()
    if not user_id:
        abort(409, description="Instagram is not connected")
    token = ensure_fresh_access_token(conn)
    fields = "id,caption,media_type,media_url,permalink,thumbnail_url,timestamp"
    qs = urllib.parse.urlencode(
        {
            "fields": fields,
            "access_token": token,
            "limit": str(min(MAX_FEED_ITEMS, 25)),
        }
    )
    url = f"https://graph.instagram.com/{META_GRAPH_VERSION}/{urllib.parse.quote(user_id)}/media?{qs}"
    try:
        payload = _http_request("GET", url)
    except RuntimeError as exc:
        set_setting(conn, SETTING_LAST_SYNC_ERROR, str(exc)[:500])
        raise
    data = payload.get("data")
    if not isinstance(data, list):
        data = []
    synced = 0
    now = now_iso()
    for item in data[:MAX_FEED_ITEMS]:
        if not isinstance(item, dict):
            continue
        media_id = str(item.get("id") or "").strip()
        if not media_id:
            continue
        permalink = str(item.get("permalink") or "").strip()
        if permalink and not permalink.startswith("https://"):
            continue
        thumb = _media_thumbnail(item)
        if thumb and not thumb.startswith("https://"):
            thumb = ""
        media_url = str(item.get("media_url") or "").strip()
        if media_url and not media_url.startswith("https://"):
            media_url = ""
        caption = str(item.get("caption") or "")[:2000]
        media_type = str(item.get("media_type") or "").strip()[:32]
        timestamp = str(item.get("timestamp") or "").strip()[:40]
        conn.execute(
            """
            INSERT INTO instagram_media_cache (
              media_id, ig_user_id, caption, media_type, permalink, thumbnail_url, media_url, timestamp, synced_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(media_id) DO UPDATE SET
              caption=excluded.caption,
              media_type=excluded.media_type,
              permalink=excluded.permalink,
              thumbnail_url=excluded.thumbnail_url,
              media_url=excluded.media_url,
              timestamp=excluded.timestamp,
              synced_at=excluded.synced_at
            """,
            (
                media_id,
                user_id,
                caption,
                media_type,
                permalink,
                thumb or None,
                media_url or None,
                timestamp or None,
                now,
            ),
        )
        synced += 1
    set_setting(conn, SETTING_LAST_SYNC, now)
    set_setting(conn, SETTING_LAST_SYNC_ERROR, None)
    return synced


def list_cached_media(conn, limit: int = MAX_FEED_ITEMS) -> list[dict[str, object]]:
    rows = conn.execute(
        """
        SELECT media_id, caption, media_type, permalink, thumbnail_url, media_url, timestamp, synced_at
        FROM instagram_media_cache
        ORDER BY COALESCE(timestamp, synced_at) DESC
        LIMIT ?
        """,
        (max(1, min(limit, MAX_FEED_ITEMS)),),
    ).fetchall()
    items: list[dict[str, object]] = []
    for row in rows:
        items.append(
            {
                "id": row["media_id"],
                "caption": row["caption"] or "",
                "media_type": row["media_type"] or "",
                "permalink": row["permalink"] or "",
                "thumbnail_url": row["thumbnail_url"] or "",
                "media_url": row["media_url"] or "",
                "timestamp": row["timestamp"] or "",
            }
        )
    return items


def cleanup_publish_staging(conn) -> None:
    now = now_iso()
    conn.execute("DELETE FROM instagram_publish_staging WHERE expires_at < ?", (now,))


def stage_publish_asset(conn, payload: bytes, mime: str) -> tuple[str, str]:
    cleanup_publish_staging(conn)
    token = secrets.token_urlsafe(24)
    expires = (
        datetime.now(timezone.utc) + timedelta(seconds=PUBLISH_STAGING_TTL_SECONDS)
    ).strftime("%Y-%m-%dT%H:%M:%SZ")
    conn.execute(
        """
        INSERT INTO instagram_publish_staging (token, mime_type, payload, expires_at, created_at)
        VALUES (?, ?, ?, ?, ?)
        """,
        (token, mime, payload, expires, now_iso()),
    )
    public_url = f"{public_base_url()}/api/integrations/instagram/publish-media/{token}"
    return token, public_url


def load_staged_asset(conn, token: str) -> tuple[bytes, str] | None:
    cleanup_publish_staging(conn)
    row = conn.execute(
        """
        SELECT payload, mime_type, expires_at FROM instagram_publish_staging
        WHERE token = ?
        """,
        (token.strip(),),
    ).fetchone()
    if row is None:
        return None
    expires = str(row["expires_at"] or "")
    if expires and expires < now_iso():
        conn.execute("DELETE FROM instagram_publish_staging WHERE token = ?", (token.strip(),))
        return None
    return bytes(row["payload"]), str(row["mime_type"] or "application/octet-stream")


def delete_staged_asset(conn, token: str) -> None:
    conn.execute("DELETE FROM instagram_publish_staging WHERE token = ?", (token.strip(),))


def _poll_media_container(container_id: str, access_token: str) -> None:
    deadline = time.monotonic() + CONTAINER_POLL_MAX_WAIT_S
    while time.monotonic() < deadline:
        qs = urllib.parse.urlencode(
            {"fields": "status_code", "access_token": access_token}
        )
        payload = _http_request(
            "GET",
            f"https://graph.instagram.com/{META_GRAPH_VERSION}/{urllib.parse.quote(container_id)}?{qs}",
        )
        status = str(payload.get("status_code") or "").upper()
        if status == "FINISHED":
            return
        if status == "ERROR":
            raise RuntimeError("Instagram could not process this media file")
        time.sleep(CONTAINER_POLL_INTERVAL_S)
    raise RuntimeError("Instagram is still processing the media; try again in a minute")


def _create_media_container(
    ig_user_id: str,
    access_token: str,
    *,
    image_url: str | None = None,
    video_url: str | None = None,
    caption: str,
) -> str:
    form: dict[str, str] = {"access_token": access_token}
    cap = (caption or "").strip()
    if cap:
        form["caption"] = cap[:2200]
    if image_url:
        form["image_url"] = image_url
    elif video_url:
        form["video_url"] = video_url
        form["media_type"] = "REELS"
    else:
        raise RuntimeError("image_url or video_url is required")
    payload = _http_request(
        "POST",
        f"https://graph.instagram.com/{META_GRAPH_VERSION}/{urllib.parse.quote(ig_user_id)}/media",
        form=form,
    )
    container_id = str(payload.get("id") or "").strip()
    if not container_id:
        raise RuntimeError("Instagram did not return a media container id")
    return container_id


def _publish_media_container(ig_user_id: str, access_token: str, container_id: str) -> str:
    payload = _http_request(
        "POST",
        f"https://graph.instagram.com/{META_GRAPH_VERSION}/{urllib.parse.quote(ig_user_id)}/media_publish",
        form={"creation_id": container_id, "access_token": access_token},
    )
    media_id = str(payload.get("id") or "").strip()
    if not media_id:
        raise RuntimeError("Instagram publish did not return a media id")
    return media_id


def _fetch_published_permalink(media_id: str, access_token: str) -> str:
    qs = urllib.parse.urlencode(
        {"fields": "permalink", "access_token": access_token}
    )
    try:
        payload = _http_request(
            "GET",
            f"https://graph.instagram.com/{META_GRAPH_VERSION}/{urllib.parse.quote(media_id)}?{qs}",
        )
        return str(payload.get("permalink") or "").strip()
    except RuntimeError:
        return ""


def publish_staged_media_to_instagram(
    conn,
    *,
    staging_token: str,
    public_media_url: str,
    mime: str,
    caption: str,
) -> dict[str, object]:
    if not has_publish_scope(conn):
        abort(
            403,
            description="Instagram publish permission missing; disconnect and connect again",
        )
    ig_user_id = (get_setting(conn, SETTING_USER_ID) or "").strip()
    if not ig_user_id:
        abort(409, description="Instagram is not connected")
    access_token = ensure_fresh_access_token(conn)
    is_video = mime.startswith("video/")
    try:
        container_id = _create_media_container(
            ig_user_id,
            access_token,
            image_url=None if is_video else public_media_url,
            video_url=public_media_url if is_video else None,
            caption=caption,
        )
        _poll_media_container(container_id, access_token)
        published_id = _publish_media_container(ig_user_id, access_token, container_id)
        permalink = _fetch_published_permalink(published_id, access_token)
        sync_instagram_media(conn)
        return {
            "ok": True,
            "media_id": published_id,
            "permalink": permalink,
        }
    finally:
        delete_staged_asset(conn, staging_token)
