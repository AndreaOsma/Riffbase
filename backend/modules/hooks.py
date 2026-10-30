"""Flask before/after request hooks (request id, CF member upsert, RBAC, security headers)."""
from __future__ import annotations

import json
import logging
import time
import uuid

from flask import Flask, Response, abort, g, request

from modules.extensions import extension_public_paths
from modules.auth import get_current_member, role_permission_flag, trusted_auth_email, trusted_auth_id, trusted_auth_name, upsert_member
from modules.constants import APP_RUNTIME, NATIVE_AUTH_ENABLED, SAAS_API_REQUIRE_AUTH
from modules.db import db, now_iso


# Endpoints reachable without a session: the pre-login SPA bootstrap, the auth
# flows themselves, and endpoints that carry their own token/signed credential.
# Everything else under /api requires an authenticated, active member.
_PUBLIC_API_EXACT = frozenset({
    "/api/health",
    "/api/runtime/features",
    "/api/saas/runtime",
    "/api/auth/me",
    "/api/auth/login",
    "/api/auth/setup",
    "/api/auth/logout",
    "/api/auth/forgot-password",
    "/api/auth/reset-password",
    "/api/auth/sso",
    "/api/internal/is-member",  # protected by the internal HMAC token
    "/api/integrations/instagram/callback",  # OAuth callback (signed state)
    "/api/integrations/google-drive/callback",  # OAuth callback (signed state)
})


def _is_public_api(path: str) -> bool:
    if path in _PUBLIC_API_EXACT:
        return True
    # Join-by-code (GET shows the band, POST requests to join) — but NOT
    # /api/join-requests/* which are admin actions.
    if path.startswith("/api/join/"):
        return True
    # Instagram publish-media link carries a 192-bit token in the path.
    if path.startswith("/api/integrations/instagram/publish-media/"):
        return True
    return False


def register_hooks(app: Flask, logger: logging.Logger) -> None:
    @app.before_request
    def bind_request_context() -> None:
        g.request_started_at = time.perf_counter()
        incoming = request.headers.get("X-Request-Id", "").strip()
        g.request_id = incoming[:64] if incoming else uuid.uuid4().hex[:16]

    @app.before_request
    def auto_register_trusted_proxy_member() -> None:
        email = trusted_auth_email().lower()
        if not email:
            return
        name = trusted_auth_name()
        proxy_user_id = trusted_auth_id()
        try:
            # Check if the trusted-proxy email matches an existing member's
            # alt_email. If so, bump last_seen without creating a duplicate account.
            with db() as conn:
                alt_row = conn.execute(
                    "SELECT id FROM band_members WHERE alt_email = ?", (email,)
                ).fetchone()
                if alt_row is not None:
                    conn.execute(
                        "UPDATE band_members SET last_seen_at = ?, updated_at = ? WHERE id = ?",
                        (now_iso(), now_iso(), int(alt_row["id"])),
                    )
                    return
                # Mirror the native setup wizard: the very first person to ever show
                # up (native or SSO) becomes admin, not a "member" who can't manage
                # their own instance. upsert_member() itself defaults new members to
                # "member" — only override that for this specific first-ever case.
                is_first_ever = int(conn.execute("SELECT COUNT(*) FROM band_members").fetchone()[0] or 0) == 0
            upsert_member(
                email=email,
                name=name,
                role="admin" if is_first_ever else None,
                cf_user_id=proxy_user_id,
                source="trusted_proxy_header",
                active=1,
            )
        except Exception:
            logger.warning("could_not_upsert_trusted_proxy_member", exc_info=True)

    @app.before_request
    def enforce_saas_api_authentication() -> None:
        if not (APP_RUNTIME == "saas" and SAAS_API_REQUIRE_AUTH):
            return
        if request.method == "OPTIONS":
            return
        if not request.path.startswith("/api/"):
            return
        public_paths = {
            "/api/health",
            "/api/runtime/features",
            "/api/saas/runtime",
            "/api/auth/login",
            "/api/auth/setup",
            "/api/auth/me",
        } | extension_public_paths()
        if request.path in public_paths:
            return
        if request.path.startswith("/api/fleet/"):
            return
        member = get_current_member()
        if member is None or int(member["active"] or 0) != 1:
            abort(401, description="authentication required")

    @app.before_request
    def enforce_native_authentication() -> None:
        # With native auth on (the default, and the only auth on the public
        # multi-tenant instances now that the trusted header is disabled there),
        # /api requires a logged-in active member except for the public
        # allowlist. Instances behind a trusted proxy (Cloudflare Access on
        # studio/music) still authenticate via the header → get_current_member()
        # returns their member here, so they are unaffected.
        if not NATIVE_AUTH_ENABLED:
            return
        if request.method == "OPTIONS":
            return
        if not request.path.startswith("/api/"):
            return
        if APP_RUNTIME == "saas" and SAAS_API_REQUIRE_AUTH:
            return  # the saas hook above already enforced this
        if _is_public_api(request.path):
            return
        member = get_current_member()
        if member is None or int(member["active"] or 0) != 1:
            abort(401, description="authentication required")

    @app.before_request
    def enforce_readonly_member_permissions() -> None:
        if request.method in {"GET", "HEAD", "OPTIONS"}:
            return
        if not request.path.startswith("/api/"):
            return
        if request.path in {"/api/health", "/api/telemetry"}:
            return
        member = get_current_member()
        if member is None:
            return
        if int(member["active"] or 0) != 1:
            abort(403, description="inactive member cannot modify data")
        if member["role"] == "viewer":
            abort(403, description="read-only member cannot modify data")
        if member["role"] == "member":
            with db() as conn:
                if request.path.startswith("/api/events") and not role_permission_flag(
                    conn, "advanced.role_permissions.member_can_create_events", True
                ):
                    abort(403, description="member role cannot modify events")
                if request.path.startswith("/api/setlists") and not role_permission_flag(
                    conn, "advanced.role_permissions.member_can_edit_setlists", True
                ):
                    abort(403, description="member role cannot modify setlists")

    @app.after_request
    def add_security_headers(resp: Response) -> Response:
        elapsed_ms = int((time.perf_counter() - getattr(g, "request_started_at", time.perf_counter())) * 1000)
        payload = {
            "ts": now_iso(),
            "request_id": getattr(g, "request_id", ""),
            "method": request.method,
            "path": request.path,
            "status": resp.status_code,
            "duration_ms": elapsed_ms,
            "remote_addr": request.headers.get("CF-Connecting-IP") or request.remote_addr,
        }
        logger.info(json.dumps(payload, ensure_ascii=True))
        resp.headers["X-Request-Id"] = getattr(g, "request_id", "")
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["X-Frame-Options"] = "DENY"
        resp.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        # Micrófono para la propia web (grabar tomas, afinador): «microphone=()» lo bloqueaba en la imagen todo-en-uno.
        resp.headers["Permissions-Policy"] = "geolocation=(), camera=(), microphone=(self)"
        # La misma CSP que deploy/security-headers.conf (la SPA la sirve Flask en la imagen todo-en-uno).
        if resp.mimetype == "text/html":
            resp.headers["Content-Security-Policy"] = (
                "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' blob: data:; worker-src 'self' blob:; frame-src https://www.youtube.com https://www.youtube-nocookie.com; frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'; manifest-src 'self'"
            )
        return resp
