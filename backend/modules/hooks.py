"""Flask before/after request hooks (request id, CF member upsert, RBAC, security headers)."""
from __future__ import annotations

import json
import logging
import time
import uuid

from flask import Flask, Response, abort, g, request

from modules.auth import get_current_member, role_permission_flag, upsert_member
from modules.constants import APP_RUNTIME, SAAS_API_REQUIRE_AUTH
from modules.db import db, now_iso


def register_hooks(app: Flask, logger: logging.Logger) -> None:
    @app.before_request
    def bind_request_context() -> None:
        g.request_started_at = time.perf_counter()
        incoming = request.headers.get("X-Request-Id", "").strip()
        g.request_id = incoming[:64] if incoming else uuid.uuid4().hex[:16]

    @app.before_request
    def auto_register_cloudflare_member() -> None:
        email = (request.headers.get("Cf-Access-Authenticated-User-Email") or "").strip().lower()
        if not email:
            return
        name = (request.headers.get("Cf-Access-Authenticated-User-Name") or "").strip() or None
        cf_user_id = (request.headers.get("Cf-Access-Authenticated-User-Id") or "").strip() or None
        try:
            # Check if the CF email matches an existing member's alt_email.
            # If so, bump last_seen without creating a duplicate account.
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
            upsert_member(email=email, name=name, role=None, cf_user_id=cf_user_id, source="cloudflare_header", active=1)
        except Exception:
            logger.warning("could_not_upsert_cloudflare_member", exc_info=True)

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
            "/api/billing/webhook",
        }
        if request.path in public_paths:
            return
        if request.path.startswith("/api/fleet/"):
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
        resp.headers["Permissions-Policy"] = "geolocation=(), microphone=(), camera=()"
        return resp
