"""Google Drive integration routes."""
from __future__ import annotations

import logging
import urllib.parse

from flask import Flask, abort, jsonify, redirect, request
from flask_limiter import Limiter

from modules.auth import get_current_member, require_admin_or_manager
from modules.db import db, now_iso
from modules.google_drive import (
    build_authorize_url,
    complete_oauth,
    disconnect_google_drive,
    drive_recording_url,
    fetch_drive_file_metadata,
    google_drive_configured,
    parse_drive_file_id,
    parse_oauth_state,
    read_connection_status,
)


def _require_active_member():
    member = get_current_member()
    if not member or int(member["active"] or 0) != 1:
        abort(403, description="active member required")
    return member


def _return_url(song_id: int, outcome: str, error: str | None = None) -> str:
    params: dict[str, str] = {"view": "song", "song": str(song_id), "drive": outcome}
    if error:
        params["drive_error"] = error[:180]
    return "/?" + urllib.parse.urlencode(params)


def register_google_drive_routes(app: Flask, limiter: Limiter, logger: logging.Logger) -> None:

    @app.route("/api/integrations/google-drive/status", methods=["GET"])
    @limiter.limit("120 per minute")
    def api_google_drive_status():
        _require_active_member()
        with db() as conn:
            return jsonify(read_connection_status(conn))

    @app.route("/api/integrations/google-drive/connect", methods=["GET"])
    @limiter.limit("30 per minute")
    def api_google_drive_connect():
        require_admin_or_manager()
        member = _require_active_member()
        song_id = int(request.args.get("song_id") or 0)
        if song_id <= 0:
            abort(400, description="song_id is required")
        if not google_drive_configured():
            abort(503, description="Google Drive integration is not configured")
        return redirect(build_authorize_url(int(member["id"]), song_id))

    @app.route("/api/integrations/google-drive/callback", methods=["GET"])
    @limiter.limit("30 per minute")
    def api_google_drive_callback():
        code = (request.args.get("code") or "").strip()
        state = (request.args.get("state") or "").strip()
        if not code or not state:
            abort(400, description="missing oauth code or state")
        member_id, song_id = parse_oauth_state(state)
        member = get_current_member()
        if not member or int(member["id"]) != member_id:
            abort(403)
        try:
            complete_oauth(code, member_id)
            return redirect(_return_url(song_id, "connected"))
        except Exception as exc:
            logger.warning("google_drive_oauth_failed", exc_info=True)
            return redirect(_return_url(song_id, "error", str(exc)))

    @app.route("/api/integrations/google-drive/disconnect", methods=["POST"])
    @limiter.limit("20 per minute")
    def api_google_drive_disconnect():
        require_admin_or_manager()
        disconnect_google_drive()
        return jsonify({"ok": True})

    @app.route("/api/integrations/google-drive/link-recording", methods=["POST"])
    @limiter.limit("40 per minute")
    def api_google_drive_link_recording():
        _require_active_member()
        data = request.get_json(silent=True) or {}
        song_id = int(data.get("song_id") or 0)
        if song_id <= 0:
            abort(400, description="song_id is required")
        file_id = parse_drive_file_id(str(data.get("file_id") or data.get("url") or ""))
        if not file_id:
            abort(400, description="invalid google drive file id or url")
        meta = fetch_drive_file_metadata(file_id)
        label = str(data.get("label") or meta.get("name") or "Drive audio")[:120]
        recording_type = str(data.get("recording_type") or "reference").strip().lower()
        url = drive_recording_url(file_id)
        with db() as conn:
            conn.execute(
                """
                INSERT INTO song_recordings
                  (song_id, label, url, recording_type, source_type, drive_file_id, created_at)
                VALUES (?, ?, ?, ?, 'drive', ?, ?)
                """,
                (song_id, label, url, recording_type, file_id, now_iso()),
            )
        return jsonify({"ok": True, "file_id": file_id, "label": label}), 201

    @app.route("/api/integrations/google-drive/play/<file_id>", methods=["GET"])
    @limiter.limit("60 per minute")
    def api_google_drive_play(file_id: str):
        _require_active_member()
        fid = parse_drive_file_id(file_id) or file_id
        meta = fetch_drive_file_metadata(str(fid))
        target = str(meta.get("webContentLink") or meta.get("webViewLink") or "")
        if not target:
            abort(404, description="drive file has no playable url")
        return redirect(target)
