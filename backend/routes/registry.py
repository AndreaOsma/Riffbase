"""HTTP route handlers for the Studio API (wired in `app.py`)."""
from __future__ import annotations

import base64
import csv
import hmac
import io
import json
import logging
import re
import secrets
import sqlite3
import zipfile
from datetime import datetime, timedelta, timezone
from urllib.parse import unquote

from flask import Flask, Response, abort, jsonify, request
from flask_limiter import Limiter
from werkzeug.security import generate_password_hash

from modules.extensions import extension_features, register_extension_routes
from modules.band_directory import fetch_band_directory
from modules.feedback import create_gitea_issue, send_feedback_email
from modules.member_alt_emails import fetch_alt_emails_map, replace_member_alt_emails
from modules.auth import (
    count_active_admins,
    get_current_member,
    history_author_from_request,
    normalize_role,
    require_active_non_viewer,
    require_admin_manager_or_bootstrap_settings,
    require_admin_or_bootstrap_settings,
    require_admin_or_manager,
    resolve_history_author_display,
    send_member_invite_email,
    settings_acl_for_request,
    upsert_member,
    validate_optional_email,
)
from modules.constants import (
    NATIVE_AUTH_ENABLED,
    APP_RUNTIME,
    DB_PATH,
    ICAL_CALNAME,
    ICAL_PRODID,
    ICAL_UID_DOMAIN,
    MAX_AUDIO_BYTES,
    MAX_AUDIO_DATA_URL_CHARS,
    MAX_AUDIO_UPLOAD_BYTES,
    MAX_FAVICON_BYTES,
    MAX_FAVICON_DATA_URL_CHARS,
    MAX_FEEDBACK_IMAGE_BYTES,
    MAX_FEEDBACK_IMAGE_DATA_URL_CHARS,
    MAX_FEEDBACK_IMAGES,
    MAX_IMAGE_BYTES,
    MAX_IMAGE_DATA_URL_CHARS,
    MAX_MUSICXML_BYTES,
    MAX_TRANSCRIPTION_UPLOAD_BYTES,
    MAX_TEXT_LONG,
    MAX_TEXT_SHORT,
    MAX_TONE_DATA_URL_CHARS,
    MAX_TONE_UPLOAD_BYTES,
    MULTITENANCY_ENABLED,
    SAAS_CONTROL_PLANE,
    SAAS_PORTAL_ENABLED,
    RIFFBASE_BAND_NAME,
    RIFFBASE_PUBLIC_URL,
    RIFFBASE_BAND_SKIN,
)
from modules.audio_to_musicxml import transcribe_audio_to_musicxml
from modules.transcription_jobs import (
    enqueue_transcription_job,
    get_job_json,
    release_job_slot,
    try_acquire_job_slot,
)
from modules.db import db, get_setting, now_iso, set_setting
from modules.ical import (
    build_place_location_lookup,
    ical_escape,
    resolve_event_ical_location,
    offset_end_date,
    validate_event_times,
)
from modules.pdf_utils import build_simple_legal_pdf, wrap_pdf_line
from modules.settings_io import parse_setting_bool, read_advanced_settings, read_branding_settings
from modules.member_contributions import list_member_song_contributions
from modules.timeline import list_timeline_events
from modules.videoclips_io import (
    assert_link_targets_exist,
    list_videoclips,
    normalize_clip_kind,
    normalize_youtube_air_status,
    parse_optional_captured_at,
    parse_optional_clip_title,
    parse_optional_location_label,
    parse_optional_poster_url,
    parse_videoclip_links,
)
from modules.registration_bundle import build_registration_zip, normalize_registration_authors_json
from modules import score_docs
from modules.song_duration import patch_song_duration_from_track_score
from modules.tone_assets_io import (
    build_tone_pack_zip,
    encode_upload_as_data_url,
    normalize_chain_json,
    normalize_gain,
    normalize_sim_preset,
    normalize_tone_asset_kind,
    normalize_tone_instrument,
    tone_row_public,
)
from modules.validation import (
    decode_data_url,
    ensure_data_url_size,
    ensure_size,
    ext_for_mime,
    optional_text,
    optional_text_guarded,
    optional_text_limited,
    required_audio_source_guarded,
    required_data_url_guarded,
    required_text_guarded,
    safe_filename,
)


def register_routes(app: Flask, limiter: Limiter, logger: logging.Logger) -> None:
    from routes.auth import register_auth_routes
    from routes.fleet import register_fleet_routes
    from routes.google_drive import register_google_drive_routes
    from routes.instagram import register_instagram_routes
    from routes.organizations import register_organization_routes

    register_auth_routes(app, limiter)
    register_instagram_routes(app, limiter, logger)
    register_extension_routes(app, limiter, logger)
    register_organization_routes(app, limiter, logger)
    register_fleet_routes(app, limiter, logger)
    register_google_drive_routes(app, limiter, logger)
    valid_track_instruments = {"guitar", "bass", "drums", "keyboard", "other"}
    valid_member_instruments = {"guitar", "bass", "drums", "keyboard", "voice", "other"}
    valid_recording_types = {"take", "rehearsal", "reference", "master", "backing", "stem"}
    valid_video_source_types = {"upload", "youtube"}
    valid_video_clip_kinds = {"performance", "venue", "other", "videoclip"}

    def ensure_song_exists(conn: sqlite3.Connection, sid: int) -> None:
        if not conn.execute("SELECT 1 FROM songs WHERE id = ?", (sid,)).fetchone():
            abort(404)

    def normalize_track_instrument(raw: object) -> str:
        text = str(raw or "guitar").strip().lower()
        return text if text in valid_track_instruments else "other"

    def normalize_recording_type(raw: object) -> str:
        text = str(raw or "take").strip().lower()
        return text if text in valid_recording_types else "take"

    def normalize_video_source_type(raw: object) -> str:
        text = str(raw or "upload").strip().lower()
        return text if text in valid_video_source_types else "upload"

    def normalize_video_clip_kind(raw: object) -> str:
        text = str(raw or "performance").strip().lower()
        return text if text in valid_video_clip_kinds else "performance"

    def normalize_member_instruments(raw: object) -> list[str]:
        if isinstance(raw, list):
            src = [str(x or "").strip().lower() for x in raw]
        elif raw is None:
            src = []
        else:
            text = str(raw or "").strip().lower()
            src = [x.strip().lower() for x in text.split(",")] if text else []
        out: list[str] = []
        for item in src:
            if not item:
                continue
            key = item if item in valid_member_instruments else "other"
            if key not in out:
                out.append(key)
        return out

    def parse_iso_date(value: object, field: str = "event_date") -> datetime:
        text = str(value or "").strip()
        try:
            return datetime.strptime(text, "%Y-%m-%d")
        except ValueError:
            abort(400, description=f"'{field}' must use YYYY-MM-DD format")

    def add_months(base: datetime, months: int) -> datetime:
        year = base.year + ((base.month - 1 + months) // 12)
        month = ((base.month - 1 + months) % 12) + 1
        # Clamp day to target month last day.
        day = min(base.day, [31, 29 if (year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)) else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1])
        return datetime(year, month, day)

    def build_event_occurrences(base_date_text: str, recurrence_raw: object) -> list[str]:
        base_dt = parse_iso_date(base_date_text)
        if not isinstance(recurrence_raw, dict):
            return [base_date_text]
        freq = str(recurrence_raw.get("freq") or "").strip().lower()
        if freq not in {"daily", "weekly", "monthly"}:
            return [base_date_text]
        interval_raw = recurrence_raw.get("interval")
        try:
            interval = int(interval_raw)
        except (TypeError, ValueError):
            interval = 1
        interval = max(1, min(60, interval))
        count_raw = recurrence_raw.get("count")
        until_raw = str(recurrence_raw.get("until_date") or "").strip()
        count_limit: int | None
        try:
            count_limit = int(count_raw) if count_raw is not None else None
        except (TypeError, ValueError):
            count_limit = None
        if count_limit is not None:
            count_limit = max(1, min(366, count_limit))
        until_dt = parse_iso_date(until_raw, "recurrence.until_date") if until_raw else None
        weekdays_raw = recurrence_raw.get("weekdays")
        weekdays: list[int] = []
        if isinstance(weekdays_raw, list):
            for entry in weekdays_raw:
                try:
                    wd = int(entry)
                except (TypeError, ValueError):
                    continue
                if 1 <= wd <= 7 and wd not in weekdays:
                    weekdays.append(wd)
            weekdays.sort()
        out: list[str] = []
        cursor = base_dt
        safety = 0
        max_slots = count_limit or 366
        while len(out) < max_slots and safety < 5000:
            safety += 1
            if until_dt and cursor > until_dt:
                break
            if freq == "weekly" and weekdays:
                if cursor.isoweekday() in weekdays:
                    out.append(cursor.strftime("%Y-%m-%d"))
                cursor += timedelta(days=1)
                continue
            out.append(cursor.strftime("%Y-%m-%d"))
            if freq == "daily":
                cursor += timedelta(days=interval)
            elif freq == "weekly":
                cursor += timedelta(days=7 * interval)
            else:
                cursor = add_months(cursor, interval)
        return out or [base_date_text]

    def normalize_event_payload(data: dict, require_title: bool) -> dict:
        title = required_text_guarded(data, "title", 180) if require_title else optional_text_guarded(data, "title", 180)
        event_date = required_text_guarded(data, "event_date", 20)
        _ = parse_iso_date(event_date)
        end_date_raw = optional_text_guarded(data, "end_date", 20)
        end_date = (end_date_raw or "").strip() or event_date
        _ = parse_iso_date(end_date)
        if end_date < event_date:
            abort(400, description="end_date must be on or after event_date")
        event_type = optional_text_guarded(data, "event_type", 24) or "Rehearsal"
        location = optional_text_guarded(data, "location", 220)
        arrival_time = optional_text_guarded(data, "arrival_time", 12)
        start_time = optional_text_guarded(data, "start_time", 12)
        end_time = optional_text_guarded(data, "end_time", 12)
        tech_notes = optional_text_guarded(data, "tech_notes", MAX_TEXT_SHORT)
        description = optional_text_guarded(data, "description", 1200)
        setlist_id = data.get("setlist_id")
        validate_event_times(
            event_type,
            arrival_time,
            start_time,
            end_time,
            location,
            event_date=event_date,
            end_date=end_date,
        )
        payload = {
            "title": title,
            "description": description,
            "event_date": event_date,
            "end_date": end_date if end_date != event_date else None,
            "event_type": event_type,
            "location": location,
            "arrival_time": None,
            "start_time": start_time,
            "end_time": end_time,
            "tech_notes": tech_notes,
            "setlist_id": setlist_id,
        }
        return payload

    def require_own_or_admin_for_member_instrument(target_member_id: int | None) -> None:
        """The admin can edit anyone's instruments; anyone else who isn't
        read-only can only edit their own. target_member_id=None (a brand
        new member being created by someone else) has no "own" to fall back
        to, so only an admin may preset instruments there."""
        member = get_current_member()
        if not member or int(member["active"] or 0) != 1:
            abort(403, description="active member role required")
        role = str(member["role"] or "").strip().lower()
        if role == "admin":
            return
        if role == "viewer":
            abort(403, description="read-only member cannot manage instruments")
        if target_member_id is None or int(member["id"]) != int(target_member_id):
            abort(403, description="you can only manage your own instruments")

    def ensure_default_arrangement(conn: sqlite3.Connection, sid: int) -> sqlite3.Row:
        row = conn.execute(
            "SELECT * FROM song_arrangements WHERE song_id = ? ORDER BY is_default DESC, id ASC LIMIT 1",
            (sid,),
        ).fetchone()
        if row:
            if int(row["is_default"] or 0) != 1:
                conn.execute("UPDATE song_arrangements SET is_default = 0 WHERE song_id = ?", (sid,))
                conn.execute(
                    "UPDATE song_arrangements SET is_default = 1, updated_at = ? WHERE id = ?",
                    (now_iso(), row["id"]),
                )
                row = conn.execute("SELECT * FROM song_arrangements WHERE id = ?", (row["id"],)).fetchone()
            return row
        ts = now_iso()
        cur = conn.execute(
            "INSERT INTO song_arrangements (song_id, name, is_default, created_at, updated_at) VALUES (?, ?, 1, ?, ?)",
            (sid, "Default", ts, ts),
        )
        return conn.execute("SELECT * FROM song_arrangements WHERE id = ?", (cur.lastrowid,)).fetchone()

    def ensure_default_track(conn: sqlite3.Connection, sid: int, instrument: str = "guitar") -> sqlite3.Row:
        arr = ensure_default_arrangement(conn, sid)
        track = conn.execute(
            "SELECT * FROM arrangement_tracks WHERE arrangement_id = ? ORDER BY position ASC, id ASC LIMIT 1",
            (arr["id"],),
        ).fetchone()
        if track:
            return track
        ts = now_iso()
        cur = conn.execute(
            "INSERT INTO arrangement_tracks (arrangement_id, instrument, slot_index, display_name, position, enabled, created_at, updated_at) VALUES (?, ?, 1, ?, 0, 1, ?, ?)",
            (arr["id"], normalize_track_instrument(instrument), "Main", ts, ts),
        )
        track = conn.execute("SELECT * FROM arrangement_tracks WHERE id = ?", (cur.lastrowid,)).fetchone()
        legacy = conn.execute("SELECT musicxml FROM song_musicxml WHERE song_id = ?", (sid,)).fetchone()
        legacy_xml = (legacy["musicxml"] if legacy else "") or ""
        if legacy_xml.strip():
            conn.execute(
                "INSERT OR IGNORE INTO arrangement_track_score (track_id, musicxml, revision, updated_at) VALUES (?, ?, 1, ?)",
                (track["id"], legacy_xml, now_iso()),
            )
        conn.execute(
            "INSERT OR IGNORE INTO arrangement_track_tab (track_id, tab_text, tab_instrument, sections_json, revision, updated_at) VALUES (?, '', ?, '{}', 0, ?)",
            (track["id"], normalize_track_instrument(instrument), now_iso()),
        )
        return track

    def upsert_track_score(
        conn: sqlite3.Connection, track_id: int, musicxml: str, client_revision: int | None
    ) -> tuple[int, bool]:
        row = conn.execute(
            "SELECT revision FROM arrangement_track_score WHERE track_id = ?",
            (track_id,),
        ).fetchone()
        current_revision = int(row["revision"] or 0) if row else 0
        if client_revision is not None and client_revision != current_revision:
            return current_revision, False
        next_revision = current_revision + 1
        conn.execute(
            "INSERT INTO arrangement_track_score (track_id, musicxml, revision, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(track_id) DO UPDATE SET musicxml=excluded.musicxml, revision=excluded.revision, updated_at=excluded.updated_at",
            (track_id, musicxml, next_revision, now_iso()),
        )
        return next_revision, True

    def upsert_track_tab(
        conn: sqlite3.Connection,
        track_id: int,
        tab_text: str,
        tab_instrument: str,
        sections_json: str,
        client_revision: int | None,
    ) -> tuple[int, bool]:
        row = conn.execute(
            "SELECT revision FROM arrangement_track_tab WHERE track_id = ?",
            (track_id,),
        ).fetchone()
        current_revision = int(row["revision"] or 0) if row else 0
        if client_revision is not None and client_revision != current_revision:
            return current_revision, False
        next_revision = current_revision + 1
        conn.execute(
            "INSERT INTO arrangement_track_tab (track_id, tab_text, tab_instrument, sections_json, revision, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(track_id) DO UPDATE SET tab_text=excluded.tab_text, tab_instrument=excluded.tab_instrument, sections_json=excluded.sections_json, revision=excluded.revision, updated_at=excluded.updated_at",
            (track_id, tab_text, normalize_track_instrument(tab_instrument), sections_json, next_revision, now_iso()),
        )
        return next_revision, True

    @app.route("/health", methods=["GET"])
    @app.route("/api/health", methods=["GET"])
    @limiter.exempt
    def healthcheck():
        with db() as conn:
            conn.execute("SELECT 1").fetchone()
        return jsonify({"ok": True, "db_path": DB_PATH, "ts": now_iso()})
    
    @app.route("/api/runtime/features", methods=["GET"])
    @limiter.exempt
    def api_runtime_features():
        features = (
            {
                "saas_portal": SAAS_PORTAL_ENABLED,
                "multitenancy": MULTITENANCY_ENABLED,
                "control_plane": SAAS_CONTROL_PLANE,
                **extension_features(),
            }
            if APP_RUNTIME == "saas"
            else {}
        )
        with db() as conn:
            settings_acl = settings_acl_for_request(conn)
            advanced = read_advanced_settings(conn)
            module_visibility = advanced.get("module_visibility", {}) if isinstance(advanced, dict) else {}
            branding = read_branding_settings(conn)
            entitlements = None
            if APP_RUNTIME == "saas":
                from modules.entitlements import read_entitlements

                entitlements = read_entitlements(conn)
        # Live cross-instance lookup takes priority over the static setting
        # (that setting is now mostly a manual/self-hosted fallback) — an
        # accepted riffbase.org email's set of bands can change any time it
        # creates another one, no admin action needed to keep this in sync.
        band_switcher = branding.get("band_switcher", [])
        # Resolve this band's custom accent colour (if it set one in its own
        # theme) so riffbase.org's band selector can tint that band's tile with
        # it — otherwise the landing falls back to the riffbase brand blue.
        # Public/unauthenticated on purpose (same as the rest of this endpoint):
        # it's a single non-secret hex colour.
        theme_accent = None
        raw_custom = branding.get("theme_custom_json")
        if isinstance(raw_custom, str) and raw_custom.strip():
            try:
                accent = (json.loads(raw_custom) or {}).get("accent")
                if isinstance(accent, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", accent.strip()):
                    theme_accent = accent.strip()
            except (ValueError, TypeError):
                theme_accent = None
        create_band_url = None
        member = get_current_member()
        if member is not None:
            directory = fetch_band_directory(str(member["email"] or ""))
            if directory is not None:
                band_switcher = directory["bands"]
                create_band_url = directory["signup_url"]
        return jsonify(
            {
                "runtime": APP_RUNTIME,
                "band_skin": RIFFBASE_BAND_SKIN,
                "theme_accent": theme_accent,
                "native_auth_enabled": NATIVE_AUTH_ENABLED,
                "features": features,
                "entitlements": entitlements,
                "branding": {
                    "band_name": RIFFBASE_BAND_NAME,
                    "ical_calname": ICAL_CALNAME,
                    "ical_uid_domain": ICAL_UID_DOMAIN,
                    "band_switcher": band_switcher,
                    "create_band_url": create_band_url,
                    "act_type": branding.get("act_type", "band"),
                },
                "settings_acl": settings_acl,
                "module_visibility": {
                    "hide_scores": bool(module_visibility.get("hide_scores")) if isinstance(module_visibility, dict) else False,
                },
            }
        )
    
    @app.route("/api/settings/branding", methods=["GET", "PATCH"])
    @limiter.limit("90 per minute")
    def api_settings_branding():
        if request.method == "GET":
            with db() as conn:
                return jsonify(read_branding_settings(conn))
        data = request.get_json(silent=True) or {}
        branding_keys = {"band_name", "brand_title", "theme_preset", "theme_custom", "favicon_emoji", "favicon_image_url", "instagram_embed_url", "band_lore", "band_switcher", "act_type"}
        provided = set(data.keys()) & branding_keys
        non_theme = provided - {"theme_preset", "theme_custom", "band_lore"}
        if non_theme:
            require_admin_manager_or_bootstrap_settings()
        else:
            require_active_non_viewer()
        emoji_value: str | None = None
        image_value: str | None = None
        instagram_embed_value: str | None = None
        band_lore_value: str | None = None
        band_name_value: str | None = None
        brand_title_value: str | None = None
        theme_preset_value: str | None = None
        theme_custom_json_value: str | None = None
        band_switcher_json_value: str | None = None
        act_type_value: str | None = None
        if "act_type" in data:
            raw_act_type = (optional_text_guarded(data, "act_type", 16) or "").strip().lower()
            if raw_act_type not in ("band", "solo"):
                abort(400, description="'act_type' must be 'band' or 'solo'")
            act_type_value = raw_act_type
        if "band_lore" in data:
            band_lore_value = optional_text_guarded(data, "band_lore", MAX_TEXT_LONG)
        if "band_name" in data:
            raw_band_name = optional_text_guarded(data, "band_name", 120)
            band_name_value = raw_band_name if raw_band_name else None
        if "brand_title" in data:
            raw_brand_title = optional_text_guarded(data, "brand_title", 120)
            brand_title_value = raw_brand_title if raw_brand_title else None
        if "theme_preset" in data:
            raw_theme = (optional_text_guarded(data, "theme_preset", 32) or "").lower()
            if raw_theme and raw_theme not in {"dark", "light", "midnight", "sunset", "forest", "custom"}:
                abort(400, description="'theme_preset' is invalid")
            theme_preset_value = raw_theme if raw_theme else None
        if "theme_custom" in data:
            raw_custom = data.get("theme_custom")
            if raw_custom in (None, ""):
                theme_custom_json_value = None
            elif isinstance(raw_custom, dict):
                allowed_keys = {"bg", "surface", "border", "text", "muted", "accent", "accent_dim", "wave"}
                sanitized: dict[str, str] = {}
                for key, value in raw_custom.items():
                    if key not in allowed_keys:
                        continue
                    text = str(value or "").strip()
                    if len(text) > 64:
                        abort(413, description=f"theme_custom.{key} is too large")
                    sanitized[key] = text
                theme_custom_json_value = json.dumps(sanitized, ensure_ascii=True)
                ensure_size(theme_custom_json_value, 3000, "theme_custom")
            else:
                abort(400, description="'theme_custom' must be an object")
        if "favicon_emoji" in data:
            raw_emoji = optional_text_guarded(data, "favicon_emoji", 16)
            emoji_value = raw_emoji if raw_emoji else None
        if "favicon_image_url" in data:
            raw_image = optional_text(data, "favicon_image_url")
            if raw_image:
                if raw_image.startswith("data:image/"):
                    if len(raw_image) > MAX_FAVICON_DATA_URL_CHARS:
                        abort(413, description="'favicon_image_url' exceeds allowed size")
                    ensure_data_url_size(raw_image, MAX_FAVICON_BYTES, "favicon_image_url")
                    image_value = raw_image
                elif raw_image.startswith("https://") or raw_image.startswith("http://"):
                    ensure_size(raw_image, 2000, "favicon_image_url")
                    image_value = raw_image
                else:
                    abort(400, description="'favicon_image_url' must be image data-url or absolute URL")
            else:
                image_value = None
        if "instagram_embed_url" in data:
            raw_instagram = optional_text(data, "instagram_embed_url")
            if raw_instagram:
                if not (raw_instagram.startswith("https://") or raw_instagram.startswith("http://")):
                    abort(400, description="'instagram_embed_url' must be an absolute URL")
                ensure_size(raw_instagram, 2000, "instagram_embed_url")
                instagram_embed_value = raw_instagram
            else:
                instagram_embed_value = None
        if "band_switcher" in data:
            raw_switcher = data.get("band_switcher")
            if raw_switcher is None or raw_switcher == []:
                band_switcher_json_value = None
            elif isinstance(raw_switcher, list):
                sanitized_switcher = []
                for item in raw_switcher:
                    if not isinstance(item, dict):
                        abort(400, description="'band_switcher' items must be objects with name and url")
                    item_name = str(item.get("name") or "").strip()
                    item_url = str(item.get("url") or "").strip()
                    if not item_url.startswith("http"):
                        abort(400, description="'band_switcher' item url must be an absolute HTTP URL")
                    ensure_size(item_name, 120, "band_switcher[].name")
                    ensure_size(item_url, 500, "band_switcher[].url")
                    sanitized_switcher.append({"name": item_name, "url": item_url})
                if len(sanitized_switcher) > 20:
                    abort(400, description="'band_switcher' may contain at most 20 entries")
                band_switcher_json_value = json.dumps(sanitized_switcher, ensure_ascii=True) if sanitized_switcher else None
            else:
                abort(400, description="'band_switcher' must be an array")
        if not any(key in data for key in ["band_name", "brand_title", "theme_preset", "theme_custom", "favicon_emoji", "favicon_image_url", "instagram_embed_url", "band_lore", "band_switcher", "act_type"]):
            abort(400, description="at least one branding field is required")
        with db() as conn:
            if "act_type" in data:
                set_setting(conn, "branding.act_type", act_type_value)
            if "band_lore" in data:
                set_setting(conn, "branding.band_lore", band_lore_value)
            if "band_name" in data:
                set_setting(conn, "branding.band_name", band_name_value)
            if "brand_title" in data:
                set_setting(conn, "branding.brand_title", brand_title_value)
            if "theme_preset" in data:
                set_setting(conn, "branding.theme_preset", theme_preset_value)
            if "theme_custom" in data:
                set_setting(conn, "branding.theme_custom_json", theme_custom_json_value)
            if "favicon_emoji" in data:
                set_setting(conn, "branding.favicon_emoji", emoji_value)
            if "favicon_image_url" in data:
                set_setting(conn, "branding.favicon_image_url", image_value)
            if "instagram_embed_url" in data:
                set_setting(conn, "branding.instagram_embed_url", instagram_embed_value)
            if "band_switcher" in data:
                set_setting(conn, "branding.band_switcher_json", band_switcher_json_value)
            return jsonify(read_branding_settings(conn))

    @app.route("/api/settings/branding/versions", methods=["GET", "POST"])
    @limiter.limit("90 per minute")
    def api_settings_branding_versions():
        if request.method == "GET":
            require_active_non_viewer()
            with db() as conn:
                rows = conn.execute(
                    """
                    SELECT id, label, created_by, created_at
                    FROM branding_versions
                    ORDER BY id DESC
                    LIMIT 25
                    """
                ).fetchall()
                return jsonify(
                    [
                        {
                            "id": int(row["id"]),
                            "label": (row["label"] or "").strip(),
                            "created_by": (row["created_by"] or "").strip(),
                            "created_at": row["created_at"],
                        }
                        for row in rows
                    ]
                )

        require_admin_or_bootstrap_settings()
        data = request.get_json(silent=True) or {}
        if not isinstance(data, dict):
            abort(400, description="invalid payload")
        label = optional_text_guarded(data, "label", 120)
        created_by = ""
        try:
            member = get_current_member()
            created_by = (member.get("email") or member.get("name") or "").strip() if isinstance(member, dict) else ""
        except Exception:
            created_by = ""
        with db() as conn:
            snapshot = read_branding_settings(conn)
            conn.execute(
                """
                INSERT INTO branding_versions (label, payload_json, created_by, created_at)
                VALUES (?, ?, ?, ?)
                """,
                (
                    label or None,
                    json.dumps(snapshot, ensure_ascii=True),
                    created_by or None,
                    now_iso(),
                ),
            )
            vid = int(conn.execute("SELECT last_insert_rowid()").fetchone()[0])
            return jsonify({"ok": True, "id": vid, "saved": snapshot})

    @app.route("/api/settings/branding/versions/<int:version_id>/restore", methods=["POST"])
    @limiter.limit("60 per minute")
    def api_settings_branding_restore(version_id: int):
        require_admin_or_bootstrap_settings()
        with db() as conn:
            row = conn.execute(
                "SELECT payload_json FROM branding_versions WHERE id = ?",
                (version_id,),
            ).fetchone()
            if not row:
                abort(404, description="branding version not found")
            try:
                payload = json.loads(str(row["payload_json"] or "{}"))
            except Exception:
                abort(500, description="branding version payload is invalid")
            if not isinstance(payload, dict):
                abort(500, description="branding version payload is invalid")

            set_setting(conn, "branding.band_name", optional_text_guarded(payload, "band_name", 120))
            set_setting(conn, "branding.brand_title", optional_text_guarded(payload, "brand_title", 120))
            set_setting(conn, "branding.favicon_emoji", optional_text_guarded(payload, "favicon_emoji", 16))
            set_setting(conn, "branding.favicon_image_url", optional_text(payload, "favicon_image_url"))
            set_setting(conn, "branding.instagram_embed_url", optional_text(payload, "instagram_embed_url"))
            theme_preset = (optional_text_guarded(payload, "theme_preset", 32) or "").lower()
            set_setting(conn, "branding.theme_preset", theme_preset or None)
            set_setting(conn, "branding.theme_custom_json", optional_text(payload, "theme_custom_json"))
            return jsonify(read_branding_settings(conn))

    @app.route("/api/me/ui-prefs/<string:pref_key>", methods=["GET", "PATCH"])
    @limiter.limit("120 per minute")
    def api_me_ui_pref(pref_key: str):
        key = (pref_key or "").strip().lower()
        if not re.fullmatch(r"[a-z0-9._:-]{1,80}", key):
            abort(400, description="invalid pref key")
        member = get_current_member()
        if not member or int(member["active"] or 0) != 1:
            abort(403, description="active member required")
        member_id = int(member["id"])
        if request.method == "GET":
            with db() as conn:
                row = conn.execute(
                    "SELECT pref_value, updated_at FROM member_ui_prefs WHERE member_id = ? AND pref_key = ?",
                    (member_id, key),
                ).fetchone()
                if not row:
                    return jsonify({"pref_key": key, "pref_value": None, "updated_at": None})
                return jsonify(
                    {
                        "pref_key": key,
                        "pref_value": row["pref_value"],
                        "updated_at": row["updated_at"],
                    }
                )
        data = request.get_json(silent=True) or {}
        if not isinstance(data, dict):
            abort(400, description="invalid payload")
        pref_value = data.get("pref_value")
        if pref_value is None:
            with db() as conn:
                conn.execute("DELETE FROM member_ui_prefs WHERE member_id = ? AND pref_key = ?", (member_id, key))
            return jsonify({"ok": True, "pref_key": key, "pref_value": None})
        if not isinstance(pref_value, str):
            abort(400, description="'pref_value' must be a string or null")
        ensure_size(pref_value, 16000, "pref_value")
        with db() as conn:
            conn.execute(
                """
                INSERT INTO member_ui_prefs (member_id, pref_key, pref_value, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(member_id, pref_key) DO UPDATE SET
                  pref_value = excluded.pref_value,
                  updated_at = excluded.updated_at
                """,
                (member_id, key, pref_value, now_iso()),
            )
            row = conn.execute(
                "SELECT pref_value, updated_at FROM member_ui_prefs WHERE member_id = ? AND pref_key = ?",
                (member_id, key),
            ).fetchone()
            return jsonify(
                {
                    "ok": True,
                    "pref_key": key,
                    "pref_value": row["pref_value"] if row else pref_value,
                    "updated_at": row["updated_at"] if row else now_iso(),
                }
            )
    
    @app.route("/api/settings/advanced", methods=["GET", "PATCH"])
    @limiter.limit("90 per minute")
    def api_settings_advanced():
        if request.method == "GET":
            with db() as conn:
                return jsonify(read_advanced_settings(conn))
    
        require_admin_or_bootstrap_settings()
        data = request.get_json(silent=True) or {}
        if not isinstance(data, dict):
            abort(400, description="invalid payload")
    
        licensing = data.get("licensing") or {}
        regional = data.get("regional") or {}
        workflow = data.get("workflow") or {}
        naming = data.get("naming") or {}
        notifications = data.get("notifications") or {}
        retention = data.get("retention") or {}
        templates = data.get("templates") or {}
        role_permissions = data.get("role_permissions") or {}
        module_visibility = data.get("module_visibility") or {}
        branding_extended = data.get("branding_extended") or {}
    
        with db() as conn:
            if APP_RUNTIME == "saas" and isinstance(licensing, dict):
                if "rights_owner_default" in licensing:
                    set_setting(conn, "advanced.licensing.rights_owner_default", optional_text_guarded(licensing, "rights_owner_default", 180))
                if "contact_email_default" in licensing:
                    email = validate_optional_email(optional_text(licensing, "contact_email_default"), "contact_email_default")
                    set_setting(conn, "advanced.licensing.contact_email_default", email)
                if "pro_default" in licensing:
                    set_setting(conn, "advanced.licensing.pro_default", optional_text_guarded(licensing, "pro_default", 120))
                if "notes_default" in licensing:
                    set_setting(conn, "advanced.licensing.notes_default", optional_text_guarded(licensing, "notes_default", 1000))
    
            if isinstance(regional, dict):
                if "timezone" in regional:
                    set_setting(conn, "advanced.regional.timezone", optional_text_guarded(regional, "timezone", 120))
                if "date_format" in regional:
                    set_setting(conn, "advanced.regional.date_format", optional_text_guarded(regional, "date_format", 40))
                if "time_format" in regional:
                    tf = (optional_text_guarded(regional, "time_format", 12) or "").lower()
                    if tf and tf not in {"24h", "12h"}:
                        abort(400, description="'regional.time_format' must be 24h or 12h")
                    set_setting(conn, "advanced.regional.time_format", tf or None)
                if "default_locale" in regional:
                    locale = (optional_text_guarded(regional, "default_locale", 8) or "").lower()
                    if locale and locale not in {"es", "en"}:
                        abort(400, description="'regional.default_locale' must be es or en")
                    set_setting(conn, "advanced.regional.default_locale", locale or None)
    
            if isinstance(workflow, dict) and "song_statuses_csv" in workflow:
                set_setting(conn, "advanced.workflow.song_statuses_csv", optional_text_guarded(workflow, "song_statuses_csv", 400))
    
            if isinstance(naming, dict):
                if "song_title_prefix" in naming:
                    set_setting(conn, "advanced.naming.song_title_prefix", optional_text_guarded(naming, "song_title_prefix", 60))
                if "slug_style" in naming:
                    style = (optional_text_guarded(naming, "slug_style", 32) or "").lower()
                    if style and style not in {"kebab", "snake"}:
                        abort(400, description="'naming.slug_style' must be kebab or snake")
                    set_setting(conn, "advanced.naming.slug_style", style or None)
                if "strict_duplicates" in naming:
                    set_setting(conn, "advanced.naming.strict_duplicates", "1" if bool(naming.get("strict_duplicates")) else "0")
    
            if isinstance(notifications, dict):
                if "enabled" in notifications:
                    set_setting(conn, "advanced.notifications.enabled", "1" if bool(notifications.get("enabled")) else "0")
                if "reminder_hours_before_event" in notifications:
                    rem = int(notifications.get("reminder_hours_before_event"))
                    if rem < 1 or rem > 168:
                        abort(400, description="'notifications.reminder_hours_before_event' must be between 1 and 168")
                    set_setting(conn, "advanced.notifications.reminder_hours_before_event", str(rem))
                if "webhook_url" in notifications:
                    raw_url = optional_text(notifications, "webhook_url")
                    if raw_url and not (raw_url.startswith("https://") or raw_url.startswith("http://")):
                        abort(400, description="'notifications.webhook_url' must be absolute URL")
                    set_setting(conn, "advanced.notifications.webhook_url", raw_url)
    
            if isinstance(retention, dict):
                if "backup_retention_days" in retention:
                    days = int(retention.get("backup_retention_days"))
                    if days < 1 or days > 3650:
                        abort(400, description="'retention.backup_retention_days' must be between 1 and 3650")
                    set_setting(conn, "advanced.retention.backup_retention_days", str(days))
                if "monthly_licensing_export_enabled" in retention:
                    set_setting(conn, "advanced.retention.monthly_licensing_export_enabled", "1" if bool(retention.get("monthly_licensing_export_enabled")) else "0")
    
            if isinstance(templates, dict):
                if "event_default" in templates:
                    set_setting(conn, "advanced.templates.event_default", optional_text_guarded(templates, "event_default", 4000))
                if "setlist_default" in templates:
                    set_setting(conn, "advanced.templates.setlist_default", optional_text_guarded(templates, "setlist_default", 4000))
                if "contract_default" in templates:
                    set_setting(conn, "advanced.templates.contract_default", optional_text_guarded(templates, "contract_default", 12000))
    
            if isinstance(role_permissions, dict):
                if "viewer_can_export_licensing" in role_permissions:
                    set_setting(conn, "advanced.role_permissions.viewer_can_export_licensing", "1" if bool(role_permissions.get("viewer_can_export_licensing")) else "0")
                if "member_can_create_events" in role_permissions:
                    set_setting(conn, "advanced.role_permissions.member_can_create_events", "1" if bool(role_permissions.get("member_can_create_events")) else "0")
                if "member_can_edit_setlists" in role_permissions:
                    set_setting(conn, "advanced.role_permissions.member_can_edit_setlists", "1" if bool(role_permissions.get("member_can_edit_setlists")) else "0")
                if "member_can_publish_social" in role_permissions:
                    set_setting(conn, "advanced.role_permissions.member_can_publish_social", "1" if bool(role_permissions.get("member_can_publish_social")) else "0")
                if "manager_can_publish_social" in role_permissions:
                    set_setting(conn, "advanced.role_permissions.manager_can_publish_social", "1" if bool(role_permissions.get("manager_can_publish_social")) else "0")

            if isinstance(module_visibility, dict):
                if "hide_scores" in module_visibility:
                    set_setting(conn, "advanced.module_visibility.hide_scores", "1" if bool(module_visibility.get("hide_scores")) else "0")
    
            if isinstance(branding_extended, dict):
                for key, max_len in {
                    "logo_light_url": 2000,
                    "logo_dark_url": 2000,
                    "og_image_url": 2000,
                }.items():
                    if key in branding_extended:
                        val = optional_text(branding_extended, key)
                        if val and not (val.startswith("https://") or val.startswith("http://") or val.startswith("data:image/")):
                            abort(400, description=f"'branding_extended.{key}' must be absolute URL or image data-url")
                        if val:
                            ensure_size(val, max_len, f"branding_extended.{key}")
                        set_setting(conn, f"advanced.branding_extended.{key}", val)
                if "legal_footer" in branding_extended:
                    set_setting(conn, "advanced.branding_extended.legal_footer", optional_text_guarded(branding_extended, "legal_footer", 500))
    
            return jsonify(read_advanced_settings(conn))
    
    if APP_RUNTIME == "saas":
        @app.route("/api/saas/runtime", methods=["GET"])
        @limiter.exempt
        def api_saas_runtime():
            return jsonify(
                {
                    "runtime": APP_RUNTIME,
                    "saas_portal_enabled": SAAS_PORTAL_ENABLED,
                    "multitenancy_enabled": MULTITENANCY_ENABLED,
                    **{f"{name}_enabled": value for name, value in extension_features().items()},
                }
            )

    # --- API: SESSIONS ---
    
    @app.route("/api/sessions", methods=["GET", "POST"])
    @limiter.limit("100 per minute")
    def api_sessions():
        if request.method == "GET":
            with db() as conn:
                rows = conn.execute("SELECT * FROM photo_sessions ORDER BY session_date DESC").fetchall()
                return jsonify([dict(r) for r in rows])
        data = request.get_json() or {}
        title = required_text_guarded(data, "title", 180)
        session_date = required_text_guarded(data, "session_date", 20)
        location = optional_text_guarded(data, "location", 220)
        cover_url = optional_text(data, "cover_url")
        if cover_url is not None:
            ensure_data_url_size(str(cover_url), MAX_IMAGE_BYTES, "cover_url")
        with db() as conn:
            cur = conn.execute(
                "INSERT INTO photo_sessions (title, session_date, location, cover_url, created_at) VALUES (?, ?, ?, ?, ?)",
                (title, session_date, location, cover_url, now_iso()),
            )
            return jsonify({"id": cur.lastrowid}), 201
    
    @app.route("/api/sessions/<int:sid>", methods=["GET", "PATCH", "DELETE"])
    @limiter.limit("140 per minute")
    def api_session_detail(sid: int):
        if request.method == "GET":
            with db() as conn:
                row = conn.execute("SELECT * FROM photo_sessions WHERE id = ?", (sid,)).fetchone()
                if not row: abort(404)
                photos = conn.execute("SELECT * FROM session_photos WHERE session_id = ? ORDER BY created_at DESC", (sid,)).fetchall()
                d = dict(row); d["photos"] = [dict(p) for p in photos]
                return jsonify(d)
        if request.method == "DELETE":
            with db() as conn:
                cur = conn.execute("DELETE FROM photo_sessions WHERE id = ?", (sid,))
                if cur.rowcount == 0:
                    abort(404)
            return jsonify({"ok": True})
        data = request.get_json() or {}
        with db() as conn:
            if "cover_url" in data:
                cover = optional_text(data, "cover_url")
                if cover is not None:
                    ensure_data_url_size(cover, MAX_IMAGE_BYTES, "cover_url")
                cur = conn.execute("UPDATE photo_sessions SET cover_url = ? WHERE id = ?", (cover, sid))
                if cur.rowcount == 0:
                    abort(404)
        return jsonify({"ok": True})
    
    @app.route("/api/sessions/<int:sid>/photos", methods=["POST"])
    @limiter.limit("35 per minute")
    def api_session_add_photo(sid: int):
        data = request.get_json() or {}
        image_url = required_data_url_guarded(data, "image_url", MAX_IMAGE_DATA_URL_CHARS, MAX_IMAGE_BYTES)
        with db() as conn:
            conn.execute("INSERT INTO session_photos (session_id, image_url, created_at) VALUES (?, ?, ?)", (sid, image_url, now_iso()))
        return jsonify({"ok": True}), 201
    
    @app.route("/api/sessions/<int:sid>/photos/<int:pid>", methods=["DELETE"])
    @limiter.limit("80 per minute")
    def api_session_del_photo(sid: int, pid: int):
        with db() as conn:
            cur = conn.execute("DELETE FROM session_photos WHERE id = ? AND session_id = ?", (pid, sid))
            if cur.rowcount == 0:
                abort(404)
        return jsonify({"ok": True})
    
    # --- API: EVENTS ---
    
    @app.route("/api/events", methods=["GET", "POST"])
    @limiter.limit("100 per minute")
    def api_events():
        if request.method == "GET":
            with db() as conn:
                rows = conn.execute("SELECT e.*, s.title as setlist_title FROM events e LEFT JOIN setlists s ON e.setlist_id = s.id ORDER BY e.event_date ASC LIMIT 200").fetchall()
                task_rows = conn.execute("SELECT et.event_id, et.song_id, et.task_type, s.title as song_title FROM event_tasks et JOIN songs s ON et.song_id = s.id").fetchall()
            tasks_by_event: dict[int, list] = {}
            for tr in task_rows:
                tasks_by_event.setdefault(tr["event_id"], []).append({"song_id": tr["song_id"], "task_type": tr["task_type"], "song_title": tr["song_title"]})
            result = []
            for r in rows:
                ev = dict(r)
                ev["task_refs"] = tasks_by_event.get(ev["id"], [])
                result.append(ev)
            return jsonify(result)
        data = request.get_json() or {}
        payload = normalize_event_payload(data, require_title=True)
        recurrence = data.get("recurrence")
        dates = build_event_occurrences(payload["event_date"], recurrence)
        recurrence_rule = json.dumps(recurrence, ensure_ascii=False) if isinstance(recurrence, dict) and len(dates) > 1 else None
        series_id = f"ser_{secrets.token_hex(6)}" if len(dates) > 1 else None
        valid_task_refs = [
            ref for ref in (data.get("task_refs") or [])
            if isinstance(ref, dict) and isinstance(ref.get("song_id"), int) and ref.get("task_type") in ("lyrics", "art", "score", "master")
        ]
        with db() as conn:
            if payload["description"] is None:
                templates_cfg = read_advanced_settings(conn).get("templates", {})
                if isinstance(templates_cfg, dict):
                    payload["description"] = str(templates_cfg.get("event_default") or "").strip() or None
            created_ids: list[int] = []
            for idx, event_date in enumerate(dates):
                occurrence_end_date = offset_end_date(
                    payload["event_date"],
                    payload.get("end_date"),
                    event_date,
                )
                cur = conn.execute(
                    "INSERT INTO events (title, description, event_date, end_date, event_type, location, arrival_time, start_time, end_time, tech_notes, series_id, recurrence_rule, recurrence_index, setlist_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (
                        payload["title"],
                        payload["description"],
                        event_date,
                        occurrence_end_date,
                        payload["event_type"],
                        payload["location"],
                        payload["arrival_time"],
                        payload["start_time"],
                        payload["end_time"],
                        payload["tech_notes"],
                        series_id,
                        recurrence_rule,
                        idx if series_id else None,
                        payload["setlist_id"],
                        now_iso(),
                    ),
                )
                event_id = int(cur.lastrowid)
                created_ids.append(event_id)
                for ref in valid_task_refs:
                    conn.execute(
                        "INSERT OR REPLACE INTO event_tasks (event_id, song_id, task_type) VALUES (?, ?, ?)",
                        (event_id, ref["song_id"], ref["task_type"]),
                    )
        return jsonify({"id": created_ids[0], "created_ids": created_ids, "series_id": series_id}), 201
    
    @app.route("/api/events/<int:eid>", methods=["GET", "PATCH", "DELETE"])
    @limiter.limit("120 per minute")
    def api_event_detail(eid: int):
        if request.method == "GET":
            with db() as conn:
                row = conn.execute("SELECT e.*, s.title as setlist_title FROM events e LEFT JOIN setlists s ON e.setlist_id = s.id WHERE e.id = ?", (eid,)).fetchone()
                if not row: abort(404)
                task_rows = conn.execute("SELECT et.song_id, et.task_type, s.title as song_title FROM event_tasks et JOIN songs s ON et.song_id = s.id WHERE et.event_id = ?", (eid,)).fetchall()
            ev = dict(row)
            ev["task_refs"] = [{"song_id": r["song_id"], "task_type": r["task_type"], "song_title": r["song_title"]} for r in task_rows]
            return jsonify(ev)
        if request.method == "DELETE":
            with db() as conn:
                cur = conn.execute("DELETE FROM events WHERE id = ?", (eid,))
                if cur.rowcount == 0:
                    abort(404)
            return jsonify({"ok": True})
        data = request.get_json() or {}
        fields, values = [], []
        text_limits = {
            "title": 180,
            "description": 1200,
            "event_date": 20,
            "end_date": 20,
            "event_type": 24,
            "location": 220,
            "arrival_time": 12,
            "start_time": 12,
            "end_time": 12,
            "tech_notes": MAX_TEXT_SHORT,
        }
        for k in ["title", "description", "event_date", "end_date", "event_type", "location", "arrival_time", "start_time", "end_time", "setlist_id"]:
            if k not in data:
                continue
            if k in text_limits and data[k] is not None:
                if len(str(data[k]).strip()) > text_limits[k]:
                    abort(413, description=f"'{k}' is too large")
            if k == "end_date" and (data[k] is None or not str(data[k]).strip()):
                fields.append("end_date = ?")
                values.append(None)
                continue
            fields.append(f"{k} = ?")
            values.append(data[k])
        if fields:
            final_type = optional_text(data, "event_type")
            final_arrival = optional_text(data, "arrival_time")
            final_start = optional_text(data, "start_time")
            final_end = optional_text(data, "end_time")
            if any(
                k in data
                for k in ["event_type", "arrival_time", "start_time", "end_time", "event_date", "end_date"]
            ):
                with db() as conn:
                    row = conn.execute(
                        "SELECT event_type, arrival_time, start_time, end_time, location, event_date, end_date FROM events WHERE id = ?",
                        (eid,),
                    ).fetchone()
                    if not row:
                        abort(404)
                    merged_type = final_type if "event_type" in data else row["event_type"]
                    merged_arrival = final_arrival if "arrival_time" in data else row["arrival_time"]
                    merged_start = final_start if "start_time" in data else row["start_time"]
                    merged_end = final_end if "end_time" in data else row["end_time"]
                    merged_location = optional_text(data, "location") if "location" in data else row["location"]
                    merged_event_date = (
                        str(data["event_date"]).strip()
                        if "event_date" in data
                        else str(row["event_date"] or "")
                    )
                    if "end_date" in data:
                        raw_end = data["end_date"]
                        merged_end_date = (
                            str(raw_end).strip()
                            if raw_end is not None and str(raw_end).strip()
                            else merged_event_date
                        )
                    else:
                        merged_end_date = str(row["end_date"] or row["event_date"] or "")
                validate_event_times(
                    merged_type,
                    merged_arrival,
                    merged_start,
                    merged_end,
                    merged_location,
                    event_date=merged_event_date,
                    end_date=merged_end_date,
                )
            values.append(eid)
            with db() as conn:
                cur = conn.execute(f"UPDATE events SET {', '.join(fields)} WHERE id = ?", values)
                if cur.rowcount == 0:
                    abort(404)
        if "task_refs" in data:
            valid_task_refs = [
                ref for ref in (data.get("task_refs") or [])
                if isinstance(ref, dict) and isinstance(ref.get("song_id"), int) and ref.get("task_type") in ("lyrics", "art", "score", "master")
            ]
            with db() as conn:
                conn.execute("DELETE FROM event_tasks WHERE event_id = ?", (eid,))
                for ref in valid_task_refs:
                    conn.execute(
                        "INSERT INTO event_tasks (event_id, song_id, task_type) VALUES (?, ?, ?)",
                        (eid, ref["song_id"], ref["task_type"]),
                    )
        return jsonify({"ok": True})

    @app.route("/api/events/series/<series_id>", methods=["PATCH", "DELETE"])
    @limiter.limit("60 per minute")
    def api_event_series(series_id: str):
        sid = str(series_id or "").strip()
        if not sid:
            abort(400, description="'series_id' is required")
        if request.method == "DELETE":
            with db() as conn:
                cur = conn.execute("DELETE FROM events WHERE series_id = ?", (sid,))
                if cur.rowcount == 0:
                    abort(404)
            return jsonify({"ok": True})

        data = request.get_json() or {}
        updates = data.get("changes") if isinstance(data.get("changes"), dict) else data
        start_event_id_raw = data.get("start_event_id")
        allowed = ["title", "description", "event_type", "location", "arrival_time", "start_time", "end_time", "setlist_id", "tech_notes"]
        fields: list[str] = []
        values: list[object] = []
        text_limits = {
            "title": 180,
            "description": 1200,
            "event_type": 24,
            "location": 220,
            "arrival_time": 12,
            "start_time": 12,
            "end_time": 12,
            "tech_notes": MAX_TEXT_SHORT,
        }
        for key in allowed:
            if key not in updates:
                continue
            val = updates.get(key)
            if key in text_limits and val is not None and len(str(val).strip()) > text_limits[key]:
                abort(413, description=f"'{key}' is too large")
            fields.append(f"{key} = ?")
            values.append(val)
        if not fields:
            return jsonify({"ok": True, "updated": 0})
        # Validate merged time/location semantics using first occurrence as baseline.
        with db() as conn:
            sample = conn.execute(
                "SELECT event_type, arrival_time, start_time, end_time, location FROM events WHERE series_id = ? ORDER BY event_date ASC, id ASC LIMIT 1",
                (sid,),
            ).fetchone()
            if not sample:
                abort(404)
            merged_type = optional_text(updates, "event_type") if "event_type" in updates else sample["event_type"]
            merged_arrival = optional_text(updates, "arrival_time") if "arrival_time" in updates else sample["arrival_time"]
            merged_start = optional_text(updates, "start_time") if "start_time" in updates else sample["start_time"]
            merged_end = optional_text(updates, "end_time") if "end_time" in updates else sample["end_time"]
            merged_location = optional_text(updates, "location") if "location" in updates else sample["location"]
            validate_event_times(merged_type, merged_arrival, merged_start, merged_end, merged_location)
            where_sql = "series_id = ?"
            where_values: list[object] = [sid]
            if start_event_id_raw is not None:
                try:
                    start_event_id = int(start_event_id_raw)
                except (TypeError, ValueError):
                    abort(400, description="'start_event_id' must be an integer")
                anchor = conn.execute(
                    "SELECT id, event_date, recurrence_index FROM events WHERE id = ? AND series_id = ?",
                    (start_event_id, sid),
                ).fetchone()
                if not anchor:
                    abort(404, description="start event not found in series")
                if anchor["recurrence_index"] is not None:
                    where_sql += " AND COALESCE(recurrence_index, 0) >= ?"
                    where_values.append(int(anchor["recurrence_index"]))
                else:
                    where_sql += " AND (event_date > ? OR (event_date = ? AND id >= ?))"
                    where_values.extend([anchor["event_date"], anchor["event_date"], int(anchor["id"])])
            values.extend(where_values)
            cur = conn.execute(f"UPDATE events SET {', '.join(fields)} WHERE {where_sql}", values)
            updated = cur.rowcount or 0
        return jsonify({"ok": True, "updated": updated})

    @app.route("/api/videoclips", methods=["GET", "POST"])
    @limiter.limit("80 per minute")
    def api_videoclips():
        if request.method == "GET":
            kind_raw = str(request.args.get("kind") or "").strip().lower()
            link_raw = str(request.args.get("link") or "").strip().lower()
            air_raw = str(request.args.get("air") or "").strip().lower()
            kind = kind_raw if kind_raw in valid_video_clip_kinds else None
            link = link_raw if link_raw in {"song", "setlist", "event", "none", "general"} else None
            air = air_raw if air_raw in {"on_air", "not_on_air"} else None
            with db() as conn:
                return jsonify(list_videoclips(conn, kind=kind, link=link, air=air))
        data = request.get_json(silent=True) or {}
        if request.form:
            data = {**data, **{k: request.form.get(k) for k in request.form.keys()}}
        source_type = normalize_video_source_type(data.get("source_type"))
        clip_kind = normalize_clip_kind(data.get("clip_kind") or request.form.get("clip_kind"))
        youtube_air_status = normalize_youtube_air_status(
            data.get("youtube_air_status") or request.form.get("youtube_air_status"),
            source_type=source_type,
        )
        title = parse_optional_clip_title(data)
        captured_at = parse_optional_captured_at(data)
        location_label = parse_optional_location_label(data)
        poster_url = parse_optional_poster_url(data)
        song_id, setlist_id, event_id = parse_videoclip_links(data)
        if source_type == "youtube":
            if youtube_air_status != "on_air":
                abort(400, description="youtube source requires youtube_air_status on_air")
        elif youtube_air_status == "on_air":
            abort(400, description="on_air clips must use a YouTube URL")
        if source_type == "youtube":
            url = required_audio_source_guarded(data, "url", 4096, 4096, max_url_len=2048)
        else:
            if request.content_type and "multipart/form-data" in request.content_type.lower():
                uploaded = request.files.get("file")
                if uploaded is None:
                    abort(400, description="'file' is required")
                payload = uploaded.read() or b""
                if not payload:
                    abort(400, description="empty video upload")
                max_video_bytes = 120 * 1024 * 1024
                if len(payload) > max_video_bytes:
                    abort(413, description="'file' exceeds allowed size")
                mime = (uploaded.mimetype or "video/mp4").strip().lower()
                if not (mime.startswith("video/") or mime == "application/octet-stream"):
                    abort(400, description="unsupported video format")
                url = f"data:{mime};base64,{base64.b64encode(payload).decode('ascii')}"
            else:
                url = required_text_guarded(data, "url", 50_000_000)
                if not str(url).startswith("data:video/"):
                    abort(400, description="'url' must be a video data URL")
        with db() as conn:
            assert_link_targets_exist(conn, song_id=song_id, setlist_id=setlist_id, event_id=event_id)
            cur = conn.execute(
                """
                INSERT INTO video_clips (
                  title, url, source_type, clip_kind, youtube_air_status,
                  song_id, setlist_id, event_id, created_at,
                  poster_url, captured_at, location_label
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    title,
                    url,
                    source_type,
                    clip_kind,
                    youtube_air_status,
                    song_id,
                    setlist_id,
                    event_id,
                    now_iso(),
                    poster_url,
                    captured_at,
                    location_label,
                ),
            )
        return jsonify({"id": int(cur.lastrowid)}), 201

    @app.route("/api/videoclips/<int:vid>", methods=["DELETE"])
    @limiter.limit("120 per minute")
    def api_delete_videoclip(vid: int):
        with db() as conn:
            cur = conn.execute("DELETE FROM video_clips WHERE id = ?", (vid,))
            if cur.rowcount == 0:
                abort(404)
        return jsonify({"ok": True})
    
    # --- API: GEAR ---

    @app.route("/api/gear", methods=["GET", "POST"])
    @limiter.limit("120 per minute")
    def api_gear():
        if request.method == "GET":
            with db() as conn:
                rows = conn.execute("SELECT * FROM gear_items ORDER BY created_at DESC, id DESC").fetchall()
                return jsonify([dict(r) for r in rows])
        data = request.get_json() or {}
        title = required_text_guarded(data, "title", 200)
        description = str(data.get("description") or "").strip()[:1000]
        image_url = str(data.get("image_url") or "").strip()[:1000] or None
        now = datetime.now(timezone.utc).isoformat()
        with db() as conn:
            cur = conn.execute(
                "INSERT INTO gear_items (title, description, image_url, created_at) VALUES (?, ?, ?, ?)",
                (title, description, image_url, now),
            )
            return jsonify({"id": cur.lastrowid, "ok": True}), 201

    # --- API: PLACES ---

    @app.route("/api/places", methods=["GET", "POST"])
    @limiter.limit("120 per minute")
    def api_places():
        if request.method == "GET":
            with db() as conn:
                rows = conn.execute(
                    "SELECT * FROM places ORDER BY name COLLATE NOCASE ASC, id ASC"
                ).fetchall()
                return jsonify([dict(r) for r in rows])
        data = request.get_json() or {}
        name = required_text_guarded(data, "name", 120)
        address = str(data.get("address") or "").strip()[:300]
        notes = str(data.get("notes") or "").strip()[:1000]
        maps_url = str(data.get("maps_url") or "").strip()[:1000] or None
        now = now_iso()
        with db() as conn:
            cur = conn.execute(
                "INSERT INTO places (name, address, notes, maps_url, created_at) VALUES (?, ?, ?, ?, ?)",
                (name, address, notes, maps_url, now),
            )
            return jsonify({"id": cur.lastrowid, "ok": True}), 201

    @app.route("/api/places/<int:pid>", methods=["PATCH", "DELETE"])
    @limiter.limit("120 per minute")
    def api_place_item(pid: int):
        if request.method == "DELETE":
            with db() as conn:
                cur = conn.execute("DELETE FROM places WHERE id = ?", (pid,))
                if cur.rowcount == 0:
                    abort(404)
            return jsonify({"ok": True})
        data = request.get_json() or {}
        with db() as conn:
            row = conn.execute("SELECT * FROM places WHERE id = ?", (pid,)).fetchone()
            if not row:
                abort(404)
            name = required_text_guarded(data, "name", 120) if "name" in data else row["name"]
            address = str(data.get("address") or "").strip()[:300] if "address" in data else row["address"]
            notes = str(data.get("notes") or "").strip()[:1000] if "notes" in data else row["notes"]
            maps_url = (
                (str(data.get("maps_url") or "").strip()[:1000] or None)
                if "maps_url" in data
                else row["maps_url"]
            )
            conn.execute(
                "UPDATE places SET name=?, address=?, notes=?, maps_url=? WHERE id=?",
                (name, address, notes, maps_url, pid),
            )
        return jsonify({"ok": True})

    @app.route("/api/gear/<int:gid>", methods=["PATCH", "DELETE"])
    @limiter.limit("120 per minute")
    def api_gear_item(gid: int):
        if request.method == "DELETE":
            with db() as conn:
                cur = conn.execute("DELETE FROM gear_items WHERE id = ?", (gid,))
                if cur.rowcount == 0:
                    abort(404)
            return jsonify({"ok": True})
        data = request.get_json() or {}
        with db() as conn:
            row = conn.execute("SELECT * FROM gear_items WHERE id = ?", (gid,)).fetchone()
            if not row:
                abort(404)
            title = required_text_guarded(data, "title", 200) if "title" in data else row["title"]
            description = str(data.get("description") or "").strip()[:1000] if "description" in data else row["description"]
            image_url = (str(data.get("image_url") or "").strip()[:1000] or None) if "image_url" in data else row["image_url"]
            conn.execute(
                "UPDATE gear_items SET title=?, description=?, image_url=? WHERE id=?",
                (title, description, image_url, gid),
            )
        return jsonify({"ok": True})

    def _build_ical_response() -> Response:
        with db() as conn:
            rows = conn.execute("SELECT * FROM events ORDER BY event_date ASC").fetchall()
            place_rows = conn.execute("SELECT name, address FROM places").fetchall()
        place_lookup = build_place_location_lookup(place_rows)
        ical = ["BEGIN:VCALENDAR", "VERSION:2.0", f"PRODID:{ical_escape(ICAL_PRODID)}", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", f"X-WR-CALNAME:{ical_escape(ICAL_CALNAME)}"]
        for r in rows:
            try:
                dt = datetime.strptime(r["event_date"], "%Y-%m-%d")
                end_day_raw = (r["end_date"] or r["event_date"] or "").strip()
                end_dt = datetime.strptime(end_day_raw, "%Y-%m-%d")
            except ValueError:
                continue
            st = r["start_time"]; et = r["end_time"]
            if st:
                start_str = dt.strftime("%Y%m%d") + "T" + st.replace(":", "") + "00"
                if et:
                    end_str = end_dt.strftime("%Y%m%d") + "T" + et.replace(":", "") + "00"
                elif end_day_raw > r["event_date"]:
                    end_str = (end_dt + timedelta(days=1)).strftime("%Y%m%d") + "T000000"
                else:
                    end_str = dt.strftime("%Y%m%d") + "T235900"
                t_params = ""
            else:
                start_str = dt.strftime("%Y%m%d"); end_str = (dt + timedelta(days=1)).strftime("%Y%m%d")
                t_params = ";VALUE=DATE"
            ical_location = resolve_event_ical_location(r["location"], place_lookup)
            ical.extend(
                [
                    "BEGIN:VEVENT",
                    f"UID:ev-{r['id']}@{ical_escape(ICAL_UID_DOMAIN)}",
                    f"DTSTAMP:{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}",
                    f"DTSTART{t_params}:{start_str}",
                    f"DTEND{t_params}:{end_str}",
                    f"SUMMARY:{ical_escape(r['title'])}",
                    f"LOCATION:{ical_escape(ical_location)}",
                    f"DESCRIPTION:{ical_escape(r['description'])}",
                    "END:VEVENT",
                ]
            )
        ical.append("END:VCALENDAR")
        return Response("\r\n".join(ical), mimetype="text/calendar")

    @app.route("/api/events/ical")
    def api_events_ical():
        return _build_ical_response()

    def _calendar_feed_token(conn) -> str:
        token = get_setting(conn, "calendar.feed_token")
        if not token:
            token = secrets.token_urlsafe(24)
            set_setting(conn, "calendar.feed_token", token)
        return token

    @app.route("/calendar-feed")
    def calendar_feed_public():
        # Outside /api so Traefik routes it to the API container, and consumed
        # by external calendar apps (no cookies) — so it can't use the session.
        # Gated by an unguessable per-band token instead of being wide open,
        # which used to leak every event and saved-place address to anyone who
        # knew the hostname. The token is handed to members via
        # /api/calendar/feed-url.
        with db() as conn:
            expected = _calendar_feed_token(conn)
        provided = (request.args.get("token") or "").strip()
        if not provided or not hmac.compare_digest(provided, expected):
            abort(401, description="a valid feed token is required")
        return _build_ical_response()

    @app.route("/api/calendar/feed-url", methods=["GET"])
    @limiter.limit("60 per minute")
    def api_calendar_feed_url():
        with db() as conn:
            token = _calendar_feed_token(conn)
        base = (RIFFBASE_PUBLIC_URL or request.url_root.rstrip("/")).rstrip("/")
        return jsonify({"url": f"{base}/calendar-feed?token={token}", "token": token})
    
    # --- API: TELEMETRY ---
    
    @app.route("/api/telemetry", methods=["POST"])
    @limiter.limit("40 per minute")
    def api_telemetry():
        data = request.get_json(silent=True) or {}
        event = optional_text_limited(data, "event", 64)
        if event not in {"pageview", "outbound_click"}:
            abort(400, description="'event' must be one of: pageview, outbound_click")
    
        with db() as conn:
            conn.execute(
                "INSERT INTO telemetry_events (event, path, referrer, target, client_ts, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (
                    event,
                    optional_text_limited(data, "path", 512),
                    optional_text_limited(data, "referrer", 1024),
                    optional_text_limited(data, "target", 64),
                    optional_text_limited(data, "ts", 64),
                    now_iso(),
                ),
            )
        return ("", 204)
    
    # --- API: MEMBERS ---

    @app.route("/api/members", methods=["GET", "POST"])
    @limiter.limit("120 per minute")
    def api_members():
        if request.method == "GET":
            with db() as conn:
                rows = conn.execute(
                    "SELECT id, email, alt_email, name, role, instrument, instruments_json, avatar_url, active, cf_user_id, source, last_seen_at, created_at, updated_at FROM band_members ORDER BY active DESC, role DESC, email ASC LIMIT 200"
                ).fetchall()
                alt_map = fetch_alt_emails_map(conn, [int(r["id"]) for r in rows])
                payload = []
                for r in rows:
                    item = dict(r)
                    alts = alt_map.get(int(item["id"]), [])
                    item["alt_emails"] = alts
                    item["alt_email"] = alts[0] if alts else None
                    parsed: list[str] = []
                    try:
                        raw_json = str(item.get("instruments_json") or "[]")
                        data = json.loads(raw_json)
                        if isinstance(data, list):
                            parsed = normalize_member_instruments(data)
                    except Exception:
                        parsed = []
                    if not parsed:
                        parsed = normalize_member_instruments(item.get("instrument"))
                    item["instruments"] = parsed
                    if parsed:
                        item["instrument"] = parsed[0]
                    payload.append(item)
                return jsonify(payload)
        require_admin_or_manager()
        data = request.get_json() or {}
        email = required_text_guarded(data, "email", 220).lower()
        name = optional_text_guarded(data, "name", 180)
        role = normalize_role(optional_text_guarded(data, "role", 20) or "member")
        actor = get_current_member()
        actor_is_admin = bool(actor) and str(actor["role"] or "").strip().lower() == "admin"
        # Only an admin can create/grant an admin — otherwise a manager could
        # upsert themselves (or anyone) straight to admin.
        if role == "admin" and not actor_is_admin:
            abort(403, description="only an admin can grant the admin role")
        instruments = normalize_member_instruments(data.get("instruments") if "instruments" in data else data.get("instrument"))
        if role not in {"member", "admin"}:
            instruments = []
        if "instrument" in data or "instruments" in data:
            require_own_or_admin_for_member_instrument(None)
        created, _, member_id = upsert_member(
            email=email,
            name=name,
            role=role,
            source="manual",
            active=1,
        )
        with db() as conn:
            conn.execute(
                "UPDATE band_members SET instrument = ?, instruments_json = ?, updated_at = ? WHERE email = ?",
                ((instruments[0] if instruments else None), json.dumps(instruments, ensure_ascii=True), now_iso(), email),
            )
        if created:
            try:
                send_member_invite_email(member_id, email)
            except Exception:
                logger.warning("could_not_send_member_invite_email", exc_info=True)
        return jsonify({"ok": True, "created": created}), 201 if created else 200

    @app.route("/api/members/<int:mid>/contributions", methods=["GET"])
    @limiter.limit("120 per minute")
    def api_member_contributions(mid: int):
        with db() as conn:
            row = conn.execute(
                "SELECT id, email, name, role, instrument, instruments_json, active FROM band_members WHERE id = ?",
                (mid,),
            ).fetchone()
            if not row or int(row["active"] or 0) != 1:
                abort(404)
            member = dict(row)
            parsed: list[str] = []
            try:
                data = json.loads(str(member.get("instruments_json") or "[]"))
                if isinstance(data, list):
                    parsed = normalize_member_instruments(data)
            except Exception:
                parsed = []
            if not parsed:
                parsed = normalize_member_instruments(member.get("instrument"))
            member["instruments"] = parsed
            return jsonify(list_member_song_contributions(conn, member))

    @app.route("/api/members/<int:mid>", methods=["PATCH", "DELETE"])
    @limiter.limit("120 per minute")
    def api_member_detail(mid: int):
        require_admin_or_manager()
        actor = get_current_member()
        actor_is_admin = bool(actor) and str(actor["role"] or "").strip().lower() == "admin"
        if request.method == "DELETE":
            with db() as conn:
                row = conn.execute("SELECT role, active FROM band_members WHERE id = ?", (mid,)).fetchone()
                if row is None:
                    abort(404)
                if str(row["role"] or "").strip().lower() == "admin" and not actor_is_admin:
                    abort(403, description="only an admin can remove an admin")
                if str(row["role"] or "") == "admin" and int(row["active"] or 0) == 1:
                    if count_active_admins(conn) <= 1:
                        abort(409, description="cannot delete the last active admin")
                cur = conn.execute("DELETE FROM band_members WHERE id = ?", (mid,))
                if cur.rowcount == 0:
                    abort(404)
            return jsonify({"ok": True})
        data = request.get_json() or {}
        old_role = "member"
        with db() as conn:
            row = conn.execute("SELECT email, role, active FROM band_members WHERE id = ?", (mid,)).fetchone()
            if row is None:
                abort(404)
            old_role = str(row["role"] or "member").strip().lower()
            old_active = int(row["active"] or 0)
        # Only an admin may touch an existing admin, grant the admin role, or
        # repoint a member's email (the email is the SSO identity). A manager
        # editing non-admins otherwise is fine.
        if old_role == "admin" and not actor_is_admin:
            abort(403, description="only an admin can modify an admin")
        if "email" in data and data["email"] is not None and not actor_is_admin:
            abort(403, description="only an admin can change a member's email")
        fields: list[str] = []
        values: list[object] = []
        next_role = old_role
        next_active = old_active
        if "name" in data:
            name = optional_text_guarded(data, "name", 180)
            fields.append("name = ?")
            values.append(name)
        if "role" in data:
            role = normalize_role(optional_text_guarded(data, "role", 20) or "member")
            if role == "admin" and not actor_is_admin:
                abort(403, description="only an admin can grant the admin role")
            fields.append("role = ?")
            values.append(role)
            next_role = role
            if next_role not in {"member", "admin"}:
                fields.append("instrument = ?")
                values.append(None)
                fields.append("instruments_json = ?")
                values.append("[]")
        if "instrument" in data or "instruments" in data:
            require_own_or_admin_for_member_instrument(mid)
            if next_role not in {"member", "admin"}:
                abort(400, description="instrument only applies to member/admin roles")
            instruments = normalize_member_instruments(data.get("instruments") if "instruments" in data else data.get("instrument"))
            fields.append("instrument = ?")
            values.append(instruments[0] if instruments else None)
            fields.append("instruments_json = ?")
            values.append(json.dumps(instruments, ensure_ascii=True))
        if "active" in data:
            next_active = 1 if bool(data.get("active")) else 0
            fields.append("active = ?")
            values.append(next_active)
        if "email" in data and data["email"] is not None:
            email = required_text_guarded(data, "email", 220).lower()
            fields.append("email = ?")
            values.append(email)
        alt_emails_updated = False
        if "alt_emails" in data:
            raw_list = data.get("alt_emails")
            if raw_list is not None and not isinstance(raw_list, list):
                abort(400, description="alt_emails must be an array")
            with db() as conn:
                replace_member_alt_emails(conn, mid, raw_list if isinstance(raw_list, list) else [])
            alt_emails_updated = True
        elif "alt_email" in data:
            alt = optional_text_guarded(data, "alt_email", 220)
            if alt:
                alt = validate_optional_email(alt.lower(), "alt_email")
            with db() as conn:
                replace_member_alt_emails(conn, mid, [alt] if alt else [])
            alt_emails_updated = True
        if not fields:
            return jsonify({"ok": True})
        # Protect last admin: cannot demote or deactivate if it would leave zero active admins
        losing_admin = (old_role == "admin" and old_active == 1) and (next_role != "admin" or next_active == 0)
        if losing_admin:
            with db() as conn:
                if count_active_admins(conn) <= 1:
                    abort(409, description="cannot demote or deactivate the last active admin")
        if next_active == 1 and old_active != 1:
            with db() as conn:
                from modules.entitlements import assert_can_add_active_member

                assert_can_add_active_member(conn, exclude_member_id=mid)
        fields.append("updated_at = ?")
        values.append(now_iso())
        values.append(mid)
        with db() as conn:
            cur = conn.execute(f"UPDATE band_members SET {', '.join(fields)} WHERE id = ?", values)
            if cur.rowcount == 0:
                abort(404)
        return jsonify({"ok": True})

    @app.route("/api/members/me", methods=["GET", "PATCH"])
    @limiter.limit("60 per minute")
    def api_member_me():
        # Deliberately looser than PATCH /api/members/<id> (admin/manager only):
        # editing your OWN name/avatar/alt-email is a different, lower-risk action
        # than an admin editing someone else — any active role can do it, including
        # viewer. Instrument is the one exception: it only applies to member/admin
        # roles at all (checked below), same rule as the admin-facing endpoint.
        member = get_current_member()
        if not member or int(member["active"] or 0) != 1:
            abort(401, description="authentication required")
        mid = int(member["id"])

        if request.method == "GET":
            with db() as conn:
                row = conn.execute(
                    "SELECT id, email, name, role, instrument, instruments_json, avatar_url, theme_preference FROM band_members WHERE id = ?",
                    (mid,),
                ).fetchone()
                alt_map = fetch_alt_emails_map(conn, [mid])
            parsed = normalize_member_instruments(json.loads(row["instruments_json"] or "[]"))
            return jsonify({
                "id": row["id"],
                "email": row["email"],
                "name": row["name"],
                "role": row["role"],
                "instrument": parsed[0] if parsed else None,
                "instruments": parsed,
                "avatar_url": row["avatar_url"],
                "theme_preference": row["theme_preference"],
                "alt_emails": alt_map.get(mid, []),
            })

        data = request.get_json(silent=True) or {}
        fields: list[str] = []
        values: list[object] = []
        if "name" in data:
            fields.append("name = ?")
            values.append(optional_text_guarded(data, "name", 180))
        if "instrument" in data or "instruments" in data:
            if str(member["role"] or "").strip().lower() not in {"member", "admin"}:
                abort(403, description="instrument only applies to member/admin roles")
            instruments = normalize_member_instruments(
                data.get("instruments") if "instruments" in data else data.get("instrument")
            )
            fields.append("instrument = ?")
            values.append(instruments[0] if instruments else None)
            fields.append("instruments_json = ?")
            values.append(json.dumps(instruments, ensure_ascii=True))
        if "avatar_url" in data:
            raw_avatar = optional_text(data, "avatar_url")
            avatar_value: str | None = None
            if raw_avatar:
                if raw_avatar.startswith("data:image/"):
                    if len(raw_avatar) > MAX_FAVICON_DATA_URL_CHARS:
                        abort(413, description="'avatar_url' exceeds allowed size")
                    ensure_data_url_size(raw_avatar, MAX_FAVICON_BYTES, "avatar_url")
                    avatar_value = raw_avatar
                elif raw_avatar.startswith("https://") or raw_avatar.startswith("http://"):
                    ensure_size(raw_avatar, 2000, "avatar_url")
                    avatar_value = raw_avatar
                else:
                    abort(400, description="'avatar_url' must be an image data-url or absolute URL")
            fields.append("avatar_url = ?")
            values.append(avatar_value)
        if "theme_preference" in data:
            raw_theme = data.get("theme_preference")
            if raw_theme is not None and raw_theme not in ("day", "night", "auto"):
                abort(400, description="'theme_preference' must be 'day', 'night', 'auto' or null")
            fields.append("theme_preference = ?")
            values.append(raw_theme)
        if "alt_emails" in data:
            raw_list = data.get("alt_emails")
            if raw_list is not None and not isinstance(raw_list, list):
                abort(400, description="alt_emails must be an array")
            with db() as conn:
                replace_member_alt_emails(conn, mid, raw_list if isinstance(raw_list, list) else [])
        if fields:
            fields.append("updated_at = ?")
            values.append(now_iso())
            values.append(mid)
            with db() as conn:
                conn.execute(f"UPDATE band_members SET {', '.join(fields)} WHERE id = ?", values)
        return jsonify({"ok": True})

    # --- API: INVITE CODE + JOIN REQUESTS ---
    # Self-serve alternative to an admin typing exact emails: share one
    # reusable code, anyone with it picks their own name/email/password/
    # instruments, and lands as a pending request until an admin approves
    # it — nobody becomes an active member without that approval step.

    @app.route("/api/invite-code", methods=["GET", "PATCH"])
    @limiter.limit("30 per minute")
    def api_invite_code():
        require_admin_or_manager()
        with db() as conn:
            if request.method == "PATCH":
                data = request.get_json(silent=True) or {}
                if "enabled" in data:
                    set_setting(conn, "invite.enabled", "1" if data.get("enabled") else "0")
            code = get_setting(conn, "invite.code")
            if not code:
                code = secrets.token_urlsafe(9)
                set_setting(conn, "invite.code", code)
            enabled = parse_setting_bool(get_setting(conn, "invite.enabled"), fallback=True)
        return jsonify({"code": code, "enabled": enabled})

    @app.route("/api/invite-code/regenerate", methods=["POST"])
    @limiter.limit("10 per minute")
    def api_invite_code_regenerate():
        require_admin_or_manager()
        code = secrets.token_urlsafe(9)
        with db() as conn:
            set_setting(conn, "invite.code", code)
        return jsonify({"code": code})

    @app.route("/api/join/<code>", methods=["GET"])
    @limiter.limit("30 per minute")
    def api_join_lookup(code: str):
        with db() as conn:
            stored = get_setting(conn, "invite.code")
            enabled = parse_setting_bool(get_setting(conn, "invite.enabled"), fallback=True)
        valid = bool(stored) and enabled and secrets.compare_digest(stored, code)
        return jsonify({"valid": valid, "band_name": RIFFBASE_BAND_NAME if valid else None})

    @app.route("/api/join/<code>", methods=["POST"])
    @limiter.limit("10 per minute")
    def api_join_submit(code: str):
        with db() as conn:
            stored = get_setting(conn, "invite.code")
            enabled = parse_setting_bool(get_setting(conn, "invite.enabled"), fallback=True)
        if not stored or not enabled or not secrets.compare_digest(stored, code):
            abort(404, description="invalid or disabled invite link")

        data = request.get_json(silent=True) or {}
        email = required_text_guarded(data, "email", 220).lower()
        name = optional_text_guarded(data, "name", 180)
        password = str(data.get("password") or "")
        if len(password) < 8:
            abort(400, description="password must be at least 8 characters")
        instruments = normalize_member_instruments(
            data.get("instruments") if "instruments" in data else data.get("instrument")
        )

        with db() as conn:
            existing_member = conn.execute("SELECT id FROM band_members WHERE email = ?", (email,)).fetchone()
            if existing_member:
                abort(409, description="this email is already a member")
            existing_request = conn.execute(
                "SELECT id FROM member_join_requests WHERE email = ? AND status = 'pending'", (email,)
            ).fetchone()
            if existing_request:
                abort(409, description="a request for this email is already pending")
            conn.execute(
                "INSERT INTO member_join_requests (email, name, password_hash, instruments_json, status, requested_at)"
                " VALUES (?, ?, ?, ?, 'pending', ?)",
                (email, name, generate_password_hash(password), json.dumps(instruments, ensure_ascii=True), now_iso()),
            )
        return jsonify({"ok": True}), 201

    @app.route("/api/join-requests", methods=["GET"])
    @limiter.limit("60 per minute")
    def api_join_requests():
        require_admin_or_manager()
        with db() as conn:
            rows = conn.execute(
                "SELECT id, email, name, instruments_json, status, requested_at FROM member_join_requests"
                " WHERE status = 'pending' ORDER BY requested_at ASC"
            ).fetchall()
        return jsonify(
            [
                {
                    "id": r["id"],
                    "email": r["email"],
                    "name": r["name"],
                    "instruments": normalize_member_instruments(json.loads(r["instruments_json"] or "[]")),
                    "requested_at": r["requested_at"],
                }
                for r in rows
            ]
        )

    @app.route("/api/join-requests/<int:rid>/approve", methods=["POST"])
    @limiter.limit("30 per minute")
    def api_join_request_approve(rid: int):
        require_admin_or_manager()
        with db() as conn:
            req = conn.execute(
                "SELECT * FROM member_join_requests WHERE id = ? AND status = 'pending'", (rid,)
            ).fetchone()
            if not req:
                abort(404)
            existing = conn.execute("SELECT id FROM band_members WHERE email = ?", (req["email"],)).fetchone()
        if existing:
            abort(409, description="this email is already a member")

        _, _, member_id = upsert_member(
            email=req["email"], name=req["name"], role="member", source="invite_code", active=1
        )
        instruments = normalize_member_instruments(json.loads(req["instruments_json"] or "[]"))
        with db() as conn:
            conn.execute(
                "UPDATE band_members SET password_hash = ?, instrument = ?, instruments_json = ?, updated_at = ? WHERE id = ?",
                (
                    req["password_hash"],
                    instruments[0] if instruments else None,
                    json.dumps(instruments, ensure_ascii=True),
                    now_iso(),
                    member_id,
                ),
            )
            conn.execute(
                "UPDATE member_join_requests SET status = 'approved', decided_at = ? WHERE id = ?",
                (now_iso(), rid),
            )
        return jsonify({"ok": True})

    @app.route("/api/join-requests/<int:rid>/reject", methods=["POST"])
    @limiter.limit("30 per minute")
    def api_join_request_reject(rid: int):
        require_admin_or_manager()
        with db() as conn:
            cur = conn.execute(
                "UPDATE member_join_requests SET status = 'rejected', decided_at = ? WHERE id = ? AND status = 'pending'",
                (now_iso(), rid),
            )
            if cur.rowcount == 0:
                abort(404)
        return jsonify({"ok": True})

    # --- API: FEEDBACK ---

    @app.route("/api/feedback", methods=["POST"])
    @limiter.limit("10 per hour")
    def api_feedback():
        member = get_current_member()
        if not member or int(member["active"] or 0) != 1:
            abort(403, description="active member required")
        data = request.get_json(silent=True) or {}
        message = required_text_guarded(data, "message", 4000)
        page_url = optional_text_guarded(data, "page_url", 500) or ""
        user_agent = (request.headers.get("User-Agent") or "")[:300]
        reporter = str(member["email"] or "")
        feedback_type = str(data.get("type") or "other").strip().lower()
        if feedback_type not in ("bug", "idea", "ui", "other"):
            feedback_type = "other"

        raw_images = data.get("images")
        images: list[tuple[str, bytes]] = []
        if isinstance(raw_images, list):
            for item in raw_images[:MAX_FEEDBACK_IMAGES]:
                data_url = str(item or "")
                ensure_data_url_size(data_url, MAX_FEEDBACK_IMAGE_DATA_URL_CHARS, "images[]")
                decoded = decode_data_url(data_url)
                if not decoded:
                    continue
                mime, raw = decoded
                if not mime.startswith("image/") or len(raw) > MAX_FEEDBACK_IMAGE_BYTES:
                    continue
                images.append((mime, raw))

        issue_url, image_urls = create_gitea_issue(message, reporter, page_url, user_agent, images, feedback_type)
        send_feedback_email(message, reporter, page_url, user_agent, image_urls, feedback_type)
        return jsonify({"ok": True, "issue_url": issue_url})

    # --- API: SETLISTS ---
    
    @app.route("/api/setlists", methods=["GET", "POST"])
    @limiter.limit("100 per minute")
    def api_setlists():
        if request.method == "GET":
            with db() as conn: return jsonify([dict(r) for r in conn.execute("SELECT * FROM setlists ORDER BY created_at DESC LIMIT 200").fetchall()])
        data = request.get_json() or {}
        title = required_text_guarded(data, "title", 180)
        with db() as conn:
            cur = conn.execute("INSERT INTO setlists (title, created_at) VALUES (?, ?)", (title, now_iso()))
            return jsonify({"id": cur.lastrowid}), 201
    
    @app.route("/api/setlists/<int:sid>", methods=["GET", "PATCH", "DELETE"])
    @limiter.limit("140 per minute")
    def api_setlist(sid: int):
        if request.method == "GET":
            with db() as conn:
                row = conn.execute("SELECT * FROM setlists WHERE id = ?", (sid,)).fetchone()
                if not row: abort(404)
                songs = conn.execute("SELECT s.id, s.title, s.duration_seconds, s.key_center, s.capo_position, s.tuning, s.keyboard_patch, s.vocal_notes, s.intro_count_in, ss.position, ss.outcome FROM songs s JOIN setlist_songs ss ON s.id = ss.song_id WHERE ss.setlist_id = ? ORDER BY ss.position ASC", (sid,)).fetchall()
                events = conn.execute("SELECT id, title, event_date FROM events WHERE setlist_id = ?", (sid,)).fetchall()
                d = dict(row); d["songs"] = [dict(s) for s in songs]; d["events"] = [dict(e) for e in events]
                return jsonify(d)
        if request.method == "DELETE":
            with db() as conn:
                cur = conn.execute("DELETE FROM setlists WHERE id = ?", (sid,))
                if cur.rowcount == 0:
                    abort(404)
            return jsonify({"ok": True})
        data = request.get_json() or {}
        with db() as conn:
            if "title" in data:
                conn.execute("UPDATE setlists SET title = ? WHERE id = ?", (required_text_guarded(data, "title", 180), sid))
            if "add_song" in data: conn.execute("INSERT OR IGNORE INTO setlist_songs (setlist_id, song_id, position) VALUES (?, ?, (SELECT COUNT(*) FROM setlist_songs WHERE setlist_id=?))", (sid, data["add_song"], sid))
            if "remove_song" in data: conn.execute("DELETE FROM setlist_songs WHERE setlist_id = ? AND song_id = ?", (sid, data["remove_song"]))
            if "song_order" in data:
                for idx, sid_song in enumerate(data["song_order"]): conn.execute("UPDATE setlist_songs SET position = ? WHERE setlist_id = ? AND song_id = ?", (idx, sid, sid_song))
            if "song_outcome" in data:
                entry = data["song_outcome"]
                song_id = entry.get("song_id")
                outcome = entry.get("outcome")
                if song_id and (outcome in ("played", "skipped", "partial") or outcome is None):
                    conn.execute("UPDATE setlist_songs SET outcome = ? WHERE setlist_id = ? AND song_id = ?", (outcome, sid, song_id))
        return jsonify({"ok": True})
    
    # --- API: SONGS ---
    
    @app.route("/api/songs", methods=["GET", "POST"])
    @limiter.limit("120 per minute")
    def api_songs():
        if request.method == "GET":
            with db() as conn:
                rows = conn.execute(
                    """
                    SELECT
                      s.*,
                      (SELECT image_url FROM song_images WHERE song_id = s.id AND is_primary = 1 LIMIT 1) AS primary_image,
                      (SELECT a.cover_url FROM albums a JOIN album_songs abs ON a.id = abs.album_id WHERE abs.song_id = s.id LIMIT 1) AS album_cover,
                      CASE
                        WHEN EXISTS (
                          SELECT 1 FROM song_musicxml m
                          WHERE m.song_id = s.id AND length(trim(COALESCE(m.musicxml, ''))) > 0
                        )
                        OR EXISTS (SELECT 1 FROM song_gp_file g WHERE g.song_id = s.id)
                        OR EXISTS (
                          SELECT 1
                          FROM song_arrangements sa
                          JOIN arrangement_tracks at ON at.arrangement_id = sa.id
                          JOIN arrangement_track_score sc ON sc.track_id = at.id
                          WHERE sa.song_id = s.id AND length(trim(COALESCE(sc.musicxml, ''))) > 0
                        )
                        THEN 1 ELSE 0
                      END AS has_score,
                      CASE
                        WHEN EXISTS (
                          SELECT 1
                          FROM song_arrangements sa
                          JOIN arrangement_tracks at ON at.arrangement_id = sa.id
                          LEFT JOIN arrangement_track_doc d ON d.track_id = at.id
                          LEFT JOIN arrangement_track_tab tb ON tb.track_id = at.id
                          WHERE sa.song_id = s.id
                            AND (d.track_id IS NOT NULL OR length(trim(COALESCE(tb.tab_text, ''))) > 0)
                        )
                        THEN 1 ELSE 0
                      END AS has_tab,
                      CASE
                        WHEN EXISTS (
                          SELECT 1 FROM song_recordings r
                          WHERE r.song_id = s.id
                            AND (
                              lower(COALESCE(r.recording_type, '')) = 'master'
                              OR lower(COALESCE(r.label, '')) LIKE '%master%'
                            )
                        )
                        THEN 1 ELSE 0
                      END AS has_master,
                      (
                        SELECT r.url
                        FROM song_recordings r
                        WHERE r.song_id = s.id
                          AND trim(COALESCE(r.url, '')) != ''
                        ORDER BY
                          COALESCE(r.is_preferred, 0) DESC,
                          CASE
                            WHEN lower(trim(COALESCE(r.recording_type, ''))) = 'master' THEN 0
                            ELSE 1
                          END,
                          r.id DESC
                        LIMIT 1
                      ) AS preview_audio_url
                    FROM songs s
                    WHERE COALESCE(s.archived, 0) = ?
                    ORDER BY s.title COLLATE NOCASE ASC
                    LIMIT 200
                    """,
                    (1 if request.args.get("archived") == "1" else 0,),
                ).fetchall()
                return jsonify([dict(r) for r in rows])
        data = request.get_json() or {}
        title = required_text_guarded(data, "title", 180)
        with db() as conn:
            advanced = read_advanced_settings(conn)
            naming = advanced.get("naming", {}) if isinstance(advanced, dict) else {}
            prefix = str((naming.get("song_title_prefix") if isinstance(naming, dict) else "") or "").strip()
            strict_duplicates = bool(naming.get("strict_duplicates")) if isinstance(naming, dict) else False
            slug_style = str((naming.get("slug_style") if isinstance(naming, dict) else "kebab") or "kebab").strip().lower()
            effective_title = f"{prefix}{title}" if prefix else title
            if strict_duplicates:
                duplicated = conn.execute(
                    "SELECT 1 FROM songs WHERE lower(title) = lower(?)",
                    (effective_title,),
                ).fetchone()
                if duplicated:
                    abort(409, description="song title already exists")
            slug_base = re.sub(r"[^a-z0-9]+", "-" if slug_style != "snake" else "_", effective_title.lower()).strip("-_")
            slug = f"{slug_base or 'song'}-{secrets.token_hex(2)}"
            cur = conn.execute("INSERT INTO songs (title, slug, created_at) VALUES (?, ?, ?)", (effective_title, slug, now_iso()))
            return jsonify({"id": cur.lastrowid}), 201
    
    @app.route("/api/songs/licensing-export.csv", methods=["GET"])
    @limiter.limit("30 per minute")
    def api_songs_licensing_export():
        if APP_RUNTIME != "saas":
            abort(404)
        with db() as conn:
            member = get_current_member()
            if member and member["role"] == "viewer":
                role_cfg = read_advanced_settings(conn).get("role_permissions", {})
                viewer_can_export = bool(role_cfg.get("viewer_can_export_licensing")) if isinstance(role_cfg, dict) else True
                if not viewer_can_export:
                    abort(403, description="viewer role cannot export licensing checklist")
            adv = read_advanced_settings(conn)
            licensing_cfg = adv.get("licensing", {}) if isinstance(adv, dict) else {}
            rows = conn.execute(
                """
                SELECT
                  s.id,
                  s.title,
                  s.slug,
                  s.song_type,
                  s.published,
                  s.published_at,
                  s.bpm,
                  s.duration_seconds,
                  s.key_center,
                  s.tuning,
                  s.created_at,
                  s.lyrics,
                  s.lyrics_finalized,
                  (SELECT COUNT(*) FROM song_recordings r WHERE r.song_id = s.id AND LOWER(COALESCE(r.recording_type, 'take')) = 'master') AS recordings_count,
                  (SELECT COUNT(*) FROM song_images i WHERE i.song_id = s.id) AS images_count,
                  (SELECT image_url FROM song_images i WHERE i.song_id = s.id AND i.is_primary = 1 LIMIT 1) AS primary_image,
                  (SELECT a.cover_url FROM albums a JOIN album_songs abs ON a.id = abs.album_id WHERE abs.song_id = s.id LIMIT 1) AS album_cover,
                  (SELECT 1 FROM song_musicxml m WHERE m.song_id = s.id AND m.musicxml != '' LIMIT 1) AS has_score
                FROM songs s
                ORDER BY s.title COLLATE NOCASE ASC
                """
            ).fetchall()
    
        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow(
            [
                "song_id",
                "title",
                "slug",
                "song_type",
                "published",
                "published_at",
                "bpm",
                "duration_seconds",
                "key_center",
                "tuning",
                "has_lyrics",
                "lyrics_finalized",
                "recordings_count",
                "has_cover_art",
                "has_score",
                "check_metadata_complete",
                "check_assets_complete",
                "check_ready_for_licensing",
                "checklist_missing_items",
                "licensing_rights_owner",
                "licensing_contact_email",
                "licensing_isrc",
                "licensing_iswc",
                "licensing_pro",
                "licensing_split_sheet_signed",
                "licensing_master_clearance",
                "licensing_notes",
            ]
        )
    
        for row in rows:
            has_lyrics = bool((row["lyrics"] or "").strip())
            lyrics_finalized = int(row["lyrics_finalized"] or 0) == 1
            has_recording = int(row["recordings_count"] or 0) > 0
            has_cover_art = bool((row["primary_image"] or "").strip() or (row["album_cover"] or "").strip())
            has_score = bool(row["has_score"])
            check_metadata_complete = bool((row["title"] or "").strip() and (row["song_type"] or "").strip())
            check_assets_complete = has_recording and has_cover_art and has_lyrics
    
            missing: list[str] = []
            if not has_lyrics:
                missing.append("lyrics")
            if not lyrics_finalized:
                missing.append("lyrics_finalized")
            if not has_recording:
                missing.append("audio_master")
            if not has_cover_art:
                missing.append("cover_art")
            if not has_score:
                missing.append("score_optional_recommended")
    
            check_ready_for_licensing = check_metadata_complete and check_assets_complete and lyrics_finalized
    
            writer.writerow(
                [
                    row["id"],
                    row["title"] or "",
                    row["slug"] or "",
                    row["song_type"] or "",
                    int(row["published"] or 0),
                    row["published_at"] or "",
                    row["bpm"] or "",
                    row["duration_seconds"] or "",
                    row["key_center"] or "",
                    row["tuning"] or "",
                    "yes" if has_lyrics else "no",
                    "yes" if lyrics_finalized else "no",
                    row["recordings_count"] or 0,
                    "yes" if has_cover_art else "no",
                    "yes" if has_score else "no",
                    "yes" if check_metadata_complete else "no",
                    "yes" if check_assets_complete else "no",
                    "yes" if check_ready_for_licensing else "no",
                    ",".join(missing),
                    str((licensing_cfg.get("rights_owner_default") if isinstance(licensing_cfg, dict) else "") or ""),
                    str((licensing_cfg.get("contact_email_default") if isinstance(licensing_cfg, dict) else "") or ""),
                    "",
                    "",
                    str((licensing_cfg.get("pro_default") if isinstance(licensing_cfg, dict) else "") or ""),
                    "",
                    "",
                    str((licensing_cfg.get("notes_default") if isinstance(licensing_cfg, dict) else "") or ""),
                ]
            )
    
        csv_payload = output.getvalue()
        output.close()
        timestamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        return Response(
            csv_payload,
            mimetype="text/csv",
            headers={
                "Content-Disposition": f'attachment; filename="songs_licensing_checklist_{timestamp}.csv"'
            },
        )
    
    @app.route("/api/songs/<int:sid>", methods=["GET", "PATCH", "DELETE"])
    @limiter.limit("180 per minute")
    def api_song(sid: int):
        if request.method == "GET":
            with db() as conn:
                row = conn.execute("SELECT * FROM songs WHERE id = ?", (sid,)).fetchone()
                if not row: abort(404)
                images = conn.execute("SELECT * FROM song_images WHERE song_id = ? ORDER BY is_primary DESC, id ASC", (sid,)).fetchall()
                recs = conn.execute("SELECT * FROM song_recordings WHERE song_id = ? ORDER BY created_at DESC", (sid,)).fetchall()
                has_score = conn.execute("SELECT 1 FROM song_musicxml WHERE song_id = ? AND musicxml != ''", (sid,)).fetchone() is not None
                has_gp_file = conn.execute("SELECT 1 FROM song_gp_file WHERE song_id = ?", (sid,)).fetchone() is not None
                has_tab = conn.execute(
                    "SELECT 1 FROM song_arrangements sa JOIN arrangement_tracks at ON at.arrangement_id = sa.id"
                    " LEFT JOIN arrangement_track_doc d ON d.track_id = at.id"
                    " LEFT JOIN arrangement_track_tab tb ON tb.track_id = at.id"
                    " WHERE sa.song_id = ? AND (d.track_id IS NOT NULL OR length(trim(COALESCE(tb.tab_text, ''))) > 0) LIMIT 1",
                    (sid,),
                ).fetchone() is not None
                arrangements = conn.execute(
                    "SELECT id, name, is_default, created_at, updated_at FROM song_arrangements WHERE song_id = ? ORDER BY is_default DESC, id ASC",
                    (sid,),
                ).fetchall()
                tone_rows = conn.execute(
                    "SELECT * FROM song_tone_assets WHERE song_id = ? ORDER BY instrument ASC, label ASC, id ASC",
                    (sid,),
                ).fetchall()
                d = dict(row)
                d["images"] = [dict(i) for i in images]
                d["recordings"] = [dict(r) for r in recs]
                d["tone_assets"] = [tone_row_public(dict(r)) for r in tone_rows]
                d["has_score"] = has_score
                d["has_gp_file"] = has_gp_file
                d["has_tab"] = has_tab
                d["arrangements"] = [dict(a) for a in arrangements]
                return jsonify(d)
        if request.method == "DELETE":
            with db() as conn:
                exists = conn.execute("SELECT 1 FROM songs WHERE id = ?", (sid,)).fetchone()
                if not exists:
                    abort(404)
                conn.execute("DELETE FROM songs WHERE id = ?", (sid,))
            return jsonify({"ok": True})
        data = request.get_json() or {}
        fields, values = [], []
        author = history_author_from_request()
        with db() as conn:
            exists = conn.execute("SELECT 1 FROM songs WHERE id = ?", (sid,)).fetchone()
            if not exists:
                abort(404)
        if "registration_authors" in data and "registration_authors_json" not in data:
            data["registration_authors_json"] = data.pop("registration_authors")
        for k in ["title", "published", "lyrics", "song_type", "lyrics_finalized", "gear_notes", "bpm", "duration_seconds", "key_center", "capo_position", "tuning", "keyboard_patch", "vocal_notes", "intro_count_in", "registration_genre", "archived"]:
            if k in data:
                if k == "title":
                    data[k] = required_text_guarded(data, "title", 180)
                if k == "lyrics" and data[k] is not None:
                    ensure_size(str(data[k]), MAX_TEXT_LONG, "lyrics")
                if k == "song_type" and data[k] is not None:
                    ensure_size(str(data[k]), 40, "song_type")
                if k == "gear_notes" and data[k] is not None:
                    ensure_size(str(data[k]), MAX_TEXT_LONG, "gear_notes")
                if k == "key_center" and data[k] is not None:
                    ensure_size(str(data[k]), 24, "key_center")
                if k == "tuning" and data[k] is not None:
                    ensure_size(str(data[k]), 80, "tuning")
                if k == "keyboard_patch" and data[k] is not None:
                    ensure_size(str(data[k]), 180, "keyboard_patch")
                if k == "vocal_notes" and data[k] is not None:
                    ensure_size(str(data[k]), MAX_TEXT_SHORT, "vocal_notes")
                if k == "duration_seconds":
                    data[k] = int(data[k]) if data[k] is not None else None
                if k == "capo_position":
                    data[k] = int(data[k]) if data[k] is not None else None
                if k == "intro_count_in":
                    data[k] = int(data[k]) if data[k] is not None else None
                if k == "registration_genre" and data[k] is not None:
                    ensure_size(str(data[k]), 80, "registration_genre")
                fields.append(f"{k} = ?")
                val = 1 if data[k] is True else 0 if data[k] is False else data[k]
                values.append(val)
                if k == "published" and val == 1: fields.append("published_at = ?"); values.append(datetime.now().strftime("%Y-%m-%d"))
        if "registration_authors_json" in data:
            try:
                authors_json = normalize_registration_authors_json(data["registration_authors_json"])
            except ValueError as exc:
                abort(400, description=str(exc))
            fields.append("registration_authors_json = ?")
            values.append(authors_json)
        if "lyrics" in data:
            with db() as conn:
                prev = conn.execute("SELECT lyrics FROM songs WHERE id = ?", (sid,)).fetchone()
                new_lyrics = data["lyrics"]
                if not prev or str(prev["lyrics"] or "") != str(new_lyrics or ""):
                    conn.execute(
                        "INSERT INTO song_lyrics_history (song_id, lyrics, author, created_at) VALUES (?, ?, ?, ?)",
                        (sid, new_lyrics, author, now_iso()),
                    )
        if fields:
            values.append(sid)
            with db() as conn: conn.execute(f"UPDATE songs SET {', '.join(fields)} WHERE id = ?", values)
        return jsonify({"ok": True})
    
    
    def _registration_package_response(sid: int):
        with db() as conn:
            member = get_current_member()
            if member and member["role"] == "viewer":
                role_cfg = read_advanced_settings(conn).get("role_permissions", {})
                viewer_can_export = bool(role_cfg.get("viewer_can_export_licensing")) if isinstance(role_cfg, dict) else True
                if not viewer_can_export:
                    abort(403, description="viewer role cannot export licensing checklist")
            adv = read_advanced_settings(conn)
            licensing_cfg = adv.get("licensing", {}) if isinstance(adv, dict) else {}
            song = conn.execute(
                """
                SELECT
                  id, title, slug, song_type, published, published_at, created_at, lyrics,
                  lyrics_finalized, bpm, duration_seconds, key_center, capo_position, tuning,
                  keyboard_patch, vocal_notes, intro_count_in, gear_notes,
                  registration_genre, registration_authors_json
                FROM songs
                WHERE id = ?
                """,
                (sid,),
            ).fetchone()
            if not song:
                abort(404)
            images = conn.execute(
                "SELECT id, image_url, is_primary, created_at FROM song_images WHERE song_id = ? ORDER BY is_primary DESC, id ASC",
                (sid,),
            ).fetchall()
            recordings = conn.execute(
                "SELECT id, label, url, recording_type, created_at FROM song_recordings WHERE song_id = ? ORDER BY created_at DESC",
                (sid,),
            ).fetchall()
            musicxml_row = conn.execute("SELECT musicxml FROM song_musicxml WHERE song_id = ?", (sid,)).fetchone()
            musicxml = (musicxml_row["musicxml"] if musicxml_row else "") or ""
            gp_row = conn.execute(
                "SELECT gp_data, filename FROM song_gp_file WHERE song_id = ?", (sid,)
            ).fetchone()

        payload, zip_filename = build_registration_zip(
            sid=sid,
            song=song,
            images=list(images),
            recordings=list(recordings),
            musicxml=musicxml,
            gp_row=gp_row,
            licensing_cfg=licensing_cfg if isinstance(licensing_cfg, dict) else {},
        )
        return Response(
            payload,
            mimetype="application/zip",
            headers={"Content-Disposition": f'attachment; filename="{zip_filename}"'},
        )

    @app.route("/api/songs/<int:sid>/registration-package.zip", methods=["GET"])
    @app.route("/api/songs/<int:sid>/legal-bundle.zip", methods=["GET"])
    @limiter.limit("20 per minute")
    def api_song_registration_package(sid: int):
        return _registration_package_response(sid)
    
    @app.route("/api/songs/<int:sid>/relations", methods=["GET"])
    @limiter.limit("120 per minute")
    def api_song_relations(sid: int):
        with db() as conn:
            song = conn.execute("SELECT id, title FROM songs WHERE id = ?", (sid,)).fetchone()
            if not song:
                abort(404)
            setlists = conn.execute(
                """
                SELECT st.id, st.title
                FROM setlists st
                JOIN setlist_songs ss ON ss.setlist_id = st.id
                WHERE ss.song_id = ?
                ORDER BY st.created_at DESC
                """,
                (sid,),
            ).fetchall()
            events = conn.execute(
                """
                SELECT e.id, e.title, e.event_date, e.setlist_id
                FROM events e
                JOIN setlist_songs ss ON ss.setlist_id = e.setlist_id
                WHERE ss.song_id = ?
                ORDER BY e.event_date DESC, e.id DESC
                """,
                (sid,),
            ).fetchall()
            albums = conn.execute(
                """
                SELECT a.id, a.title
                FROM albums a
                JOIN album_songs axs ON axs.album_id = a.id
                WHERE axs.song_id = ?
                ORDER BY a.created_at DESC
                """,
                (sid,),
            ).fetchall()
        return jsonify(
            {
                "song_id": sid,
                "counts": {
                    "setlists": len(setlists),
                    "events": len(events),
                    "albums": len(albums),
                },
                "setlists": [dict(r) for r in setlists],
                "events": [dict(r) for r in events],
                "albums": [dict(r) for r in albums],
            }
        )
    
    @app.route("/api/songs/<int:sid>/recordings", methods=["GET", "POST"])
    @limiter.limit("50 per minute")
    def api_recordings(sid: int):
        if request.method == "GET":
            with db() as conn: return jsonify([dict(r) for r in conn.execute("SELECT * FROM song_recordings WHERE song_id = ? ORDER BY created_at DESC", (sid,)).fetchall()])
        data = request.get_json(silent=True) or {}
        # Some clients/proxies can alter content-type casing/params; rely on files presence too.
        is_multipart = bool(request.files) or (
            request.content_type and "multipart/form-data" in request.content_type.lower()
        )
        if is_multipart:
            uploaded = request.files.get("file")
            if uploaded is None:
                abort(400, description="'file' is required")
            payload = uploaded.read() or b""
            if not payload:
                abort(400, description="empty audio upload")
            if len(payload) > MAX_AUDIO_UPLOAD_BYTES:
                abort(413, description="'file' exceeds allowed size")
            mime = (uploaded.mimetype or "").strip().lower()
            if not mime:
                mime = "audio/wav"
            if not (mime.startswith("audio/") or mime == "application/octet-stream"):
                abort(400, description="unsupported audio format")
            url = f"data:{mime};base64,{base64.b64encode(payload).decode('ascii')}"
            label = optional_text_guarded({"label": request.form.get("label")}, "label", 120) or "Toma"
            recording_type = normalize_recording_type(request.form.get("recording_type"))
        else:
            label = optional_text_guarded(data, "label", 120) or "Toma"
            url = required_audio_source_guarded(data, "url", MAX_AUDIO_DATA_URL_CHARS, MAX_AUDIO_BYTES)
            recording_type = normalize_recording_type(data.get("recording_type"))
        with db() as conn:
            try:
                conn.execute(
                    "INSERT INTO song_recordings (song_id, label, url, recording_type, created_at) VALUES (?, ?, ?, ?, ?)",
                    (sid, label, url, recording_type, now_iso()),
                )
            except sqlite3.OperationalError as exc:
                # Backward compatibility when app runs before DB migration adds recording_type.
                if "recording_type" in str(exc).lower():
                    conn.execute(
                        "INSERT INTO song_recordings (song_id, label, url, created_at) VALUES (?, ?, ?, ?)",
                        (sid, label, url, now_iso()),
                    )
                else:
                    raise
        return jsonify({"ok": True}), 201
    
    @app.route("/api/songs/<int:sid>/recordings/<int:rid>", methods=["PATCH"])
    @limiter.limit("100 per minute")
    def api_update_recording(sid: int, rid: int):
        data = request.get_json(silent=True) or {}
        fields: dict[str, object] = {}
        if "label" in data:
            label = optional_text_guarded(data, "label", 120)
            if not label:
                abort(400, description="'label' cannot be empty")
            fields["label"] = label
        if "section" in data:
            section = str(data.get("section") or "").strip().lower()
            fields["section"] = section or None
        if not fields:
            abort(400, description="nothing to update")
        with db() as conn:
            set_clause = ", ".join(f"{k} = ?" for k in fields)
            cur = conn.execute(
                f"UPDATE song_recordings SET {set_clause} WHERE id = ? AND song_id = ?",
                (*fields.values(), rid, sid),
            )
            if cur.rowcount == 0:
                abort(404)
        return jsonify({"ok": True})

    @app.route("/api/songs/<int:sid>/recordings/<int:rid>", methods=["DELETE"])
    @limiter.limit("100 per minute")
    def api_delete_recording(sid: int, rid: int):
        with db() as conn:
            cur = conn.execute("DELETE FROM song_recordings WHERE id = ? AND song_id = ?", (rid, sid))
            if cur.rowcount == 0:
                abort(404)
        return jsonify({"ok": True})

    @app.route("/api/songs/<int:sid>/tone-assets", methods=["GET", "POST"])
    @limiter.limit("60 per minute")
    def api_tone_assets(sid: int):
        with db() as conn:
            ensure_song_exists(conn, sid)
            if request.method == "GET":
                rows = conn.execute(
                    "SELECT * FROM song_tone_assets WHERE song_id = ? ORDER BY instrument ASC, label ASC, id ASC",
                    (sid,),
                ).fetchall()
                return jsonify([tone_row_public(dict(r)) for r in rows])
        data = request.get_json(silent=True) or {}
        is_multipart = bool(request.files) or (
            request.content_type and "multipart/form-data" in request.content_type.lower()
        )
        label = "Tone"
        instrument = "guitar"
        asset_kind = "ir"
        chain_json = "{}"
        sim_preset = None
        gain = 1.0
        notes = None
        source_device = None
        arrangement_id = None
        arrangement_track_id = None
        mime_type = None
        file_name = None
        url = ""
        if is_multipart:
            uploaded = request.files.get("file")
            if uploaded is None:
                abort(400, description="'file' is required")
            payload = uploaded.read() or b""
            if not payload:
                abort(400, description="empty tone upload")
            mime_type = (uploaded.mimetype or "audio/wav").strip().lower()
            file_name = optional_text_guarded({"file_name": uploaded.filename}, "file_name", 180)
            url = encode_upload_as_data_url(payload, mime_type)
            label = optional_text_guarded({"label": request.form.get("label")}, "label", 120) or (
                (file_name or "IR").rsplit(".", 1)[0][:120]
            )
            instrument = normalize_tone_instrument(request.form.get("instrument"))
            asset_kind = normalize_tone_asset_kind(request.form.get("asset_kind"))
            chain_json = normalize_chain_json(request.form.get("chain_json"))
            sim_preset = normalize_sim_preset(request.form.get("sim_preset"))
            gain = normalize_gain(request.form.get("gain"))
            notes = optional_text_guarded({"notes": request.form.get("notes")}, "notes", MAX_TEXT_SHORT)
            source_device = optional_text_guarded(
                {"source_device": request.form.get("source_device")}, "source_device", 120
            )
            raw_aid = request.form.get("arrangement_id")
            raw_tid = request.form.get("arrangement_track_id")
            arrangement_id = int(raw_aid) if raw_aid not in (None, "") else None
            arrangement_track_id = int(raw_tid) if raw_tid not in (None, "") else None
        else:
            label = required_text_guarded(data, "label", 120)
            instrument = normalize_tone_instrument(data.get("instrument"))
            asset_kind = normalize_tone_asset_kind(data.get("asset_kind"))
            chain_json = normalize_chain_json(data.get("chain_json") or data.get("chain"))
            sim_preset = normalize_sim_preset(data.get("sim_preset"))
            gain = normalize_gain(data.get("gain"))
            notes = optional_text_guarded(data, "notes", MAX_TEXT_SHORT)
            source_device = optional_text_guarded(data, "source_device", 120)
            arrangement_id = data.get("arrangement_id")
            arrangement_track_id = data.get("arrangement_track_id")
            if "url" in data:
                url = required_data_url_guarded(
                    data, "url", MAX_TONE_DATA_URL_CHARS, MAX_TONE_UPLOAD_BYTES
                )
                mime_type = optional_text_guarded(data, "mime_type", 80)
                file_name = optional_text_guarded(data, "file_name", 180)
            else:
                abort(400, description="url or multipart file required")
        ts = now_iso()
        with db() as conn:
            ensure_song_exists(conn, sid)
            if arrangement_id is not None:
                row = conn.execute(
                    "SELECT 1 FROM song_arrangements WHERE id = ? AND song_id = ?",
                    (arrangement_id, sid),
                ).fetchone()
                if not row:
                    abort(400, description="arrangement_id does not belong to song")
            cur = conn.execute(
                """
                INSERT INTO song_tone_assets (
                  song_id, arrangement_id, arrangement_track_id, label, instrument, asset_kind,
                  mime_type, file_name, url, chain_json, sim_preset, gain, notes, source_device,
                  created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    sid,
                    arrangement_id,
                    arrangement_track_id,
                    label,
                    instrument,
                    asset_kind,
                    mime_type,
                    file_name,
                    url,
                    chain_json,
                    sim_preset,
                    gain,
                    notes,
                    source_device,
                    ts,
                    ts,
                ),
            )
            asset_id = int(cur.lastrowid)
            row = conn.execute("SELECT * FROM song_tone_assets WHERE id = ?", (asset_id,)).fetchone()
        return jsonify(tone_row_public(dict(row))), 201

    @app.route("/api/songs/<int:sid>/tone-assets/<int:tid>", methods=["PATCH", "DELETE"])
    @limiter.limit("80 per minute")
    def api_tone_asset(sid: int, tid: int):
        if request.method == "DELETE":
            with db() as conn:
                cur = conn.execute(
                    "DELETE FROM song_tone_assets WHERE id = ? AND song_id = ?",
                    (tid, sid),
                )
                if cur.rowcount == 0:
                    abort(404)
            return jsonify({"ok": True})
        data = request.get_json(silent=True) or {}
        fields: list[str] = []
        values: list[object] = []
        for key, col in [
            ("label", "label"),
            ("instrument", "instrument"),
            ("asset_kind", "asset_kind"),
            ("sim_preset", "sim_preset"),
            ("notes", "notes"),
            ("source_device", "source_device"),
            ("arrangement_id", "arrangement_id"),
            ("arrangement_track_id", "arrangement_track_id"),
        ]:
            if key not in data:
                continue
            if key == "label":
                fields.append(f"{col} = ?")
                values.append(required_text_guarded(data, "label", 120))
            elif key == "instrument":
                fields.append(f"{col} = ?")
                values.append(normalize_tone_instrument(data.get("instrument")))
            elif key == "asset_kind":
                fields.append(f"{col} = ?")
                values.append(normalize_tone_asset_kind(data.get("asset_kind")))
            elif key == "sim_preset":
                fields.append(f"{col} = ?")
                values.append(normalize_sim_preset(data.get("sim_preset")))
            elif key in {"notes", "source_device"}:
                fields.append(f"{col} = ?")
                values.append(optional_text_guarded(data, key, 120 if key == "source_device" else MAX_TEXT_SHORT))
            else:
                raw = data.get(key)
                fields.append(f"{col} = ?")
                values.append(int(raw) if raw not in (None, "") else None)
        if "gain" in data:
            fields.append("gain = ?")
            values.append(normalize_gain(data.get("gain")))
        if "chain_json" in data or "chain" in data:
            fields.append("chain_json = ?")
            values.append(normalize_chain_json(data.get("chain_json") or data.get("chain")))
        if not fields:
            abort(400, description="no fields to update")
        fields.append("updated_at = ?")
        values.append(now_iso())
        values.extend([tid, sid])
        with db() as conn:
            cur = conn.execute(
                f"UPDATE song_tone_assets SET {', '.join(fields)} WHERE id = ? AND song_id = ?",
                values,
            )
            if cur.rowcount == 0:
                abort(404)
            row = conn.execute("SELECT * FROM song_tone_assets WHERE id = ?", (tid,)).fetchone()
        return jsonify(tone_row_public(dict(row)))

    @app.route("/api/songs/<int:sid>/tone-pack.zip", methods=["GET"])
    @limiter.limit("20 per minute")
    def api_tone_pack(sid: int):
        with db() as conn:
            ensure_song_exists(conn, sid)
            song = conn.execute("SELECT title FROM songs WHERE id = ?", (sid,)).fetchone()
            rows = conn.execute(
                "SELECT * FROM song_tone_assets WHERE song_id = ? ORDER BY id ASC",
                (sid,),
            ).fetchall()
        if not rows:
            abort(404, description="no tone assets for song")
        title = str(song["title"] if song else f"song-{sid}")
        payload = build_tone_pack_zip(title, [dict(r) for r in rows])
        safe = re.sub(r"[^\w\-]+", "-", title.lower()).strip("-") or f"song-{sid}"
        return Response(
            payload,
            mimetype="application/zip",
            headers={"Content-Disposition": f'attachment; filename="{safe}-tone-pack.zip"'},
        )
    
    @app.route("/api/songs/<int:sid>/images", methods=["POST"])
    @limiter.limit("35 per minute")
    def api_add_image(sid: int):
        image_url: str
        if request.content_type and request.content_type.startswith("multipart/form-data"):
            uploaded = request.files.get("file")
            if uploaded is None:
                abort(400, description="'file' is required")
            mime = (uploaded.mimetype or "").strip().lower()
            if mime not in {"image/jpeg", "image/png", "image/webp", "image/gif"}:
                abort(400, description="unsupported image format")
            payload = uploaded.read() or b""
            if not payload:
                abort(400, description="empty image payload")
            if len(payload) > MAX_IMAGE_BYTES:
                abort(413, description="'image_url' exceeds allowed size")
            image_url = f"data:{mime};base64,{base64.b64encode(payload).decode('ascii')}"
        else:
            data = request.get_json() or {}
            image_url = required_data_url_guarded(data, "image_url", MAX_IMAGE_DATA_URL_CHARS, MAX_IMAGE_BYTES)
        with db() as conn:
            exists = conn.execute("SELECT 1 FROM songs WHERE id = ?", (sid,)).fetchone()
            if not exists:
                abort(404)
            count = conn.execute("SELECT COUNT(*) FROM song_images WHERE song_id = ?", (sid,)).fetchone()[0]
            conn.execute("INSERT INTO song_images (song_id, image_url, is_primary, created_at) VALUES (?, ?, ?, ?)", (sid, image_url, 1 if count == 0 else 0, now_iso()))
        return jsonify({"ok": True}), 201
    
    @app.route("/api/songs/<int:sid>/images/<int:img_id>", methods=["PATCH", "DELETE"])
    @limiter.limit("100 per minute")
    def api_image_op(sid: int, img_id: int):
        with db() as conn:
            if request.method == "PATCH":
                conn.execute("UPDATE song_images SET is_primary = 0 WHERE song_id = ?", (sid,))
                cur = conn.execute("UPDATE song_images SET is_primary = 1 WHERE id = ? AND song_id = ?", (img_id, sid))
                if cur.rowcount == 0:
                    abort(404)
            else:
                cur = conn.execute("DELETE FROM song_images WHERE id = ? AND song_id = ?", (img_id, sid))
                if cur.rowcount == 0:
                    abort(404)
        return jsonify({"ok": True})
    
    @app.route("/api/albums", methods=["GET", "POST"])
    @limiter.limit("90 per minute")
    def api_albums():
        if request.method == "GET":
            with db() as conn: return jsonify([dict(r) for r in conn.execute("SELECT * FROM albums ORDER BY created_at DESC LIMIT 200").fetchall()])
        data = request.get_json() or {}
        with db() as conn:
            cur = conn.execute("INSERT INTO albums (title, created_at) VALUES (?, ?)", (required_text_guarded(data, "title", 180), now_iso()))
            return jsonify({"id": cur.lastrowid}), 201
    
    @app.route("/api/albums/<int:aid>", methods=["GET", "PATCH"])
    @limiter.limit("120 per minute")
    def api_album(aid: int):
        if request.method == "GET":
            with db() as conn:
                album = conn.execute("SELECT * FROM albums WHERE id = ?", (aid,)).fetchone()
                if not album: abort(404)
                songs = conn.execute("SELECT s.id, s.title, s.published, s.published_at, abs.position FROM songs s JOIN album_songs abs ON s.id = abs.song_id WHERE abs.album_id = ? ORDER BY abs.position ASC", (aid,)).fetchall()
                d = dict(album); d["songs"] = [dict(s) for s in songs]
                return jsonify(d)
        data = request.get_json() or {}
        with db() as conn:
            exists = conn.execute("SELECT 1 FROM albums WHERE id = ?", (aid,)).fetchone()
            if not exists:
                abort(404)
            if "cover_url" in data:
                cover = optional_text(data, "cover_url")
                if cover is not None:
                    ensure_data_url_size(cover, MAX_IMAGE_BYTES, "cover_url")
                conn.execute("UPDATE albums SET cover_url = ? WHERE id = ?", (cover, aid))
            if "album_type" in data:
                album_type = optional_text_guarded(data, "album_type", 32)
                conn.execute("UPDATE albums SET album_type = ? WHERE id = ?", (album_type, aid))
            if "published" in data:
                published = 1 if bool(data.get("published")) else 0
                if published == 1:
                    conn.execute("UPDATE albums SET published = 1, published_at = COALESCE(published_at, ?) WHERE id = ?", (now_iso()[:10], aid))
                else:
                    conn.execute("UPDATE albums SET published = 0, published_at = NULL WHERE id = ?", (aid,))
            if "add_song" in data:
                album_row = conn.execute("SELECT album_type FROM albums WHERE id = ?", (aid,)).fetchone()
                if album_row and album_row["album_type"] == "Single":
                    count = conn.execute("SELECT COUNT(*) FROM album_songs WHERE album_id = ?", (aid,)).fetchone()[0]
                    if count >= 1:
                        return jsonify({"error": "Singles can only contain 1 song"}), 400
                conn.execute("INSERT OR IGNORE INTO album_songs (album_id, song_id, position) VALUES (?, ?, (SELECT COUNT(*) FROM album_songs WHERE album_id=?))", (aid, data["add_song"], aid))
            if "remove_song" in data: conn.execute("DELETE FROM album_songs WHERE album_id = ? AND song_id = ?", (aid, data["remove_song"]))
            if "song_order" in data:
                for idx, sid_song in enumerate(data["song_order"]): conn.execute("UPDATE album_songs SET position = ? WHERE album_id = ? AND song_id = ?", (idx, aid, sid_song))
        return jsonify({"ok": True})
    
    @app.route("/api/songs/<int:sid>/history", methods=["GET"])
    @limiter.limit("120 per minute")
    def api_get_song_history(sid: int):
        with db() as conn:
            rows = conn.execute(
                "SELECT id, lyrics, author, created_at FROM song_lyrics_history WHERE song_id = ? ORDER BY id DESC LIMIT 50",
                (sid,),
            ).fetchall()
            out = []
            for row in rows:
                item = dict(row)
                item["author"] = resolve_history_author_display(conn, item.get("author"))
                out.append(item)
            return jsonify(out)

    @app.route("/api/songs/<int:sid>/arrangements", methods=["GET", "POST"])
    @limiter.limit("90 per minute")
    def api_song_arrangements(sid: int):
        if request.method == "GET":
            with db() as conn:
                ensure_song_exists(conn, sid)
                ensure_default_track(conn, sid)
                rows = conn.execute(
                    "SELECT * FROM song_arrangements WHERE song_id = ? ORDER BY is_default DESC, id ASC",
                    (sid,),
                ).fetchall()
                return jsonify([dict(r) for r in rows])
        data = request.get_json(silent=True) or {}
        name = required_text_guarded(data, "name", 120)
        make_default = bool(data.get("is_default"))
        with db() as conn:
            ensure_song_exists(conn, sid)
            ts = now_iso()
            if make_default:
                conn.execute("UPDATE song_arrangements SET is_default = 0 WHERE song_id = ?", (sid,))
            cur = conn.execute(
                "INSERT INTO song_arrangements (song_id, name, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
                (sid, name, 1 if make_default else 0, ts, ts),
            )
            aid = int(cur.lastrowid)
            if not make_default:
                default_row = conn.execute(
                    "SELECT 1 FROM song_arrangements WHERE song_id = ? AND is_default = 1",
                    (sid,),
                ).fetchone()
                if not default_row:
                    conn.execute("UPDATE song_arrangements SET is_default = 1 WHERE id = ?", (aid,))
            return jsonify({"id": aid}), 201

    @app.route("/api/arrangements/<int:aid>", methods=["GET", "PATCH", "DELETE"])
    @limiter.limit("90 per minute")
    def api_arrangement(aid: int):
        if request.method == "GET":
            with db() as conn:
                row = conn.execute("SELECT * FROM song_arrangements WHERE id = ?", (aid,)).fetchone()
                if not row:
                    abort(404)
                tracks = conn.execute(
                    "SELECT t.*, s.revision AS score_revision, tb.revision AS tab_revision, tb.tab_instrument, d.revision AS doc_revision FROM arrangement_tracks t LEFT JOIN arrangement_track_score s ON s.track_id = t.id LEFT JOIN arrangement_track_tab tb ON tb.track_id = t.id LEFT JOIN arrangement_track_doc d ON d.track_id = t.id WHERE t.arrangement_id = ? ORDER BY t.position ASC, t.id ASC",
                    (aid,),
                ).fetchall()
                payload = dict(row)
                payload["tracks"] = [dict(t) for t in tracks]
                return jsonify(payload)
        if request.method == "DELETE":
            with db() as conn:
                row = conn.execute("SELECT * FROM song_arrangements WHERE id = ?", (aid,)).fetchone()
                if not row:
                    abort(404)
                conn.execute("DELETE FROM song_arrangements WHERE id = ?", (aid,))
                replacement = conn.execute(
                    "SELECT id FROM song_arrangements WHERE song_id = ? ORDER BY id ASC LIMIT 1",
                    (row["song_id"],),
                ).fetchone()
                if replacement:
                    conn.execute(
                        "UPDATE song_arrangements SET is_default = 1, updated_at = ? WHERE id = ?",
                        (now_iso(), replacement["id"]),
                    )
            return jsonify({"ok": True})
        data = request.get_json(silent=True) or {}
        with db() as conn:
            row = conn.execute("SELECT * FROM song_arrangements WHERE id = ?", (aid,)).fetchone()
            if not row:
                abort(404)
            if "name" in data:
                conn.execute(
                    "UPDATE song_arrangements SET name = ?, updated_at = ? WHERE id = ?",
                    (required_text_guarded(data, "name", 120), now_iso(), aid),
                )
            if "is_default" in data:
                if bool(data.get("is_default")):
                    conn.execute("UPDATE song_arrangements SET is_default = 0 WHERE song_id = ?", (row["song_id"],))
                    conn.execute("UPDATE song_arrangements SET is_default = 1, updated_at = ? WHERE id = ?", (now_iso(), aid))
                else:
                    fallback = conn.execute(
                        "SELECT id FROM song_arrangements WHERE song_id = ? AND id != ? ORDER BY id ASC LIMIT 1",
                        (row["song_id"], aid),
                    ).fetchone()
                    if fallback:
                        conn.execute("UPDATE song_arrangements SET is_default = 0, updated_at = ? WHERE id = ?", (now_iso(), aid))
                        conn.execute("UPDATE song_arrangements SET is_default = 1, updated_at = ? WHERE id = ?", (now_iso(), fallback["id"]))
            updated = conn.execute("SELECT * FROM song_arrangements WHERE id = ?", (aid,)).fetchone()
            return jsonify(dict(updated))

    @app.route("/api/arrangements/<int:aid>/tracks", methods=["GET", "POST"])
    @limiter.limit("120 per minute")
    def api_arrangement_tracks(aid: int):
        if request.method == "GET":
            with db() as conn:
                row = conn.execute("SELECT * FROM song_arrangements WHERE id = ?", (aid,)).fetchone()
                if not row:
                    abort(404)
                tracks = conn.execute(
                    "SELECT t.*, s.revision AS score_revision, tb.revision AS tab_revision, tb.tab_instrument, d.revision AS doc_revision FROM arrangement_tracks t LEFT JOIN arrangement_track_score s ON s.track_id = t.id LEFT JOIN arrangement_track_tab tb ON tb.track_id = t.id LEFT JOIN arrangement_track_doc d ON d.track_id = t.id WHERE t.arrangement_id = ? ORDER BY t.position ASC, t.id ASC",
                    (aid,),
                ).fetchall()
                return jsonify([dict(t) for t in tracks])
        data = request.get_json(silent=True) or {}
        instrument = normalize_track_instrument(data.get("instrument"))
        display_name_raw = optional_text_guarded(data, "display_name", 120)
        with db() as conn:
            row = conn.execute("SELECT * FROM song_arrangements WHERE id = ?", (aid,)).fetchone()
            if not row:
                abort(404)
            slot_row = conn.execute(
                "SELECT COALESCE(MAX(slot_index), 0) AS mx FROM arrangement_tracks WHERE arrangement_id = ? AND instrument = ?",
                (aid, instrument),
            ).fetchone()
            slot_index = int(slot_row["mx"] or 0) + 1
            pos_row = conn.execute(
                "SELECT COALESCE(MAX(position), -1) AS mx FROM arrangement_tracks WHERE arrangement_id = ?",
                (aid,),
            ).fetchone()
            position = int(pos_row["mx"] or -1) + 1
            display_name = display_name_raw or f"{instrument.title()} {slot_index}"
            ts = now_iso()
            cur = conn.execute(
                "INSERT INTO arrangement_tracks (arrangement_id, instrument, slot_index, display_name, position, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)",
                (aid, instrument, slot_index, display_name, position, ts, ts),
            )
            tid = int(cur.lastrowid)
            conn.execute(
                "INSERT OR IGNORE INTO arrangement_track_score (track_id, musicxml, revision, updated_at) VALUES (?, '', 0, ?)",
                (tid, ts),
            )
            conn.execute(
                "INSERT OR IGNORE INTO arrangement_track_tab (track_id, tab_text, tab_instrument, sections_json, revision, updated_at) VALUES (?, '', ?, '{}', 0, ?)",
                (tid, instrument if instrument in {"guitar", "bass", "drums"} else "guitar", ts),
            )
            return jsonify({"id": tid}), 201

    @app.route("/api/arrangement-tracks/<int:tid>", methods=["PATCH", "DELETE"])
    @limiter.limit("120 per minute")
    def api_arrangement_track(tid: int):
        if request.method == "DELETE":
            with db() as conn:
                cur = conn.execute("DELETE FROM arrangement_tracks WHERE id = ?", (tid,))
                if cur.rowcount == 0:
                    abort(404)
            return jsonify({"ok": True})
        data = request.get_json(silent=True) or {}
        with db() as conn:
            row = conn.execute("SELECT * FROM arrangement_tracks WHERE id = ?", (tid,)).fetchone()
            if not row:
                abort(404)
            fields: list[str] = []
            values: list[object] = []
            if "display_name" in data:
                fields.append("display_name = ?")
                values.append(optional_text_guarded(data, "display_name", 120))
            if "enabled" in data:
                fields.append("enabled = ?")
                values.append(1 if bool(data.get("enabled")) else 0)
            if "position" in data:
                fields.append("position = ?")
                values.append(int(data.get("position") or 0))
            if "instrument" in data:
                fields.append("instrument = ?")
                values.append(normalize_track_instrument(data.get("instrument")))
            if "slot_index" in data:
                fields.append("slot_index = ?")
                values.append(max(1, int(data.get("slot_index") or 1)))
            if fields:
                fields.append("updated_at = ?")
                values.append(now_iso())
                values.append(tid)
                conn.execute(f"UPDATE arrangement_tracks SET {', '.join(fields)} WHERE id = ?", values)
            updated = conn.execute("SELECT * FROM arrangement_tracks WHERE id = ?", (tid,)).fetchone()
            return jsonify(dict(updated))

    @app.route("/api/arrangement-tracks/<int:tid>/musicxml", methods=["GET", "PUT"])
    @limiter.limit("70 per minute")
    def api_arrangement_track_musicxml(tid: int):
        if request.method == "GET":
            with db() as conn:
                row = conn.execute(
                    "SELECT musicxml, revision FROM arrangement_track_score WHERE track_id = ?",
                    (tid,),
                ).fetchone()
                if not row:
                    return ("", 204, {"X-Revision": "0"})
                if not (row["musicxml"] or "").strip():
                    return ("", 204, {"X-Revision": str(int(row["revision"] or 0))})
                return (
                    row["musicxml"],
                    200,
                    {
                        "Content-Type": "application/vnd.recordare.musicxml+xml",
                        # attachment: uploaded MusicXML is user content; without
                        # this a browser navigating straight to the URL could
                        # render an XHTML <script> in it on the tenant origin.
                        # The SPA fetches via XHR, so download disposition is fine.
                        "Content-Disposition": "attachment; filename=\"score.musicxml\"",
                        "X-Revision": str(int(row["revision"] or 0)),
                    },
                )
        raw = request.get_data(as_text=True) or ""
        ensure_size(raw, MAX_MUSICXML_BYTES, "musicxml")
        rev_raw = request.headers.get("X-Client-Revision")
        client_revision = int(rev_raw) if rev_raw and rev_raw.isdigit() else None
        with db() as conn:
            if not conn.execute("SELECT 1 FROM arrangement_tracks WHERE id = ?", (tid,)).fetchone():
                abort(404)
            revision, ok = upsert_track_score(conn, tid, raw, client_revision)
            if not ok:
                return jsonify({"error": "revision_conflict", "server_revision": revision}), 409
            patch_song_duration_from_track_score(conn, tid, raw)
        return ("", 204, {"X-Revision": str(revision)})

    @app.route("/api/arrangement-tracks/<int:tid>/tab", methods=["GET", "PUT"])
    @limiter.limit("90 per minute")
    def api_arrangement_track_tab(tid: int):
        if request.method == "GET":
            with db() as conn:
                row = conn.execute(
                    "SELECT tab_text, tab_instrument, sections_json, revision FROM arrangement_track_tab WHERE track_id = ?",
                    (tid,),
                ).fetchone()
                if not row:
                    return jsonify({"tab_text": "", "tab_instrument": "guitar", "sections_json": {}, "revision": 0})
                raw_sections = (row["sections_json"] or "{}").strip() or "{}"
                try:
                    parsed_sections = json.loads(raw_sections)
                except json.JSONDecodeError:
                    parsed_sections = {}
                if not isinstance(parsed_sections, dict):
                    parsed_sections = {}
                return jsonify(
                    {
                        "tab_text": row["tab_text"] or "",
                        "tab_instrument": row["tab_instrument"] or "guitar",
                        "sections_json": parsed_sections,
                        "revision": int(row["revision"] or 0),
                    }
                )
        data = request.get_json(silent=True) or {}
        tab_text = str(data.get("tab_text") or "")
        allow_empty_tab = bool(data.get("allow_empty_tab"))
        if not tab_text.strip() and not allow_empty_tab:
            abort(400, description="tab_text cannot be empty (set allow_empty_tab=true to clear intentionally)")
        ensure_size(tab_text, MAX_TEXT_LONG, "tab_text")
        tab_instrument = normalize_track_instrument(data.get("tab_instrument") or "guitar")
        sections_obj = data.get("sections_json") if isinstance(data.get("sections_json"), dict) else {}
        sections_json = json.dumps(sections_obj, ensure_ascii=True)
        ensure_size(sections_json, MAX_TEXT_LONG, "sections_json")
        rev_value = data.get("revision")
        client_revision = int(rev_value) if isinstance(rev_value, int) else None
        with db() as conn:
            if not conn.execute("SELECT 1 FROM arrangement_tracks WHERE id = ?", (tid,)).fetchone():
                abort(404)
            revision, ok = upsert_track_tab(conn, tid, tab_text, tab_instrument, sections_json, client_revision)
            if not ok:
                return jsonify({"error": "revision_conflict", "server_revision": revision}), 409
        return jsonify({"ok": True, "revision": revision})

    def ensure_track_exists(conn: sqlite3.Connection, tid: int) -> None:
        if not conn.execute("SELECT 1 FROM arrangement_tracks WHERE id = ?", (tid,)).fetchone():
            abort(404)

    def gp_doc_response(data: bytes, filename: str, revision: int | None = None):
        headers = {
            "Content-Type": "application/octet-stream",
            "Content-Disposition": score_docs.content_disposition(filename),
            "X-Content-Type-Options": "nosniff",
        }
        if revision is not None:
            headers["X-Revision"] = str(revision)
        return (bytes(data), 200, headers)

    @app.route("/api/arrangement-tracks/<int:tid>/doc", methods=["GET", "PUT"])
    @limiter.limit("90 per minute")
    def api_arrangement_track_doc(tid: int):
        """Guitar Pro 7 document (alphaTab Score) for one arrangement track."""
        if request.method == "GET":
            with db() as conn:
                ensure_track_exists(conn, tid)
                row = score_docs.get_doc(conn, tid)
            if not row:
                return ("", 204, {"X-Revision": "0"})
            return gp_doc_response(row["gp_data"], "track.gp", int(row["revision"] or 0))
        require_active_non_viewer()
        raw = request.get_data() or b""
        if len(raw) > score_docs.MAX_GP_BYTES:
            abort(413, description=f"document exceeds {score_docs.MAX_GP_BYTES // (1024 * 1024)} MB limit")
        if not score_docs.is_gp7_bytes(raw):
            abort(400, description="document must be a Guitar Pro 7 (.gp) file")
        rev_raw = request.headers.get("X-Client-Revision")
        client_revision = int(rev_raw) if rev_raw and rev_raw.isdigit() else None
        # Clients URL-encode the label: HTTP header values are latin-1 only.
        label = score_docs.normalize_label(unquote(request.headers.get("X-Version-Label") or ""))
        duration = score_docs.parse_duration_header(request.headers.get("X-Duration-Seconds"))
        author = history_author_from_request()
        with db() as conn:
            ensure_track_exists(conn, tid)
            revision, ok = score_docs.upsert_doc(conn, tid, raw, client_revision, author, label)
            if not ok:
                return jsonify({"error": "revision_conflict", "server_revision": revision}), 409
            if duration:
                score_docs.patch_song_duration_for_track(conn, tid, duration)
        return ("", 204, {"X-Revision": str(revision)})

    @app.route("/api/arrangement-tracks/<int:tid>/doc/history", methods=["GET"])
    @limiter.limit("60 per minute")
    def api_arrangement_track_doc_history(tid: int):
        with db() as conn:
            ensure_track_exists(conn, tid)
            return jsonify(score_docs.list_history(conn, tid))

    @app.route("/api/arrangement-tracks/<int:tid>/doc/history/<int:hid>", methods=["GET", "PATCH"])
    @limiter.limit("60 per minute")
    def api_arrangement_track_doc_history_entry(tid: int, hid: int):
        if request.method == "PATCH":
            require_active_non_viewer()
            data = request.get_json(silent=True) or {}
            label = score_docs.normalize_label(data.get("label"))
            with db() as conn:
                ensure_track_exists(conn, tid)
                if not score_docs.label_history_entry(conn, tid, hid, label):
                    abort(404)
            return jsonify({"ok": True, "label": label})
        with db() as conn:
            ensure_track_exists(conn, tid)
            row = score_docs.get_history_entry(conn, tid, hid)
        if not row:
            abort(404)
        return gp_doc_response(row["gp_data"], f"track-v{int(row['revision'] or 0)}.gp")

    @app.route("/api/arrangement-tracks/<int:tid>/doc/history/<int:hid>/restore", methods=["POST"])
    @limiter.limit("30 per minute")
    def api_arrangement_track_doc_restore(tid: int, hid: int):
        """Restore = save the old blob as a new revision (history is never rewritten)."""
        require_active_non_viewer()
        data = request.get_json(silent=True) or {}
        rev_value = data.get("revision")
        client_revision = int(rev_value) if isinstance(rev_value, int) else None
        author = history_author_from_request()
        with db() as conn:
            ensure_track_exists(conn, tid)
            row = score_docs.get_history_entry(conn, tid, hid)
            if not row:
                abort(404)
            revision, ok = score_docs.upsert_doc(conn, tid, bytes(row["gp_data"]), client_revision, author)
            if not ok:
                return jsonify({"error": "revision_conflict", "server_revision": revision}), 409
        return jsonify({"ok": True, "revision": revision})

    @app.route("/api/arrangement-tracks/<int:tid>/sync", methods=["POST"])
    @limiter.limit("90 per minute")
    def api_arrangement_track_sync(tid: int):
        data = request.get_json(silent=True) or {}
        direction = str(data.get("direction") or "").strip().lower()
        if direction not in {"score_to_tab", "tab_to_score"}:
            abort(400, description="direction must be score_to_tab|tab_to_score")
        with db() as conn:
            if not conn.execute("SELECT 1 FROM arrangement_tracks WHERE id = ?", (tid,)).fetchone():
                abort(404)
            score_row = conn.execute(
                "SELECT musicxml, revision FROM arrangement_track_score WHERE track_id = ?",
                (tid,),
            ).fetchone()
            tab_row = conn.execute(
                "SELECT tab_text, tab_instrument, revision FROM arrangement_track_tab WHERE track_id = ?",
                (tid,),
            ).fetchone()
            if direction == "score_to_tab":
                # Conversion is currently client-driven. Server stores provided projection.
                tab_text = str(data.get("tab_text") or "")
                allow_empty_tab = bool(data.get("allow_empty_tab"))
                if not tab_text.strip() and not allow_empty_tab:
                    abort(400, description="tab_text cannot be empty (set allow_empty_tab=true to clear intentionally)")
                tab_instrument = normalize_track_instrument(data.get("tab_instrument") or "guitar")
                ensure_size(tab_text, MAX_TEXT_LONG, "tab_text")
                client_tab_revision = data.get("tab_revision")
                r, ok = upsert_track_tab(
                    conn,
                    tid,
                    tab_text,
                    tab_instrument,
                    json.dumps(data.get("sections_json") if isinstance(data.get("sections_json"), dict) else {}, ensure_ascii=True),
                    int(client_tab_revision) if isinstance(client_tab_revision, int) else None,
                )
                if not ok:
                    return jsonify({"error": "revision_conflict", "server_revision": r, "target": "tab"}), 409
                return jsonify({"ok": True, "tab_revision": r})
            musicxml = str(data.get("musicxml") or "")
            ensure_size(musicxml, MAX_MUSICXML_BYTES, "musicxml")
            client_score_revision = data.get("score_revision")
            r, ok = upsert_track_score(
                conn,
                tid,
                musicxml,
                int(client_score_revision) if isinstance(client_score_revision, int) else None,
            )
            if not ok:
                return jsonify({"error": "revision_conflict", "server_revision": r, "target": "score"}), 409
            return jsonify({"ok": True, "score_revision": r, "tab_revision": int(tab_row["revision"] or 0) if tab_row else 0, "score_snapshot_revision": int(score_row["revision"] or 0) if score_row else 0})
    
    @app.route("/api/songs/<int:sid>/musicxml", methods=["GET", "PUT"])
    @limiter.limit("45 per minute")
    def api_musicxml(sid: int):
        if request.method == "GET":
            with db() as conn:
                ensure_song_exists(conn, sid)
                default_track = ensure_default_track(conn, sid)
                track_row = conn.execute(
                    "SELECT musicxml FROM arrangement_track_score WHERE track_id = ?",
                    (default_track["id"],),
                ).fetchone()
                if track_row and (track_row["musicxml"] or "").strip():
                    return (
                        track_row["musicxml"],
                        200,
                        {"Content-Type": "application/vnd.recordare.musicxml+xml",
                         "Content-Disposition": "attachment; filename=\"score.musicxml\""},
                    )
                row = conn.execute("SELECT musicxml FROM song_musicxml WHERE song_id = ?", (sid,)).fetchone()
                return (row["musicxml"], 200, {"Content-Type": "application/vnd.recordare.musicxml+xml", "Content-Disposition": "attachment; filename=\"score.musicxml\""}) if row and row["musicxml"] else ("", 204)
        raw = request.get_data(as_text=True) or ""
        ensure_size(raw, MAX_MUSICXML_BYTES, "musicxml")
        with db() as conn:
            ensure_song_exists(conn, sid)
            conn.execute(
                "INSERT INTO song_musicxml (song_id, musicxml, updated_at) VALUES (?, ?, ?) ON CONFLICT(song_id) DO UPDATE SET musicxml=excluded.musicxml, updated_at=excluded.updated_at",
                (sid, raw, now_iso()),
            )
            default_track = ensure_default_track(conn, sid)
            upsert_track_score(conn, int(default_track["id"]), raw, None)
        return ("", 204)

    MAX_GP_BYTES = score_docs.MAX_GP_BYTES

    @app.route("/api/songs/<int:sid>/gpfile", methods=["GET", "PUT", "DELETE"])
    @limiter.limit("30 per minute")
    def api_gp_file(sid: int):
        if request.method == "GET":
            with db() as conn:
                ensure_song_exists(conn, sid)
                row = conn.execute(
                    "SELECT gp_data, filename FROM song_gp_file WHERE song_id = ?", (sid,)
                ).fetchone()
            if not row:
                return ("", 204)
            return gp_doc_response(row["gp_data"], row["filename"] or "score.gp")
        if request.method == "DELETE":
            require_active_non_viewer()
            with db() as conn:
                ensure_song_exists(conn, sid)
                conn.execute("DELETE FROM song_gp_file WHERE song_id = ?", (sid,))
            return ("", 204)
        # PUT
        require_active_non_viewer()
        raw = request.get_data()
        if len(raw) > MAX_GP_BYTES:
            abort(413, description=f"GP file exceeds {MAX_GP_BYTES // (1024*1024)} MB limit")
        if len(raw) == 0:
            abort(400, description="empty GP file")
        if not score_docs.is_tab_exchange_bytes(raw):
            abort(400, description="unsupported tab file (expected Guitar Pro, PowerTab or compressed MusicXML)")
        filename = score_docs.safe_download_filename(request.headers.get("X-Filename") or "score.gp")
        with db() as conn:
            ensure_song_exists(conn, sid)
            conn.execute(
                "INSERT INTO song_gp_file (song_id, gp_data, filename, size_bytes, updated_at)"
                " VALUES (?, ?, ?, ?, ?)"
                " ON CONFLICT(song_id) DO UPDATE SET"
                "   gp_data=excluded.gp_data, filename=excluded.filename,"
                "   size_bytes=excluded.size_bytes, updated_at=excluded.updated_at",
                (sid, raw, filename, len(raw), now_iso()),
            )
        return ("", 204)

    @app.route("/api/transcription/jobs", methods=["POST"])
    @limiter.limit("8 per minute")
    def api_transcription_job_create():
        """
        Multipart ``file`` plus optional ``song_id`` and ``apply`` (truthy string).
        Returns ``201`` with ``id``; poll ``GET /api/transcription/jobs/<id>`` for ``percent``/``stage``/result.
        """
        if not try_acquire_job_slot():
            abort(429, description="Too many transcription jobs are running. Try again in a moment.")
        uploaded = request.files.get("file")
        if uploaded is None or not (uploaded.filename or "").strip():
            release_job_slot()
            abort(400, description="'file' is required")
        raw = uploaded.read() or b""
        if len(raw) > MAX_TRANSCRIPTION_UPLOAD_BYTES:
            release_job_slot()
            abort(413, description="audio file exceeds transcription upload limit")
        song_id: int | None = None
        raw_sid = (request.form.get("song_id") or "").strip()
        if raw_sid:
            try:
                song_id = int(raw_sid)
            except ValueError:
                release_job_slot()
                abort(400, description="invalid song_id")
            if song_id <= 0:
                release_job_slot()
                abort(400, description="invalid song_id")
            with db() as conn:
                if not conn.execute("SELECT 1 FROM songs WHERE id = ?", (song_id,)).fetchone():
                    release_job_slot()
                    abort(404)
        apply = (request.form.get("apply") or "").strip().lower() in ("1", "true", "yes", "on")
        apply_flag = bool(apply and song_id is not None)
        try:
            jid = enqueue_transcription_job(
                raw,
                filename=uploaded.filename or "audio.wav",
                song_id=song_id,
                apply=apply_flag,
            )
        except Exception:
            release_job_slot()
            raise
        return jsonify({"id": jid, "poll": f"/api/transcription/jobs/{jid}"}), 201

    @app.route("/api/transcription/jobs/<job_id>", methods=["GET"])
    @limiter.limit("120 per minute")
    def api_transcription_job_get(job_id: str):
        data = get_job_json(job_id)
        if not data:
            abort(404)
        return jsonify(data)

    @app.route("/api/transcription/history", methods=["GET"])
    @limiter.limit("60 per minute")
    def api_transcription_history_list():
        raw_lim = (request.args.get("limit") or "40").strip()
        try:
            n = int(raw_lim)
        except ValueError:
            n = 40
        n = max(1, min(100, n))
        with db() as conn:
            rows = conn.execute(
                """
                SELECT h.id, h.external_id, h.created_at, h.finished_at, h.filename, h.status,
                       h.song_id, h.saved_to_song, h.error_message, h.meta_json,
                       s.title AS song_title
                FROM transcription_history h
                LEFT JOIN songs s ON s.id = h.song_id
                ORDER BY h.id DESC
                LIMIT ?
                """,
                (n,),
            ).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            mj = d.pop("meta_json", "{}") or "{}"
            try:
                d["meta"] = json.loads(mj)
            except json.JSONDecodeError:
                d["meta"] = {}
            out.append(d)
        return jsonify(out)

    @app.route("/api/transcription/history/<int:hid>/musicxml", methods=["GET"])
    @limiter.limit("60 per minute")
    def api_transcription_history_musicxml(hid: int):
        with db() as conn:
            row = conn.execute(
                "SELECT musicxml FROM transcription_history WHERE id = ? AND status = 'done'",
                (hid,),
            ).fetchone()
        if not row or not (row["musicxml"] or "").strip():
            abort(404)
        return Response(row["musicxml"], 200, {"Content-Type": "application/vnd.recordare.musicxml+xml", "Content-Disposition": "attachment; filename=\"score.musicxml\""})

    @app.route("/api/transcription/from-file", methods=["POST"])
    @limiter.limit("8 per minute")
    def api_transcription_from_file():
        """Multipart ``file`` only: WAV/MP3/… or MIDI → MusicXML (no song row required)."""
        uploaded = request.files.get("file")
        if uploaded is None or not (uploaded.filename or "").strip():
            abort(400, description="'file' is required")
        raw = uploaded.read() or b""
        if len(raw) > MAX_TRANSCRIPTION_UPLOAD_BYTES:
            abort(413, description="audio file exceeds transcription upload limit")
        try:
            xml_text, meta = transcribe_audio_to_musicxml(raw, filename=uploaded.filename or "audio.wav")
        except ValueError as exc:
            abort(400, description=str(exc))
        except RuntimeError as exc:
            logger.warning("transcription_unavailable", extra={"error": str(exc)})
            abort(503, description=str(exc))
        ensure_size(xml_text, MAX_MUSICXML_BYTES, "musicxml")
        return jsonify({"ok": True, "musicxml": xml_text, "meta": meta, "saved": False})

    @app.route("/api/milestones", methods=["GET", "POST"])
    @limiter.limit("60 per minute")
    def api_milestones():
        with db() as conn:
            if request.method == "GET":
                return jsonify(list_timeline_events(conn))
            require_admin_or_bootstrap_settings()
            data = request.get_json(force=True) or {}
            title = required_text_guarded(data, "title", 180)
            date  = required_text_guarded(data, "date", 20)
            desc  = optional_text_guarded(data, "description", 1000) or ""
            now   = now_iso()
            cur = conn.execute(
                "INSERT INTO band_milestones (date, title, description, created_at, updated_at) VALUES (?,?,?,?,?)",
                (date, title, desc, now, now),
            )
            conn.commit()
            return jsonify({"id": cur.lastrowid, "date": date, "title": title, "description": desc}), 201

    @app.route("/api/milestones/<int:mid>", methods=["PATCH", "DELETE"])
    @limiter.limit("60 per minute")
    def api_milestone_detail(mid: int):
        require_admin_or_bootstrap_settings()
        if mid < 0:
            abort(400, description="automatic timeline entries cannot be edited or deleted")
        with db() as conn:
            if request.method == "DELETE":
                conn.execute("DELETE FROM band_milestones WHERE id = ?", (mid,))
                conn.commit()
                return jsonify({"ok": True})
            data = request.get_json(force=True) or {}
            fields: list[str] = []
            values: list[object] = []
            if "title" in data:
                fields.append("title = ?"); values.append(required_text_guarded(data, "title", 180))
            if "date" in data:
                fields.append("date = ?"); values.append(required_text_guarded(data, "date", 20))
            if "description" in data:
                fields.append("description = ?"); values.append(optional_text_guarded(data, "description", 1000) or "")
            if fields:
                fields.append("updated_at = ?"); values.append(now_iso())
                values.append(mid)
                conn.execute(f"UPDATE band_milestones SET {', '.join(fields)} WHERE id = ?", values)
                conn.commit()
            return jsonify({"ok": True})

    @app.route("/api/songs/<int:sid>/transcribe-audio", methods=["POST"])
    @limiter.limit("8 per minute")
    def api_song_transcribe_audio(sid: int):
        """Multipart ``file``: WAV/MP3/… → MusicXML (Basic Pitch); ``.mid``/``.midi`` → MusicXML (music21). ``?apply=1`` saves."""
        uploaded = request.files.get("file")
        if uploaded is None or not (uploaded.filename or "").strip():
            abort(400, description="'file' is required")
        raw = uploaded.read() or b""
        if len(raw) > MAX_TRANSCRIPTION_UPLOAD_BYTES:
            abort(413, description="audio file exceeds transcription upload limit")
        with db() as conn:
            if not conn.execute("SELECT 1 FROM songs WHERE id = ?", (sid,)).fetchone():
                abort(404)
        try:
            xml_text, meta = transcribe_audio_to_musicxml(raw, filename=uploaded.filename or "audio.wav")
        except ValueError as exc:
            abort(400, description=str(exc))
        except RuntimeError as exc:
            logger.warning("transcription_unavailable", extra={"error": str(exc)})
            abort(503, description=str(exc))
        ensure_size(xml_text, MAX_MUSICXML_BYTES, "musicxml")
        saved = (request.args.get("apply") or "").strip() == "1"
        if saved:
            with db() as conn:
                conn.execute(
                    "INSERT INTO song_musicxml (song_id, musicxml, updated_at) VALUES (?, ?, ?) "
                    "ON CONFLICT(song_id) DO UPDATE SET musicxml=excluded.musicxml, updated_at=excluded.updated_at",
                    (sid, xml_text, now_iso()),
                )
        return jsonify({"ok": True, "musicxml": xml_text, "meta": meta, "saved": saved})

