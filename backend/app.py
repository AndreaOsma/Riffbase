"""Studio API — Flask app factory, rate limiting, and route wiring."""
from __future__ import annotations

import logging
import os

from flask import Flask, jsonify, request
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from werkzeug.exceptions import HTTPException

from modules.constants import CALENDAR_WEBCAL_URL, STUDIO_BAND_NAME, STUDIO_CREATOR_ATTRIBUTION
from modules.db import init_db
from modules.hooks import register_hooks
from routes.registry import register_routes

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = int(
    os.environ.get("STUDIO_MAX_CONTENT_LENGTH", str(300 * 1024 * 1024))
)
app.config["JSON_SORT_KEYS"] = False

logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO").upper())
logger = logging.getLogger("studio-api")

limiter = Limiter(
    key_func=get_remote_address,
    app=app,
    storage_uri="memory://",
    default_limits=["240 per minute"],
)


@app.context_processor
def inject_studio_template_vars():
    return {
        "studio_band_name": STUDIO_BAND_NAME,
        "studio_creator_name": STUDIO_CREATOR_ATTRIBUTION,
        "studio_brand_title": f"{STUDIO_BAND_NAME} Studio",
        "calendar_webcal_url": CALENDAR_WEBCAL_URL,
    }


register_hooks(app, logger)
register_routes(app, limiter, logger)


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
