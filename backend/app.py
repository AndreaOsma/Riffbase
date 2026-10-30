"""Riffbase API — Flask app factory, rate limiting, and route wiring."""
from __future__ import annotations

import logging
import os
import secrets
from pathlib import Path

from flask import Flask, jsonify, request
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from werkzeug.exceptions import HTTPException

from modules.auth import seed_initial_admin_if_needed
from modules.cli import register_cli
from modules.constants import CALENDAR_WEBCAL_URL, DB_PATH, RIFFBASE_BAND_NAME, RIFFBASE_CREATOR_ATTRIBUTION
from modules.db import init_db
from modules.hooks import register_hooks
from modules.spa import register_spa_routes
from routes.registry import register_routes


def _resolve_secret_key() -> str:
    """RIFFBASE_SECRET_KEY, or a key generated once and persisted next to the
    database — NOT a fresh one per process. A self-hosted docker-compose
    stack typically never sets RIFFBASE_SECRET_KEY at all (it's optional),
    and a new key every container restart/upgrade would silently log every
    user out each time — surprising for something advertised as "just
    works". The DB's own volume is already the durable-storage contract
    this app relies on, so a file next to it inherits the same guarantee.
    """
    env_key = os.environ.get("RIFFBASE_SECRET_KEY", "").strip()
    if env_key:
        return env_key
    key_path = Path(DB_PATH).with_name(".secret_key")
    try:
        if key_path.is_file():
            existing = key_path.read_text(encoding="utf-8").strip()
            if existing:
                return existing
        key_path.parent.mkdir(parents=True, exist_ok=True)
        value = secrets.token_hex(32)
        key_path.write_text(value, encoding="utf-8")
        try:
            key_path.chmod(0o600)
        except OSError:
            pass
        return value
    except OSError:
        # Read-only /data or similar — fall back to the old per-process
        # behavior rather than crash the app over session-persistence.
        return secrets.token_hex(32)


app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = int(
    os.environ.get("RIFFBASE_MAX_CONTENT_LENGTH", str(300 * 1024 * 1024))
)
app.config["JSON_SORT_KEYS"] = False
app.config["SECRET_KEY"] = _resolve_secret_key()

# Embedded iOS/Android builds only (set by ios_launcher.py/mobile_launcher.py) — the
# WKWebView's origin (capacitor://localhost) differs from this backend's
# (http://127.0.0.1:<port>), unlike Docker/desktop where the frontend and API share an
# origin and no CORS is needed at all. SameSite=None+Secure is required for a
# cross-origin cookie to be sent back at all; Capacitor's custom schemes count as a
# secure context for this purpose even without real TLS.
if os.environ.get("RIFFBASE_NATIVE_MODE", "").strip() in ("1", "true", "yes"):
    from flask_cors import CORS

    CORS(
        app,
        supports_credentials=True,
        origins=["capacitor://localhost", "http://localhost", "https://localhost"],
    )
    app.config["SESSION_COOKIE_SAMESITE"] = "None"
    app.config["SESSION_COOKIE_SECURE"] = True

logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO").upper())
logger = logging.getLogger("riffbase-api")

def _rate_limit_key() -> str:
    # Behind Cloudflare Tunnel -> Traefik, get_remote_address() is the proxy's
    # IP (one bucket for everyone). CF-Connecting-IP is set by Cloudflare and
    # cannot be spoofed by the client (Cloudflare overwrites any inbound value),
    # so it's the real per-client key. Falls back to remote_address off-CF.
    from flask import request
    return (request.headers.get("CF-Connecting-IP") or "").strip() or get_remote_address()


limiter = Limiter(
    key_func=_rate_limit_key,
    app=app,
    storage_uri="memory://",
    default_limits=["240 per minute"],
)


@app.context_processor
def inject_riffbase_template_vars():
    return {
        "riffbase_band_name": RIFFBASE_BAND_NAME,
        "riffbase_creator_name": RIFFBASE_CREATOR_ATTRIBUTION,
        "riffbase_brand_title": RIFFBASE_BAND_NAME,
        "calendar_webcal_url": CALENDAR_WEBCAL_URL,
    }


register_hooks(app, logger)
register_routes(app, limiter, logger)
register_cli(app)
# After API routes so /api/* and /health win; enabled when RIFFBASE_STATIC_DIR is set.
register_spa_routes(app)


@app.errorhandler(HTTPException)
def api_json_http_error(e: HTTPException):
    if e.code == 429:
        if request.path.startswith("/api/"):
            return jsonify({"error": "too_many_requests", "message": "too_many_requests"}), 429
        return e.get_response()
    if not request.path.startswith("/api/"):
        return e.get_response()
    msg = e.description
    if not isinstance(msg, str):
        msg = str(msg) if msg is not None else ""
    return jsonify(
        {
            "error": (e.name or "http_error").replace(" ", "_").lower(),
            "message": msg,
        }
    ), e.code


if __name__ == "__main__":
    init_db()
    seed_initial_admin_if_needed()
    app.run(host="0.0.0.0", port=8080)
else:
    init_db()
    seed_initial_admin_if_needed()
