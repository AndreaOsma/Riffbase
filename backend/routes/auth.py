"""Native auth endpoints: login, logout, me, setup."""
from __future__ import annotations

import re

from flask import Flask, abort, jsonify, make_response, request
from flask_limiter import Limiter
from werkzeug.security import check_password_hash, generate_password_hash

from modules.auth import (
    SESSION_COOKIE,
    SESSION_DAYS,
    create_session,
    delete_session,
    get_current_member,
)
from modules.constants import INSECURE_COOKIES, NATIVE_AUTH_ENABLED
from modules.db import db, now_iso
from modules.validation import ensure_size


def _session_cookie_secure() -> bool:
    """Use Secure cookies on HTTPS; allow plain HTTP (Compose / local) without env.

    RIFFBASE_INSECURE_COOKIES=1 forces Secure=False (explicit local override).
    """
    if INSECURE_COOKIES:
        return False
    proto = (request.headers.get("X-Forwarded-Proto") or request.scheme or "").split(",")[0].strip().lower()
    return proto == "https"


def _set_session_cookie(resp, token: str) -> None:
    resp.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=SESSION_DAYS * 86400,
        httponly=True,
        secure=_session_cookie_secure(),
        samesite="Lax",
        path="/",
    )


def _clear_session_cookie(resp) -> None:
    resp.delete_cookie(
        SESSION_COOKIE,
        path="/",
        secure=_session_cookie_secure(),
        samesite="Lax",
    )


def register_auth_routes(app: Flask, limiter: Limiter) -> None:

    @app.route("/api/auth/me", methods=["GET"])
    def auth_me():
        cf_email = (request.headers.get("Cf-Access-Authenticated-User-Email") or "").strip()
        cf_authenticated = bool(cf_email)
        member = get_current_member()
        if not member or int(member["active"] or 0) != 1:
            with db() as conn:
                setup_needed = (
                    int(conn.execute("SELECT COUNT(*) FROM band_members").fetchone()[0] or 0) == 0
                )
            return jsonify({
                "error": "unauthenticated",
                "setup_needed": setup_needed,
                "native_auth_enabled": NATIVE_AUTH_ENABLED,
                "cf_authenticated": cf_authenticated,
            }), 401
        token = (request.cookies.get(SESSION_COOKIE) or "").strip()
        auth_method = "native" if token else "cloudflare"
        return jsonify({
            "id": member["id"],
            "email": member["email"],
            "name": member["name"],
            "role": member["role"],
            "auth_method": auth_method,
            "native_auth_enabled": NATIVE_AUTH_ENABLED,
            "cf_authenticated": cf_authenticated,
        })

    @app.route("/api/auth/login", methods=["POST"])
    @limiter.limit("10 per minute")
    def auth_login():
        data = request.get_json(silent=True) or {}
        email = (data.get("email") or "").strip().lower()
        password = str(data.get("password") or "")
        if not email or not password:
            abort(400, description="email and password are required")
        with db() as conn:
            row = conn.execute(
                "SELECT id, email, role, active, password_hash FROM band_members WHERE email = ?",
                (email,),
            ).fetchone()
        if not row or not row["password_hash"]:
            abort(401, description="invalid credentials")
        if not check_password_hash(row["password_hash"], password):
            abort(401, description="invalid credentials")
        if int(row["active"] or 0) != 1:
            abort(403, description="account is inactive")
        token = create_session(int(row["id"]))
        resp = make_response(jsonify({"ok": True, "role": row["role"]}))
        _set_session_cookie(resp, token)
        return resp

    @app.route("/api/auth/logout", methods=["POST"])
    def auth_logout():
        token = (request.cookies.get(SESSION_COOKIE) or "").strip()
        if token:
            delete_session(token)
        resp = make_response(jsonify({"ok": True}))
        _clear_session_cookie(resp)
        return resp

    @app.route("/api/auth/setup", methods=["POST"])
    @limiter.limit("5 per hour")
    def auth_setup():
        with db() as conn:
            count = int(conn.execute("SELECT COUNT(*) FROM band_members").fetchone()[0] or 0)
        if count > 0:
            abort(409, description="setup already completed — use login instead")
        data = request.get_json(silent=True) or {}
        email = (data.get("email") or "").strip().lower()
        password = str(data.get("password") or "")
        name = (data.get("name") or "").strip() or None
        if not email or not password:
            abort(400, description="email and password are required")
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
            abort(400, description="invalid email address")
        if len(password) < 8:
            abort(400, description="password must be at least 8 characters")
        ensure_size(email, 220, "email")
        if name:
            ensure_size(name, 180, "name")
        password_hash = generate_password_hash(password)
        now = now_iso()
        with db() as conn:
            conn.execute(
                "INSERT INTO band_members"
                " (email, name, role, active, password_hash, source, last_seen_at, created_at, updated_at)"
                " VALUES (?, ?, 'admin', 1, ?, 'native', ?, ?, ?)",
                (email, name, password_hash, now, now, now),
            )
            member_id = int(
                conn.execute("SELECT id FROM band_members WHERE email = ?", (email,)).fetchone()["id"]
            )
        token = create_session(member_id)
        resp = make_response(jsonify({"ok": True}), 201)
        _set_session_cookie(resp, token)
        return resp
