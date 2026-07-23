"""Instagram OAuth and social feed API routes."""
from __future__ import annotations

import logging
import urllib.parse

from flask import Flask, Response, abort, jsonify, redirect, request
from flask_limiter import Limiter

from modules.auth import (
    get_current_member,
    require_social_manage,
    require_social_publish,
    social_acl_for_request,
)
from modules.db import db
from modules.instagram_integration import (
    MAX_PUBLISH_IMAGE_BYTES,
    MAX_PUBLISH_VIDEO_BYTES,
    build_authorize_url,
    complete_oauth_connection,
    disconnect_instagram,
    has_publish_scope,
    instagram_oauth_configured,
    list_cached_media,
    load_staged_asset,
    parse_oauth_state,
    publish_staged_media_to_instagram,
    read_connection_status,
    stage_publish_asset,
    sync_instagram_media,
)
from modules.validation import optional_text_guarded


def _require_active_member():
    member = get_current_member()
    if not member or int(member["active"] or 0) != 1:
        abort(403, description="active member required")
    return member


def _socials_return_url(*, outcome: str, error: str | None = None) -> str:
    params: dict[str, str] = {"view": "socials", "instagram": outcome}
    if error:
        params["instagram_error"] = error[:180]
    return "/?" + urllib.parse.urlencode(params)


def register_instagram_routes(app: Flask, limiter: Limiter, logger: logging.Logger) -> None:

    @app.route("/api/integrations/instagram/status", methods=["GET"])
    @limiter.limit("120 per minute")
    def api_instagram_status():
        _require_active_member()
        with db() as conn:
            status = read_connection_status(conn)
            social_acl = social_acl_for_request(conn)
        status["social_acl"] = social_acl
        status["can_manage"] = bool(social_acl.get("manage"))
        status["can_publish"] = bool(social_acl.get("publish")) and bool(
            status.get("can_publish")
        )
        return jsonify(status)

    @app.route("/api/integrations/instagram/connect", methods=["GET"])
    @limiter.limit("30 per minute")
    def api_instagram_connect():
        with db() as conn:
            require_social_manage(conn)
        member = get_current_member()
        if not member:
            abort(403)
        if not instagram_oauth_configured():
            abort(503, description="Instagram integration is not configured on the server")
        return redirect(build_authorize_url(int(member["id"])))

    @app.route("/api/integrations/instagram/callback", methods=["GET"])
    @limiter.limit("30 per minute")
    def api_instagram_callback():
        member = get_current_member()
        if not member or int(member["active"] or 0) != 1:
            return redirect(_socials_return_url(outcome="error", error="login_required"))
        with db() as conn:
            social_acl = social_acl_for_request(conn)
        if not social_acl.get("manage"):
            return redirect(_socials_return_url(outcome="error", error="admin_required"))
        error_param = (request.args.get("error") or "").strip()
        if error_param:
            desc = (request.args.get("error_description") or error_param).strip()
            return redirect(_socials_return_url(outcome="error", error=desc or "oauth_denied"))
        code = (request.args.get("code") or "").strip()
        state = (request.args.get("state") or "").strip()
        if not code or not state:
            return redirect(_socials_return_url(outcome="error", error="missing_code"))
        member_id = parse_oauth_state(state)
        if member_id != int(member["id"]):
            return redirect(_socials_return_url(outcome="error", error="state_mismatch"))
        try:
            complete_oauth_connection(code)
        except Exception as exc:
            logger.warning("instagram_oauth_callback_failed", exc_info=True)
            return redirect(_socials_return_url(outcome="error", error=str(exc)[:180]))
        return redirect(_socials_return_url(outcome="connected"))

    @app.route("/api/integrations/instagram/disconnect", methods=["POST"])
    @limiter.limit("20 per minute")
    def api_instagram_disconnect():
        with db() as conn:
            require_social_manage(conn)
            disconnect_instagram(conn)
            status = read_connection_status(conn)
            status["social_acl"] = social_acl_for_request(conn)
            status["can_manage"] = bool(status["social_acl"].get("manage"))
            status["can_publish"] = bool(status["social_acl"].get("publish")) and bool(
                status.get("can_publish")
            )
        return jsonify(status)

    @app.route("/api/integrations/instagram/sync", methods=["POST"])
    @limiter.limit("12 per minute")
    def api_instagram_sync():
        with db() as conn:
            require_social_manage(conn)
            try:
                count = sync_instagram_media(conn)
                status = read_connection_status(conn)
            except Exception as exc:
                logger.warning("instagram_sync_failed", exc_info=True)
                status = read_connection_status(conn)
                status["social_acl"] = social_acl_for_request(conn)
                status["can_manage"] = bool(status["social_acl"].get("manage"))
                status["can_publish"] = bool(status["social_acl"].get("publish")) and bool(
                    status.get("can_publish")
                )
                return jsonify({**status, "synced": 0, "error": str(exc)[:500]}), 502
            status["social_acl"] = social_acl_for_request(conn)
            status["can_manage"] = bool(status["social_acl"].get("manage"))
            status["can_publish"] = bool(status["social_acl"].get("publish")) and bool(
                status.get("can_publish")
            )
        return jsonify({**status, "synced": count})

    @app.route("/api/socials/feed", methods=["GET"])
    @limiter.limit("120 per minute")
    def api_socials_feed():
        with db() as conn:
            acl = social_acl_for_request(conn)
            if not acl.get("read"):
                abort(403, description="active member required")
            status = read_connection_status(conn)
            items = list_cached_media(conn) if status.get("connected") else []
        return jsonify({"items": items, "connected": bool(status.get("connected"))})

    @app.route("/api/integrations/instagram/publish-media/<token>", methods=["GET"])
    @limiter.limit("120 per minute")
    def api_instagram_publish_media(token: str):
        safe = (token or "").strip()
        if not safe or len(safe) > 64:
            abort(404)
        with db() as conn:
            loaded = load_staged_asset(conn, safe)
        if loaded is None:
            abort(404)
        payload, mime = loaded
        return Response(payload, mimetype=mime)

    @app.route("/api/integrations/instagram/publish", methods=["POST"])
    @limiter.limit("8 per hour")
    def api_instagram_publish():
        with db() as conn:
            require_social_publish(conn)
            if not has_publish_scope(conn):
                abort(
                    403,
                    description="Instagram publish permission missing; disconnect and connect again",
                )
        uploaded = request.files.get("file")
        if uploaded is None:
            abort(400, description="'file' is required")
        payload = uploaded.read() or b""
        if not payload:
            abort(400, description="empty upload")
        mime = (uploaded.mimetype or "").strip().lower()
        if mime in {"image/jpg", "image/pjpeg"}:
            mime = "image/jpeg"
        if mime.startswith("image/"):
            if mime not in {"image/jpeg", "image/png"}:
                abort(400, description="image must be JPEG or PNG")
            if len(payload) > MAX_PUBLISH_IMAGE_BYTES:
                abort(413, description="image exceeds allowed size (8 MB)")
        elif mime.startswith("video/"):
            if mime not in {"video/mp4", "video/quicktime"}:
                abort(400, description="video must be MP4")
            if len(payload) > MAX_PUBLISH_VIDEO_BYTES:
                abort(413, description="video exceeds allowed size (100 MB)")
            if mime == "video/quicktime":
                mime = "video/mp4"
        else:
            abort(400, description="file must be an image (JPEG/PNG) or video (MP4)")
        caption = ""
        if request.form:
            caption = optional_text_guarded(
                {k: request.form.get(k) for k in request.form.keys()}, "caption", 2200
            ) or ""
        else:
            data = request.get_json(silent=True) or {}
            caption = optional_text_guarded(data, "caption", 2200) or ""
        with db() as conn:
            staging_token, public_url = stage_publish_asset(conn, payload, mime)
            try:
                result = publish_staged_media_to_instagram(
                    conn,
                    staging_token=staging_token,
                    public_media_url=public_url,
                    mime=mime,
                    caption=caption or "",
                )
            except Exception as exc:
                logger.warning("instagram_publish_failed", exc_info=True)
                status = read_connection_status(conn)
                status["social_acl"] = social_acl_for_request(conn)
                status["can_manage"] = bool(status["social_acl"].get("manage"))
                status["can_publish"] = bool(status["social_acl"].get("publish")) and bool(
                    status.get("can_publish")
                )
                return jsonify({**status, "ok": False, "error": str(exc)[:500]}), 502
            status = read_connection_status(conn)
            status["social_acl"] = social_acl_for_request(conn)
            status["can_manage"] = bool(status["social_acl"].get("manage"))
            status["can_publish"] = bool(status["social_acl"].get("publish")) and bool(
                status.get("can_publish")
            )
        return jsonify({**status, **result})
