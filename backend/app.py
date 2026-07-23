"""Riffbase API — Flask app factory, rate limiting, and route wiring."""
from __future__ import annotations

import logging
import os
import secrets

from flask import Flask, jsonify, request
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from werkzeug.exceptions import HTTPException

from modules.constants import CALENDAR_WEBCAL_URL, RIFFBASE_BAND_NAME, RIFFBASE_CREATOR_ATTRIBUTION
from modules.db import init_db
from modules.hooks import register_hooks
from modules.spa import register_spa_routes
from routes.registry import register_routes

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = int(
    os.environ.get("RIFFBASE_MAX_CONTENT_LENGTH", str(300 * 1024 * 1024))
)
app.config["JSON_SORT_KEYS"] = False
# RIFFBASE_SECRET_KEY should be set in production for consistent session signing.
# If unset, a random key is generated per process (sessions survive restarts only
# with DB-stored tokens, which is fine — cookies still work across restarts).
app.config["SECRET_KEY"] = os.environ.get("RIFFBASE_SECRET_KEY") or secrets.token_hex(32)

logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO").upper())
logger = logging.getLogger("riffbase-api")

limiter = Limiter(
    key_func=get_remote_address,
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
    app.run(host="0.0.0.0", port=8080)
else:
    init_db()
