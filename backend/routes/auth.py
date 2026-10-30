"""Native auth endpoints: login, logout, me, setup."""
from __future__ import annotations

import hmac
import re
import secrets
import sqlite3
from datetime import datetime, timedelta, timezone
from html import escape
from urllib.parse import urlparse

from flask import Flask, abort, jsonify, make_response, request
from flask_limiter import Limiter
from werkzeug.security import check_password_hash, generate_password_hash

from modules.auth import (
    SESSION_COOKIE,
    SESSION_DAYS,
    create_session,
    delete_session,
    get_current_member,
    trusted_auth_email,
)
from modules.constants import (
    INSECURE_COOKIES,
    NATIVE_AUTH_ENABLED,
    RIFFBASE_BAND_NAME,
    RIFFBASE_INTERNAL_TOKEN,
    RIFFBASE_INTERNAL_TOKEN_HEADER,
    RIFFBASE_PUBLIC_URL,
    RIFFBASE_WAITLIST_API_URL,
)
from modules.db import db, now_iso, set_setting
from modules.mailer import branded_email_html, send_email
from modules.sso import request_sso_token, verify_central_password, verify_sso_token
from modules.validation import ensure_size

RESET_TOKEN_TTL_MINUTES = 60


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
        # "cf_authenticated"/"cloudflare" kept as the JSON field/value names for API
        # stability — the frontend contract doesn't change even though the source
        # is now any configured trusted-proxy header, not just Cloudflare's.
        cf_authenticated = bool(trusted_auth_email())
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
                "riffbase_org_url": RIFFBASE_WAITLIST_API_URL or None,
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
            "riffbase_org_url": RIFFBASE_WAITLIST_API_URL or None,
        })

    @app.route("/api/internal/is-member", methods=["POST"])
    @limiter.limit("60 per minute")
    def internal_is_member():
        """Server-to-server: riffbase.org calls this on every one of a
        user's tenants to build their "your bands" dashboard, since a
        member added via a tenant's own invite (admin-by-email or shared
        invite-code — see routes/registry.py) never creates a `bands` row
        at riffbase.org the way "create a band" does. Only riffbase.org may
        ask (RIFFBASE_INTERNAL_TOKEN); otherwise anyone could enumerate
        who plays in which band."""
        if not RIFFBASE_INTERNAL_TOKEN:
            abort(404)
        presented = request.headers.get(RIFFBASE_INTERNAL_TOKEN_HEADER, "")
        if not hmac.compare_digest(presented.encode(), RIFFBASE_INTERNAL_TOKEN.encode()):
            abort(401, description="unauthorized")
        data = request.get_json(silent=True) or {}
        email = (data.get("email") or "").strip().lower()
        if not email:
            return jsonify({"is_member": False})
        with db() as conn:
            row = conn.execute(
                "SELECT active FROM band_members WHERE email = ?", (email,)
            ).fetchone()
        return jsonify({"is_member": bool(row and int(row["active"] or 0) == 1)})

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
        if not row:
            abort(401, description="invalid credentials")
        # riffbase.org is the source of truth for passwords now — check
        # there first. None (unreachable, or this email never migrated)
        # falls back to this tenant's own hash, same as before central
        # identity existed; a clear False from riffbase.org is trusted
        # outright and never falls back to a possibly-stale local hash.
        central = verify_central_password(email, password)
        if central is True:
            password_ok = True
        elif central is False:
            password_ok = False
        else:
            password_ok = bool(row["password_hash"]) and check_password_hash(row["password_hash"], password)
        if not password_ok:
            abort(401, description="invalid credentials")
        if int(row["active"] or 0) != 1:
            abort(403, description="account is inactive")
        token = create_session(int(row["id"]))
        resp = make_response(jsonify({"ok": True, "role": row["role"]}))
        _set_session_cookie(resp, token)
        return resp

    @app.route("/api/auth/sso-link", methods=["POST"])
    @limiter.limit("30 per minute")
    def auth_sso_link():
        """Called by the topbar band switcher right before navigating to
        another of the current member's tenants — mints a fresh, one-time
        riffbase.org SSO token and returns the destination URL with it
        attached, so the target tenant can log them in without a password."""
        member = get_current_member()
        if not member or int(member["active"] or 0) != 1:
            abort(401, description="authentication required")
        data = request.get_json(silent=True) or {}
        target = str(data.get("url") or "").strip()
        parsed = urlparse(target)
        host = (parsed.hostname or "").lower()
        # Must be a real riffbase.org host, not just any URL containing the
        # string "riffbase.org" (e.g. https://evil.tld/?riffbase.org) — that
        # would hand the one-time SSO token to an attacker's origin.
        if parsed.scheme != "https" or not (host == "riffbase.org" or host.endswith(".riffbase.org")):
            abort(400, description="invalid target url")
        sso_token = request_sso_token(str(member["email"]))
        if not sso_token:
            # Feature disabled or riffbase.org unreachable — fall back to a
            # plain link, same destination, just without the handoff.
            return jsonify({"url": target})
        sep = "&" if "?" in target else "?"
        return jsonify({"url": f"{target}{sep}sso={sso_token}"})

    @app.route("/api/auth/sso", methods=["POST"])
    @limiter.limit("10 per minute")
    def auth_sso():
        """Redeems a token minted by another tenant's /api/auth/sso-link.
        Logs the member in here if — and only if — this instance already
        has an active member with that exact email; a token proves "this
        person authenticated somewhere", not "they belong on this tenant"."""
        data = request.get_json(silent=True) or {}
        sso_token = str(data.get("token") or "").strip()
        if not sso_token:
            abort(400, description="token is required")
        email = verify_sso_token(sso_token)
        if not email:
            abort(401, description="invalid or expired handoff")
        with db() as conn:
            row = conn.execute(
                "SELECT id, role, active FROM band_members WHERE email = ?",
                (email,),
            ).fetchone()
        if not row or int(row["active"] or 0) != 1:
            abort(403, description="no account for this email on this instance")
        token = create_session(int(row["id"]))
        resp = make_response(jsonify({"ok": True, "role": row["role"]}))
        _set_session_cookie(resp, token)
        return resp

    @app.route("/api/auth/forgot-password", methods=["POST"])
    @limiter.limit("5 per hour")
    def auth_forgot_password():
        data = request.get_json(silent=True) or {}
        email = (data.get("email") or "").strip().lower()
        # Always the same response whether or not the email exists — a different
        # response would let anyone probe which emails have accounts here.
        generic = jsonify({"ok": True})
        if not email:
            return generic
        with db() as conn:
            row = conn.execute(
                "SELECT id, active FROM band_members WHERE email = ?", (email,)
            ).fetchone()
            if not row or int(row["active"] or 0) != 1:
                return generic
            token = secrets.token_urlsafe(32)
            now = now_iso()
            expires = (
                datetime.now(timezone.utc) + timedelta(minutes=RESET_TOKEN_TTL_MINUTES)
            ).strftime("%Y-%m-%dT%H:%M:%SZ")
            conn.execute(
                "INSERT INTO password_reset_tokens (token, member_id, created_at, expires_at)"
                " VALUES (?, ?, ?, ?)",
                (token, int(row["id"]), now, expires),
            )
        base_url = RIFFBASE_PUBLIC_URL or f"{request.scheme}://{request.host}"
        reset_url = f"{base_url}/?view=reset-password&token={token}"
        band_name = RIFFBASE_BAND_NAME or "Riffbase"
        send_email(
            to=email,
            subject=f"Restablecer tu contraseña de {band_name}",
            html=branded_email_html(
                eyebrow="Seguridad de la cuenta",
                title="Restablece tu contraseña",
                body=(
                    f"Alguien (probablemente tú) ha pedido restablecer la contraseña de tu cuenta en "
                    f"{escape(band_name)}. Este enlace caduca en {RESET_TOKEN_TTL_MINUTES} minutos. "
                    f"Si no has sido tú, ignora este correo — tu contraseña actual sigue funcionando."
                ),
                cta_label="Elegir contraseña nueva",
                cta_url=reset_url,
                tagline="Tus reglas, tu rock.",
            ),
            text=(
                f"Alguien (probablemente tú) ha pedido restablecer la contraseña de tu cuenta en {band_name}.\n\n"
                f"Elige una contraseña nueva: {reset_url}\n\n"
                f"Este enlace caduca en {RESET_TOKEN_TTL_MINUTES} minutos. Si no has sido tú, ignora este correo."
            ),
        )
        return generic

    @app.route("/api/auth/reset-password", methods=["POST"])
    @limiter.limit("10 per hour")
    def auth_reset_password():
        data = request.get_json(silent=True) or {}
        token = (data.get("token") or "").strip()
        password = str(data.get("password") or "")
        if not token or not password:
            abort(400, description="token and password are required")
        if len(password) < 8:
            abort(400, description="password must be at least 8 characters")
        now = now_iso()
        with db() as conn:
            row = conn.execute(
                "SELECT id, member_id FROM password_reset_tokens"
                " WHERE token = ? AND used_at IS NULL AND expires_at > ?",
                (token, now),
            ).fetchone()
            if not row:
                abort(400, description="invalid or expired reset link")
            member_id = int(row["member_id"])
            password_hash = generate_password_hash(password)
            conn.execute(
                "UPDATE band_members SET password_hash = ?, updated_at = ? WHERE id = ?",
                (password_hash, now, member_id),
            )
            conn.execute(
                "UPDATE password_reset_tokens SET used_at = ? WHERE id = ?", (now, int(row["id"]))
            )
            # Force re-login everywhere — a leaked-then-reset password shouldn't
            # leave old sessions (e.g. on someone else's device) still valid.
            conn.execute("DELETE FROM auth_sessions WHERE member_id = ?", (member_id,))
        return jsonify({"ok": True})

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
        act_type = (data.get("act_type") or "").strip().lower() or "band"
        org_name = (data.get("org_name") or "").strip() or None
        if not email or not password:
            abort(400, description="email and password are required")
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
            abort(400, description="invalid email address")
        if len(password) < 8:
            abort(400, description="password must be at least 8 characters")
        if act_type not in ("band", "solo"):
            abort(400, description="'act_type' must be 'band' or 'solo'")
        ensure_size(email, 220, "email")
        if name:
            ensure_size(name, 180, "name")
        if org_name:
            ensure_size(org_name, 120, "org_name")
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
            set_setting(conn, "branding.act_type", act_type)
            if org_name:
                set_setting(conn, "branding.band_name", org_name)
        token = create_session(member_id)
        resp = make_response(jsonify({"ok": True}), 201)
        _set_session_cookie(resp, token)
        return resp

    @app.route("/api/auth/change-password", methods=["POST"])
    @limiter.limit("10 per hour")
    def auth_change_password():
        """Change your OWN password while logged in — distinct from the
        forgot-password email flow, which is for when you can't log in at all."""
        member = get_current_member()
        if not member or int(member["active"] or 0) != 1:
            abort(401, description="authentication required")
        data = request.get_json(silent=True) or {}
        current_password = str(data.get("current_password") or "")
        new_password = str(data.get("new_password") or "")
        if not current_password or not new_password:
            abort(400, description="current_password and new_password are required")
        if len(new_password) < 8:
            abort(400, description="password must be at least 8 characters")
        member_id = int(member["id"])
        with db() as conn:
            row = conn.execute(
                "SELECT password_hash FROM band_members WHERE id = ?", (member_id,)
            ).fetchone()
            if not row or not row["password_hash"] or not check_password_hash(
                row["password_hash"], current_password
            ):
                abort(401, description="current password is incorrect")
            conn.execute(
                "UPDATE band_members SET password_hash = ?, updated_at = ? WHERE id = ?",
                (generate_password_hash(new_password), now_iso(), member_id),
            )
            # Sign out every OTHER session (e.g. someone else's device that had the
            # old password) but keep this one — the user just proved they know the
            # current password, no reason to force a re-login on the device they're
            # using right now. Unlike email-based reset, which signs out everywhere
            # because the person resetting may not be at a device they trust.
            current_token = (request.cookies.get(SESSION_COOKIE) or "").strip()
            if current_token:
                conn.execute(
                    "DELETE FROM auth_sessions WHERE member_id = ? AND token != ?",
                    (member_id, current_token),
                )
            else:
                conn.execute("DELETE FROM auth_sessions WHERE member_id = ?", (member_id,))
        return jsonify({"ok": True})

    @app.route("/api/auth/change-email", methods=["POST"])
    @limiter.limit("10 per hour")
    def auth_change_email():
        member = get_current_member()
        if not member or int(member["active"] or 0) != 1:
            abort(401, description="authentication required")
        # On central-identity instances (riffbase.org tenants) the email IS the
        # cross-instance identity used for SSO handoffs, so it must not be
        # self-service reassignable to an arbitrary, unverified address — that
        # let a member repoint their email to a victim's and mint an SSO token
        # for them. Email changes there happen centrally at riffbase.org.
        if RIFFBASE_WAITLIST_API_URL:
            abort(403, description="email is managed at riffbase.org")
        data = request.get_json(silent=True) or {}
        current_password = str(data.get("current_password") or "")
        new_email = (data.get("new_email") or "").strip().lower()
        if not current_password or not new_email:
            abort(400, description="current_password and new_email are required")
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", new_email):
            abort(400, description="invalid email address")
        ensure_size(new_email, 220, "new_email")
        member_id = int(member["id"])
        with db() as conn:
            row = conn.execute(
                "SELECT password_hash FROM band_members WHERE id = ?", (member_id,)
            ).fetchone()
            if not row or not row["password_hash"] or not check_password_hash(
                row["password_hash"], current_password
            ):
                abort(401, description="current password is incorrect")
            try:
                conn.execute(
                    "UPDATE band_members SET email = ?, updated_at = ? WHERE id = ?",
                    (new_email, now_iso(), member_id),
                )
            except sqlite3.IntegrityError:
                abort(409, description="email already in use")
        return jsonify({"ok": True, "email": new_email})
