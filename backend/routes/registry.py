"""HTTP route handlers for the Studio API (wired in `app.py`)."""
from __future__ import annotations

import base64
import csv
import io
import json
import logging
import re
import secrets
import sqlite3
import zipfile
from datetime import datetime, timedelta, timezone

from flask import Flask, Response, abort, jsonify, request
from flask_limiter import Limiter

from modules.auth import (
    get_current_member,
    is_grant_active_now,
    normalize_role,
    require_active_non_viewer,
    require_admin_or_bootstrap_settings,
    require_saas_pro_grants_operator,
    settings_acl_for_request,
    upsert_member,
    validate_band_key,
    validate_optional_email,
)
from modules.cf_sync import (
    access_user_display_name,
    access_user_email_from_row,
    create_cloudflare_access_user,
    ensure_cloudflare_access_policy_allows_email,
    fetch_cloudflare_access_users,
    probe_cloudflare_zero_trust_diagnostics,
    remove_email_from_cloudflare_access_policy,
    verify_cloudflare_access_user_visible_via_api,
)
from modules.constants import (
    APP_RUNTIME,
    BILLING_ENABLED,
    CF_ACCESS_ACCOUNT_ID,
    CF_ACCESS_API_TOKEN,
    CF_ACCESS_HEALTH_PROBE,
    DB_PATH,
    ICAL_CALNAME,
    ICAL_PRODID,
    ICAL_UID_DOMAIN,
    MAX_AUDIO_BYTES,
    MAX_AUDIO_DATA_URL_CHARS,
    MAX_AUDIO_UPLOAD_BYTES,
    MAX_FAVICON_BYTES,
    MAX_FAVICON_DATA_URL_CHARS,
    MAX_IMAGE_BYTES,
    MAX_IMAGE_DATA_URL_CHARS,
    MAX_MUSICXML_BYTES,
    MAX_TRANSCRIPTION_UPLOAD_BYTES,
    MAX_TEXT_LONG,
    MAX_TEXT_SHORT,
    MULTITENANCY_ENABLED,
    SAAS_PORTAL_ENABLED,
    STUDIO_BAND_NAME,
)
from modules.audio_to_musicxml import transcribe_audio_to_musicxml
from modules.transcription_jobs import (
    enqueue_transcription_job,
    get_job_json,
    release_job_slot,
    try_acquire_job_slot,
)
from modules.db import db, now_iso, set_setting
from modules.ical import ical_escape, validate_event_times
from modules.pdf_utils import build_simple_legal_pdf, wrap_pdf_line
from modules.settings_io import read_advanced_settings, read_branding_settings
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
    valid_track_instruments = {"guitar", "bass", "drums", "keyboard", "other"}
    valid_member_instruments = {"guitar", "bass", "drums", "keyboard", "voice", "other"}
    valid_recording_types = {"take", "rehearsal", "reference", "master"}
    valid_video_source_types = {"upload", "youtube"}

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
        event_type = optional_text_guarded(data, "event_type", 24) or "Rehearsal"
        location = optional_text_guarded(data, "location", 220)
        arrival_time = optional_text_guarded(data, "arrival_time", 12)
        start_time = optional_text_guarded(data, "start_time", 12)
        end_time = optional_text_guarded(data, "end_time", 12)
        tech_notes = optional_text_guarded(data, "tech_notes", MAX_TEXT_SHORT)
        description = optional_text_guarded(data, "description", 1200)
        setlist_id = data.get("setlist_id")
        validate_event_times(event_type, arrival_time, start_time, end_time, location)
        payload = {
            "title": title,
            "description": description,
            "event_date": event_date,
            "event_type": event_type,
            "location": location,
            "arrival_time": None,
            "start_time": start_time,
            "end_time": end_time,
            "tech_notes": tech_notes,
            "setlist_id": setlist_id,
        }
        return payload

    def require_member_or_admin_for_member_instrument() -> None:
        member = get_current_member()
        if not member or int(member["active"] or 0) != 1:
            abort(403, description="active member role required")
        if str(member["role"] or "").strip().lower() not in {"member", "admin"}:
            abort(403, description="only member/admin can manage member instruments")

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
        cf_meta: dict = {
            "api_token_set": bool(CF_ACCESS_API_TOKEN),
            "account_id_set": bool(CF_ACCESS_ACCOUNT_ID),
            "api_token_len": len(CF_ACCESS_API_TOKEN),
            "account_id_len": len(CF_ACCESS_ACCOUNT_ID),
            "account_id_suffix_8": ((CF_ACCESS_ACCOUNT_ID or "")[-8:] or None)
            if len((CF_ACCESS_ACCOUNT_ID or "")) >= 8
            else ((CF_ACCESS_ACCOUNT_ID or "") or None),
        }
        if (
            CF_ACCESS_HEALTH_PROBE
            and CF_ACCESS_API_TOKEN
            and CF_ACCESS_ACCOUNT_ID
        ):
            try:
                cf_meta["zero_trust_live_probe"] = probe_cloudflare_zero_trust_diagnostics(
                    logger
                )
            except Exception as e:  # noqa: BLE001 — best-effort diagnostics
                cf_meta["zero_trust_live_probe"] = {
                    "error": "probe_exception",
                    "message": str(e)[:200],
                }
        return jsonify(
            {
                "ok": True,
                "db_path": DB_PATH,
                "ts": now_iso(),
                "cf_access": cf_meta,
            }
        )
    
    @app.route("/api/runtime/features", methods=["GET"])
    @limiter.exempt
    def api_runtime_features():
        features = (
            {
                "billing": BILLING_ENABLED,
                "saas_portal": SAAS_PORTAL_ENABLED,
                "multitenancy": MULTITENANCY_ENABLED,
            }
            if APP_RUNTIME == "saas"
            else {}
        )
        with db() as conn:
            settings_acl = settings_acl_for_request(conn)
            advanced = read_advanced_settings(conn)
            module_visibility = advanced.get("module_visibility", {}) if isinstance(advanced, dict) else {}
        return jsonify(
            {
                "runtime": APP_RUNTIME,
                "features": features,
                "branding": {
                    "band_name": STUDIO_BAND_NAME,
                    "ical_calname": ICAL_CALNAME,
                    "ical_uid_domain": ICAL_UID_DOMAIN,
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
        branding_keys = {"band_name", "brand_title", "theme_preset", "theme_custom", "favicon_emoji", "favicon_image_url", "instagram_embed_url"}
        provided = set(data.keys()) & branding_keys
        non_theme = provided - {"theme_preset", "theme_custom"}
        if non_theme:
            require_admin_or_bootstrap_settings()
        else:
            require_active_non_viewer()
        emoji_value: str | None = None
        image_value: str | None = None
        instagram_embed_value: str | None = None
        band_name_value: str | None = None
        brand_title_value: str | None = None
        theme_preset_value: str | None = None
        theme_custom_json_value: str | None = None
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
        if not any(key in data for key in ["band_name", "brand_title", "theme_preset", "theme_custom", "favicon_emoji", "favicon_image_url", "instagram_embed_url"]):
            abort(400, description="at least one branding field is required")
        with db() as conn:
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
            return jsonify(read_branding_settings(conn))
    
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
        saas_gifts = data.get("saas_gifts") or {}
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
    
            if APP_RUNTIME == "saas" and isinstance(saas_gifts, dict):
                if "default_seats" in saas_gifts:
                    seats = int(saas_gifts.get("default_seats"))
                    if seats < 1 or seats > 500:
                        abort(400, description="'saas_gifts.default_seats' must be between 1 and 500")
                    set_setting(conn, "advanced.saas_gifts.default_seats", str(seats))
                if "default_duration_days" in saas_gifts:
                    duration = int(saas_gifts.get("default_duration_days"))
                    if duration < 1 or duration > 3650:
                        abort(400, description="'saas_gifts.default_duration_days' must be between 1 and 3650")
                    set_setting(conn, "advanced.saas_gifts.default_duration_days", str(duration))
                if "auto_expire" in saas_gifts:
                    set_setting(conn, "advanced.saas_gifts.auto_expire", "1" if bool(saas_gifts.get("auto_expire")) else "0")
    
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
                    "billing_enabled": BILLING_ENABLED,
                    "saas_portal_enabled": SAAS_PORTAL_ENABLED,
                    "multitenancy_enabled": MULTITENANCY_ENABLED,
                }
            )
    
        @app.route("/api/saas/pro-grants", methods=["GET", "POST"])
        @limiter.limit("90 per minute")
        def api_saas_pro_grants():
            if request.method == "GET":
                require_saas_pro_grants_operator()
                with db() as conn:
                    rows = conn.execute(
                        "SELECT id, band_key, band_name, contact_email, seats, starts_at, ends_at, active, note, created_at, updated_at FROM saas_pro_grants ORDER BY updated_at DESC, id DESC"
                    ).fetchall()
                data = []
                for row in rows:
                    item = dict(row)
                    item["is_active_now"] = is_grant_active_now(
                        int(item.get("active") or 0),
                        item.get("starts_at"),
                        item.get("ends_at"),
                    )
                    data.append(item)
                return jsonify(data)
    
            require_saas_pro_grants_operator()
            data = request.get_json(silent=True) or {}
            band_key = validate_band_key(data.get("band_key"))
            band_name = optional_text_guarded(data, "band_name", 140)
            contact_email = validate_optional_email(optional_text(data, "contact_email"), "contact_email")
            with db() as conn:
                adv = read_advanced_settings(conn)
            gifts_cfg = adv.get("saas_gifts", {}) if isinstance(adv, dict) else {}
            default_seats = int(gifts_cfg.get("default_seats")) if isinstance(gifts_cfg, dict) else 5
            default_duration_days = int(gifts_cfg.get("default_duration_days")) if isinstance(gifts_cfg, dict) else 365
            default_auto_expire = bool(gifts_cfg.get("auto_expire")) if isinstance(gifts_cfg, dict) else True
            seats = int(data.get("seats", default_seats))
            if seats < 1 or seats > 500:
                abort(400, description="'seats' must be between 1 and 500")
            starts_at = optional_text_guarded(data, "starts_at", 24)
            ends_at = optional_text_guarded(data, "ends_at", 24)
            note = optional_text_guarded(data, "note", 600)
            if starts_at and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", starts_at):
                abort(400, description="'starts_at' must use YYYY-MM-DD")
            if ends_at and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", ends_at):
                abort(400, description="'ends_at' must use YYYY-MM-DD")
            if not starts_at:
                starts_at = datetime.now(timezone.utc).strftime("%Y-%m-%d")
            if not ends_at and default_auto_expire:
                ends_at = (datetime.now(timezone.utc) + timedelta(days=default_duration_days)).strftime("%Y-%m-%d")
            if starts_at and ends_at and starts_at > ends_at:
                abort(400, description="'starts_at' must be before or equal to 'ends_at'")
            active = 0 if data.get("active") is False else 1
            now = now_iso()
            with db() as conn:
                try:
                    cur = conn.execute(
                        "INSERT INTO saas_pro_grants (band_key, band_name, contact_email, seats, starts_at, ends_at, active, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        (band_key, band_name, contact_email, seats, starts_at, ends_at, active, note, now, now),
                    )
                except sqlite3.IntegrityError:
                    abort(409, description="band_key already has a Pro grant")
                row = conn.execute(
                    "SELECT id, band_key, band_name, contact_email, seats, starts_at, ends_at, active, note, created_at, updated_at FROM saas_pro_grants WHERE id = ?",
                    (cur.lastrowid,),
                ).fetchone()
            out = dict(row)
            out["is_active_now"] = is_grant_active_now(int(out.get("active") or 0), out.get("starts_at"), out.get("ends_at"))
            return jsonify(out), 201
    
        @app.route("/api/saas/pro-grants/<int:grant_id>", methods=["PATCH", "DELETE"])
        @limiter.limit("120 per minute")
        def api_saas_pro_grant_detail(grant_id: int):
            require_saas_pro_grants_operator()
            if request.method == "DELETE":
                with db() as conn:
                    cur = conn.execute("DELETE FROM saas_pro_grants WHERE id = ?", (grant_id,))
                    if cur.rowcount == 0:
                        abort(404)
                return jsonify({"ok": True})
    
            data = request.get_json(silent=True) or {}
            fields: list[str] = []
            values: list[object] = []
    
            if "band_key" in data:
                fields.append("band_key = ?")
                values.append(validate_band_key(data.get("band_key")))
            if "band_name" in data:
                fields.append("band_name = ?")
                values.append(optional_text_guarded(data, "band_name", 140))
            if "contact_email" in data:
                fields.append("contact_email = ?")
                values.append(validate_optional_email(optional_text(data, "contact_email"), "contact_email"))
            if "seats" in data:
                seats = int(data.get("seats"))
                if seats < 1 or seats > 500:
                    abort(400, description="'seats' must be between 1 and 500")
                fields.append("seats = ?")
                values.append(seats)
            if "starts_at" in data:
                starts_at = optional_text_guarded(data, "starts_at", 24)
                if starts_at and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", starts_at):
                    abort(400, description="'starts_at' must use YYYY-MM-DD")
                fields.append("starts_at = ?")
                values.append(starts_at)
            if "ends_at" in data:
                ends_at = optional_text_guarded(data, "ends_at", 24)
                if ends_at and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", ends_at):
                    abort(400, description="'ends_at' must use YYYY-MM-DD")
                fields.append("ends_at = ?")
                values.append(ends_at)
            if "active" in data:
                fields.append("active = ?")
                values.append(1 if bool(data.get("active")) else 0)
            if "note" in data:
                fields.append("note = ?")
                values.append(optional_text_guarded(data, "note", 600))
            if not fields:
                abort(400, description="at least one field is required")
    
            fields.append("updated_at = ?")
            values.append(now_iso())
            values.append(grant_id)
            with db() as conn:
                try:
                    cur = conn.execute(
                        f"UPDATE saas_pro_grants SET {', '.join(fields)} WHERE id = ?",
                        values,
                    )
                except sqlite3.IntegrityError:
                    abort(409, description="band_key already has a Pro grant")
                if cur.rowcount == 0:
                    abort(404)
                row = conn.execute(
                    "SELECT id, band_key, band_name, contact_email, seats, starts_at, ends_at, active, note, created_at, updated_at FROM saas_pro_grants WHERE id = ?",
                    (grant_id,),
                ).fetchone()
            out = dict(row)
            out["is_active_now"] = is_grant_active_now(int(out.get("active") or 0), out.get("starts_at"), out.get("ends_at"))
            return jsonify(out)
    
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
                return jsonify([dict(r) for r in conn.execute("SELECT e.*, s.title as setlist_title FROM events e LEFT JOIN setlists s ON e.setlist_id = s.id ORDER BY e.event_date ASC").fetchall()])
        data = request.get_json() or {}
        payload = normalize_event_payload(data, require_title=True)
        recurrence = data.get("recurrence")
        dates = build_event_occurrences(payload["event_date"], recurrence)
        recurrence_rule = json.dumps(recurrence, ensure_ascii=False) if isinstance(recurrence, dict) and len(dates) > 1 else None
        series_id = f"ser_{secrets.token_hex(6)}" if len(dates) > 1 else None
        with db() as conn:
            if payload["description"] is None:
                templates_cfg = read_advanced_settings(conn).get("templates", {})
                if isinstance(templates_cfg, dict):
                    payload["description"] = str(templates_cfg.get("event_default") or "").strip() or None
            created_ids: list[int] = []
            for idx, event_date in enumerate(dates):
                cur = conn.execute(
                    "INSERT INTO events (title, description, event_date, event_type, location, arrival_time, start_time, end_time, tech_notes, series_id, recurrence_rule, recurrence_index, setlist_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (
                        payload["title"],
                        payload["description"],
                        event_date,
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
                created_ids.append(int(cur.lastrowid))
        return jsonify({"id": created_ids[0], "created_ids": created_ids, "series_id": series_id}), 201
    
    @app.route("/api/events/<int:eid>", methods=["GET", "PATCH", "DELETE"])
    @limiter.limit("120 per minute")
    def api_event_detail(eid: int):
        if request.method == "GET":
            with db() as conn:
                row = conn.execute("SELECT e.*, s.title as setlist_title FROM events e LEFT JOIN setlists s ON e.setlist_id = s.id WHERE e.id = ?", (eid,)).fetchone()
                if not row: abort(404)
                return jsonify(dict(row))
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
            "event_type": 24,
            "location": 220,
            "arrival_time": 12,
            "start_time": 12,
            "end_time": 12,
            "tech_notes": MAX_TEXT_SHORT,
        }
        for k in ["title", "description", "event_date", "event_type", "location", "arrival_time", "start_time", "end_time", "setlist_id"]:
            if k not in data:
                continue
            if k in text_limits and data[k] is not None:
                if len(str(data[k]).strip()) > text_limits[k]:
                    abort(413, description=f"'{k}' is too large")
            fields.append(f"{k} = ?")
            values.append(data[k])
        if fields:
            final_type = optional_text(data, "event_type")
            final_arrival = optional_text(data, "arrival_time")
            final_start = optional_text(data, "start_time")
            final_end = optional_text(data, "end_time")
            if any(k in data for k in ["event_type", "arrival_time", "start_time", "end_time"]):
                with db() as conn:
                    row = conn.execute("SELECT event_type, arrival_time, start_time, end_time, location FROM events WHERE id = ?", (eid,)).fetchone()
                    if not row:
                        abort(404)
                    merged_type = final_type if "event_type" in data else row["event_type"]
                    merged_arrival = final_arrival if "arrival_time" in data else row["arrival_time"]
                    merged_start = final_start if "start_time" in data else row["start_time"]
                    merged_end = final_end if "end_time" in data else row["end_time"]
                    merged_location = optional_text(data, "location") if "location" in data else row["location"]
                validate_event_times(merged_type, merged_arrival, merged_start, merged_end, merged_location)
            values.append(eid)
            with db() as conn:
                cur = conn.execute(f"UPDATE events SET {', '.join(fields)} WHERE id = ?", values)
                if cur.rowcount == 0:
                    abort(404)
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
            with db() as conn:
                rows = conn.execute("SELECT * FROM video_clips ORDER BY created_at DESC, id DESC").fetchall()
                return jsonify([dict(r) for r in rows])
        data = request.get_json(silent=True) or {}
        source_type = normalize_video_source_type(data.get("source_type"))
        if source_type == "youtube":
            url = required_audio_source_guarded(data, "url", 4096, 4096, max_url_len=2048)
            title = optional_text_guarded(data, "title", 180) or "YouTube"
        else:
            title = optional_text_guarded(data, "title", 180) or "Video"
            if request.content_type and "multipart/form-data" in request.content_type.lower():
                uploaded = request.files.get("file")
                if uploaded is None:
                    abort(400, description="'file' is required")
                payload = uploaded.read() or b""
                if not payload:
                    abort(400, description="empty video upload")
                # Keep selfhosted-friendly limit without overloading sqlite too much.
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
            cur = conn.execute(
                "INSERT INTO video_clips (title, url, source_type, created_at) VALUES (?, ?, ?, ?)",
                (title, url, source_type, now_iso()),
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
    
    @app.route("/api/events/ical")
    def api_events_ical():
        with db() as conn: rows = conn.execute("SELECT * FROM events ORDER BY event_date ASC").fetchall()
        ical = ["BEGIN:VCALENDAR", "VERSION:2.0", f"PRODID:{ical_escape(ICAL_PRODID)}", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", f"X-WR-CALNAME:{ical_escape(ICAL_CALNAME)}"]
        for r in rows:
            try:
                dt = datetime.strptime(r["event_date"], "%Y-%m-%d")
            except ValueError:
                continue
            st = r["start_time"]; et = r["end_time"]
            if st:
                start_str = dt.strftime("%Y%m%d") + "T" + st.replace(":", "") + "00"
                end_str = dt.strftime("%Y%m%d") + "T" + (et.replace(":", "") if et else "2359") + "00"
                t_params = ""
            else:
                start_str = dt.strftime("%Y%m%d"); end_str = (dt + timedelta(days=1)).strftime("%Y%m%d")
                t_params = ";VALUE=DATE"
            ical.extend(["BEGIN:VEVENT", f"UID:ev-{r['id']}@{ical_escape(ICAL_UID_DOMAIN)}", f"DTSTAMP:{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}", f"DTSTART{t_params}:{start_str}", f"DTEND{t_params}:{end_str}", f"SUMMARY:{ical_escape(r['title'])}", f"LOCATION:{ical_escape(r['location'])}", f"DESCRIPTION:{ical_escape(r['description'])}", "END:VEVENT"])
        ical.append("END:VCALENDAR")
        return Response("\r\n".join(ical), mimetype="text/calendar")
    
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
                    "SELECT id, email, name, role, instrument, instruments_json, active, cf_user_id, source, last_seen_at, created_at, updated_at FROM band_members ORDER BY active DESC, role DESC, email ASC"
                ).fetchall()
                payload = []
                for r in rows:
                    item = dict(r)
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
        data = request.get_json() or {}
        email = required_text_guarded(data, "email", 220).lower()
        name = optional_text_guarded(data, "name", 180)
        role = normalize_role(optional_text_guarded(data, "role", 20) or "member")
        instruments = normalize_member_instruments(data.get("instruments") if "instruments" in data else data.get("instrument"))
        if role not in {"member", "admin"}:
            instruments = []
        if "instrument" in data or "instruments" in data:
            require_member_or_admin_for_member_instrument()
        create_in_cloudflare = bool(data.get("create_in_cloudflare"))
        cf_row: dict | None = None
        cf_user_id: str | None = None
        is_cf_idempotent: bool = False
        if create_in_cloudflare:
            cf_row, is_cf_idempotent = create_cloudflare_access_user(logger, email=email, name=name)
            cf_user_id = str(
                cf_row.get("id") or cf_row.get("user_id") or cf_row.get("uid") or ""
            ).strip() or None
        source = "cloudflare_provision" if create_in_cloudflare and cf_row is not None else "manual"
        created, _ = upsert_member(
            email=email,
            name=name,
            role=role,
            cf_user_id=cf_user_id,
            source=source,
            active=1,
        )
        with db() as conn:
            conn.execute(
                "UPDATE band_members SET instrument = ?, instruments_json = ?, updated_at = ? WHERE email = ?",
                ((instruments[0] if instruments else None), json.dumps(instruments, ensure_ascii=True), now_iso(), email),
            )
        # Members is the source of truth for managed Access allow-list.
        cf_policy_sync: dict | None = ensure_cloudflare_access_policy_allows_email(logger, email=email)
        cf_dir_check: dict | None = None
        if create_in_cloudflare and cf_row is not None:
            cf_dir_check = verify_cloudflare_access_user_visible_via_api(logger, email=email)
        aid = (CF_ACCESS_ACCOUNT_ID or "").strip()
        aid_suffix = aid[-8:] if len(aid) >= 8 else (aid or None)
        return (
            jsonify(
                {
                    "ok": True,
                    "created": created,
                    "cloudflare": bool(cf_row),
                    "cloudflare_duplicate": is_cf_idempotent,
                    "cf_user_id": cf_user_id,
                    "cf_create_email": (cf_row or {}).get("email") if isinstance(cf_row, dict) else None,
                    "cf_account_id_suffix": aid_suffix if create_in_cloudflare and cf_row is not None else None,
                    "cf_directory_check": cf_dir_check,
                    "cf_policy_sync": cf_policy_sync,
                }
            ),
            201 if created else 200,
        )
    
    @app.route("/api/members/<int:mid>", methods=["PATCH", "DELETE"])
    @limiter.limit("120 per minute")
    def api_member_detail(mid: int):
        if request.method == "DELETE":
            old_email = None
            with db() as conn:
                row = conn.execute("SELECT email FROM band_members WHERE id = ?", (mid,)).fetchone()
                if row is not None:
                    old_email = str(row["email"] or "").strip().lower() or None
                cur = conn.execute("DELETE FROM band_members WHERE id = ?", (mid,))
                if cur.rowcount == 0:
                    abort(404)
            cf_policy_sync = remove_email_from_cloudflare_access_policy(logger, email=old_email or "")
            return jsonify({"ok": True, "cf_policy_sync": cf_policy_sync})
        data = request.get_json() or {}
        old_email = None
        old_role = "member"
        with db() as conn:
            row = conn.execute("SELECT email, role FROM band_members WHERE id = ?", (mid,)).fetchone()
            if row is None:
                abort(404)
            old_email = str(row["email"] or "").strip().lower() or None
            old_role = str(row["role"] or "member").strip().lower()
        fields: list[str] = []
        values: list[object] = []
        next_role = old_role
        if "name" in data:
            name = optional_text_guarded(data, "name", 180)
            fields.append("name = ?")
            values.append(name)
        if "role" in data:
            role = normalize_role(optional_text_guarded(data, "role", 20) or "member")
            fields.append("role = ?")
            values.append(role)
            next_role = role
            if next_role not in {"member", "admin"}:
                fields.append("instrument = ?")
                values.append(None)
                fields.append("instruments_json = ?")
                values.append("[]")
        if "instrument" in data or "instruments" in data:
            require_member_or_admin_for_member_instrument()
            if next_role not in {"member", "admin"}:
                abort(400, description="instrument only applies to member/admin roles")
            instruments = normalize_member_instruments(data.get("instruments") if "instruments" in data else data.get("instrument"))
            fields.append("instrument = ?")
            values.append(instruments[0] if instruments else None)
            fields.append("instruments_json = ?")
            values.append(json.dumps(instruments, ensure_ascii=True))
        if "active" in data:
            active = 1 if bool(data.get("active")) else 0
            fields.append("active = ?")
            values.append(active)
        if "email" in data and data["email"] is not None:
            email = required_text_guarded(data, "email", 220).lower()
            fields.append("email = ?")
            values.append(email)
        if not fields:
            return jsonify({"ok": True})
        fields.append("updated_at = ?")
        values.append(now_iso())
        values.append(mid)
        with db() as conn:
            cur = conn.execute(f"UPDATE band_members SET {', '.join(fields)} WHERE id = ?", values)
            if cur.rowcount == 0:
                abort(404)
        cf_policy_sync: dict | None = None
        if "email" in data and data["email"] is not None:
            new_email = str(data.get("email") or "").strip().lower()
            if old_email and old_email != new_email:
                _ = remove_email_from_cloudflare_access_policy(logger, email=old_email)
            cf_policy_sync = ensure_cloudflare_access_policy_allows_email(logger, email=new_email)
        return jsonify({"ok": True, "cf_policy_sync": cf_policy_sync})
    
    @app.route("/api/members/sync-cloudflare", methods=["POST"])
    @limiter.limit("20 per minute")
    def api_members_sync_cloudflare():
        users = fetch_cloudflare_access_users(logger)
        created = 0
        updated = 0
        skipped_no_email = 0
        for user in users:
            if not isinstance(user, dict):
                continue
            email = access_user_email_from_row(user)
            if not email:
                skipped_no_email += 1
                continue
            name = access_user_display_name(user)
            cf_user_id = str(
                user.get("id") or user.get("user_id") or user.get("uid") or ""
            ).strip() or None
            was_created, was_updated = upsert_member(
                email=email,
                name=name,
                role=None,
                cf_user_id=cf_user_id,
                source="cloudflare_api",
                active=1,
                bump_last_seen=False,
            )
            if was_created:
                created += 1
            if was_updated:
                updated += 1
        return jsonify(
            {
                "ok": True,
                "synced": created,
                "inserted": created,
                "updated": updated,
                "fetched": len(users),
                "skipped_no_email": skipped_no_email,
            }
        )
    
    # --- API: SETLISTS ---
    
    @app.route("/api/setlists", methods=["GET", "POST"])
    @limiter.limit("100 per minute")
    def api_setlists():
        if request.method == "GET":
            with db() as conn: return jsonify([dict(r) for r in conn.execute("SELECT * FROM setlists ORDER BY created_at DESC").fetchall()])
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
                songs = conn.execute("SELECT s.id, s.title, s.duration_seconds, s.key_center, s.capo_position, s.tuning, s.keyboard_patch, s.vocal_notes, s.intro_count_in, ss.position FROM songs s JOIN setlist_songs ss ON s.id = ss.song_id WHERE ss.setlist_id = ? ORDER BY ss.position ASC", (sid,)).fetchall()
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
        return jsonify({"ok": True})
    
    # --- API: SONGS ---
    
    @app.route("/api/songs", methods=["GET", "POST"])
    @limiter.limit("120 per minute")
    def api_songs():
        if request.method == "GET":
            with db() as conn:
                rows = conn.execute("SELECT s.*, (SELECT image_url FROM song_images WHERE song_id = s.id AND is_primary = 1 LIMIT 1) as primary_image, (SELECT a.cover_url FROM albums a JOIN album_songs abs ON a.id = abs.album_id WHERE abs.song_id = s.id LIMIT 1) as album_cover FROM songs s ORDER BY s.title COLLATE NOCASE ASC").fetchall()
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
                arrangements = conn.execute(
                    "SELECT id, name, is_default, created_at, updated_at FROM song_arrangements WHERE song_id = ? ORDER BY is_default DESC, id ASC",
                    (sid,),
                ).fetchall()
                d = dict(row); d["images"] = [dict(i) for i in images]; d["recordings"] = [dict(r) for r in recs]; d["has_score"] = has_score; d["arrangements"] = [dict(a) for a in arrangements]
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
        author = request.headers.get("Cf-Access-Authenticated-User-Email") or data.get("author") or "studio"
        with db() as conn:
            exists = conn.execute("SELECT 1 FROM songs WHERE id = ?", (sid,)).fetchone()
            if not exists:
                abort(404)
        for k in ["title", "published", "lyrics", "song_type", "lyrics_finalized", "gear_notes", "bpm", "duration_seconds", "key_center", "capo_position", "tuning", "keyboard_patch", "vocal_notes", "intro_count_in"]:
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
                fields.append(f"{k} = ?")
                val = 1 if data[k] is True else 0 if data[k] is False else data[k]
                values.append(val)
                if k == "published" and val == 1: fields.append("published_at = ?"); values.append(datetime.now().strftime("%Y-%m-%d"))
        if "lyrics" in data:
            with db() as conn: conn.execute("INSERT INTO song_lyrics_history (song_id, lyrics, author, created_at) VALUES (?, ?, ?, ?)", (sid, data["lyrics"], author, now_iso()))
        if fields:
            values.append(sid)
            with db() as conn: conn.execute(f"UPDATE songs SET {', '.join(fields)} WHERE id = ?", values)
        return jsonify({"ok": True})
    
    
    @app.route("/api/songs/<int:sid>/legal-bundle.zip", methods=["GET"])
    @limiter.limit("20 per minute")
    def api_song_legal_bundle(sid: int):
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
                  keyboard_patch, vocal_notes, intro_count_in, gear_notes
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
    
        has_lyrics = bool((song["lyrics"] or "").strip())
        lyrics_finalized = int(song["lyrics_finalized"] or 0) == 1
        has_recording = any(str(r["recording_type"] or "take").strip().lower() == "master" for r in recordings)
        has_cover_art = len(images) > 0
        has_score = bool(musicxml.strip())
        check_metadata_complete = bool((song["title"] or "").strip() and (song["song_type"] or "").strip())
        check_assets_complete = has_recording and has_cover_art and has_lyrics
        check_ready_for_licensing = check_metadata_complete and check_assets_complete and lyrics_finalized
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
    
        def build_lyrics_text(raw: str) -> str:
            text = (raw or "").strip()
            if not text:
                return ""
            try:
                parsed = json.loads(text)
            except Exception:
                return text
            if not isinstance(parsed, list):
                return text
            chunks: list[str] = []
            for sec in parsed:
                if not isinstance(sec, dict):
                    continue
                stype = str(sec.get("type") or "?").upper()
                voice = str(sec.get("voice") or "").strip()
                header = f"[{stype}{' · ' + voice.upper() if voice else ''}]"
                body = str(sec.get("text") or "")
                chunks.append(f"{header}\n{body}".strip())
            return "\n\n".join(chunks).strip()
    
        bundle_timestamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        slug_base = safe_filename(str(song["slug"] or song["title"] or f"song-{sid}"), f"song-{sid}")
        zip_filename = f"{slug_base}_legal_bundle_{bundle_timestamp}.zip"
        bundle = io.BytesIO()
        manifest_assets: dict[str, list[dict[str, object]]] = {"images": [], "recordings": []}
        checklist_payload = {
            "check_metadata_complete": check_metadata_complete,
            "check_assets_complete": check_assets_complete,
            "check_ready_for_licensing": check_ready_for_licensing,
            "missing_items": missing,
            "licensing_rights_owner": str((licensing_cfg.get("rights_owner_default") if isinstance(licensing_cfg, dict) else "") or ""),
            "licensing_contact_email": str((licensing_cfg.get("contact_email_default") if isinstance(licensing_cfg, dict) else "") or ""),
            "licensing_pro": str((licensing_cfg.get("pro_default") if isinstance(licensing_cfg, dict) else "") or ""),
            "licensing_notes": str((licensing_cfg.get("notes_default") if isinstance(licensing_cfg, dict) else "") or ""),
        }
        pdf_lines: list[str] = []
        pdf_lines.extend(wrap_pdf_line(f"Cancion: {song['title'] or ''}"))
        pdf_lines.extend(wrap_pdf_line(f"Slug: {song['slug'] or ''}"))
        pdf_lines.extend(wrap_pdf_line(f"Exportado (UTC): {bundle_timestamp}"))
        pdf_lines.append("")
        pdf_lines.append("Resumen checklist")
        pdf_lines.extend(wrap_pdf_line(f"- Metadata completa: {'SI' if check_metadata_complete else 'NO'}"))
        pdf_lines.extend(wrap_pdf_line(f"- Assets completos: {'SI' if check_assets_complete else 'NO'}"))
        pdf_lines.extend(wrap_pdf_line(f"- Lista para registro/licencia: {'SI' if check_ready_for_licensing else 'NO'}"))
        pdf_lines.extend(wrap_pdf_line(f"- Faltantes: {', '.join(missing) if missing else 'ninguno'}"))
        pdf_lines.append("")
        pdf_lines.append("Datos legales sugeridos")
        pdf_lines.extend(wrap_pdf_line(f"- Titular de derechos: {checklist_payload['licensing_rights_owner'] or '-'}"))
        pdf_lines.extend(wrap_pdf_line(f"- Contacto: {checklist_payload['licensing_contact_email'] or '-'}"))
        pdf_lines.extend(wrap_pdf_line(f"- PRO: {checklist_payload['licensing_pro'] or '-'}"))
        pdf_lines.extend(wrap_pdf_line(f"- Notas: {checklist_payload['licensing_notes'] or '-'}"))
        pdf_lines.append("")
        pdf_lines.append("Metadatos tecnicos")
        pdf_lines.extend(wrap_pdf_line(f"- Tipo: {song['song_type'] or '-'}"))
        pdf_lines.extend(wrap_pdf_line(f"- BPM: {song['bpm'] if song['bpm'] is not None else '-'}"))
        pdf_lines.extend(wrap_pdf_line(f"- Duracion (s): {song['duration_seconds'] if song['duration_seconds'] is not None else '-'}"))
        pdf_lines.extend(wrap_pdf_line(f"- Tonalidad: {song['key_center'] or '-'}"))
        pdf_lines.extend(wrap_pdf_line(f"- Afinacion: {song['tuning'] or '-'}"))
        pdf_lines.extend(wrap_pdf_line(f"- Publicada: {'SI' if int(song['published'] or 0) == 1 else 'NO'}"))
        pdf_lines.extend(wrap_pdf_line(f"- Fecha publicacion: {song['published_at'] or '-'}"))
        pdf_lines.append("")
        pdf_lines.append("Assets incluidos")
        pdf_lines.extend(wrap_pdf_line(f"- Imagenes: {len(images)}"))
        pdf_lines.extend(wrap_pdf_line(f"- Grabaciones: {len(recordings)}"))
        pdf_lines.extend(wrap_pdf_line(f"- Partitura MusicXML: {'SI' if has_score else 'NO'}"))
        pdf_bytes = build_simple_legal_pdf("Bundle legal - resumen de registro", pdf_lines)
        with zipfile.ZipFile(bundle, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr(
                "README.txt",
                "\n".join(
                    [
                        "Bundle de registro legal — Studio",
                        "",
                        f"Cancion: {song['title'] or ''}",
                        f"Exportado: {bundle_timestamp}",
                        "",
                        "Contenido:",
                        "- metadata/song.json",
                        "- checklist/licensing_checklist.json",
                        "- checklist/licensing_checklist.txt",
                        "- lyrics/lyrics.txt (si existe)",
                        "- score/song.musicxml (si existe)",
                        "- assets/images/* (si existen)",
                        "- assets/recordings/* (si existen)",
                        "- assets/manifest.json",
                    ]
                ),
            )
            zf.writestr(
                "metadata/song.json",
                json.dumps(
                    {
                        "id": song["id"],
                        "title": song["title"] or "",
                        "slug": song["slug"] or "",
                        "song_type": song["song_type"] or "",
                        "published": int(song["published"] or 0),
                        "published_at": song["published_at"] or "",
                        "created_at": song["created_at"] or "",
                        "bpm": song["bpm"],
                        "duration_seconds": song["duration_seconds"],
                        "key_center": song["key_center"] or "",
                        "capo_position": song["capo_position"],
                        "tuning": song["tuning"] or "",
                        "keyboard_patch": song["keyboard_patch"] or "",
                        "vocal_notes": song["vocal_notes"] or "",
                        "intro_count_in": song["intro_count_in"],
                        "gear_notes": song["gear_notes"] or "",
                        "has_score": has_score,
                        "images_count": len(images),
                        "recordings_count": len(recordings),
                    },
                    ensure_ascii=False,
                    indent=2,
                ),
            )
            zf.writestr("checklist/licensing_checklist.json", json.dumps(checklist_payload, ensure_ascii=False, indent=2))
            zf.writestr(
                "checklist/licensing_checklist.txt",
                "\n".join(
                    [
                        f"Metadata completa: {'yes' if check_metadata_complete else 'no'}",
                        f"Assets completos: {'yes' if check_assets_complete else 'no'}",
                        f"Lista para licenciamiento: {'yes' if check_ready_for_licensing else 'no'}",
                        f"Faltantes: {', '.join(missing) if missing else '-'}",
                        "",
                        f"Rights owner: {checklist_payload['licensing_rights_owner']}",
                        f"Contact email: {checklist_payload['licensing_contact_email']}",
                        f"PRO: {checklist_payload['licensing_pro']}",
                        f"Notas: {checklist_payload['licensing_notes']}",
                    ]
                ),
            )
            zf.writestr("checklist/legal_summary.pdf", pdf_bytes)
            lyrics_text = build_lyrics_text(str(song["lyrics"] or ""))
            if lyrics_text:
                zf.writestr("lyrics/lyrics.txt", lyrics_text)
            if has_score:
                zf.writestr("score/song.musicxml", musicxml)
            for idx, img in enumerate(images, start=1):
                parsed = decode_data_url(str(img["image_url"] or ""))
                entry: dict[str, object] = {"id": int(img["id"]), "is_primary": int(img["is_primary"] or 0) == 1}
                if not parsed:
                    entry["embedded"] = False
                    entry["reason"] = "invalid_data_url"
                    manifest_assets["images"].append(entry)
                    continue
                mime, raw = parsed
                ext = ext_for_mime(mime)
                fname = f"{idx:02d}_{'primary' if entry['is_primary'] else 'image'}{ext}"
                rel = f"assets/images/{fname}"
                zf.writestr(rel, raw)
                entry["embedded"] = True
                entry["path"] = rel
                entry["mime"] = mime
                entry["size_bytes"] = len(raw)
                manifest_assets["images"].append(entry)
            for idx, rec in enumerate(recordings, start=1):
                parsed = decode_data_url(str(rec["url"] or ""))
                label = safe_filename(str(rec["label"] or f"take_{idx}"), f"take_{idx}")
                entry = {"id": int(rec["id"]), "label": rec["label"] or ""}
                if not parsed:
                    entry["embedded"] = False
                    entry["reason"] = "invalid_data_url"
                    manifest_assets["recordings"].append(entry)
                    continue
                mime, raw = parsed
                ext = ext_for_mime(mime)
                fname = f"{idx:02d}_{label}{ext}"
                rel = f"assets/recordings/{fname}"
                zf.writestr(rel, raw)
                entry["embedded"] = True
                entry["path"] = rel
                entry["mime"] = mime
                entry["size_bytes"] = len(raw)
                manifest_assets["recordings"].append(entry)
            zf.writestr("assets/manifest.json", json.dumps(manifest_assets, ensure_ascii=False, indent=2))
        bundle.seek(0)
        return Response(
            bundle.getvalue(),
            mimetype="application/zip",
            headers={"Content-Disposition": f'attachment; filename="{zip_filename}"'},
        )
    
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
    
    @app.route("/api/songs/<int:sid>/recordings/<int:rid>", methods=["DELETE"])
    @limiter.limit("100 per minute")
    def api_delete_recording(sid: int, rid: int):
        with db() as conn:
            cur = conn.execute("DELETE FROM song_recordings WHERE id = ? AND song_id = ?", (rid, sid))
            if cur.rowcount == 0:
                abort(404)
        return jsonify({"ok": True})
    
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
            with db() as conn: return jsonify([dict(r) for r in conn.execute("SELECT * FROM albums ORDER BY created_at DESC").fetchall()])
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
        with db() as conn: return jsonify([dict(r) for r in conn.execute("SELECT lyrics, author, created_at FROM song_lyrics_history WHERE song_id = ? ORDER BY id DESC LIMIT 50", (sid,)).fetchall()])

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
                    "SELECT t.*, s.revision AS score_revision, tb.revision AS tab_revision, tb.tab_instrument FROM arrangement_tracks t LEFT JOIN arrangement_track_score s ON s.track_id = t.id LEFT JOIN arrangement_track_tab tb ON tb.track_id = t.id WHERE t.arrangement_id = ? ORDER BY t.position ASC, t.id ASC",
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
                    "SELECT t.*, s.revision AS score_revision, tb.revision AS tab_revision, tb.tab_instrument FROM arrangement_tracks t LEFT JOIN arrangement_track_score s ON s.track_id = t.id LEFT JOIN arrangement_track_tab tb ON tb.track_id = t.id WHERE t.arrangement_id = ? ORDER BY t.position ASC, t.id ASC",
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
                        {"Content-Type": "application/vnd.recordare.musicxml+xml"},
                    )
                row = conn.execute("SELECT musicxml FROM song_musicxml WHERE song_id = ?", (sid,)).fetchone()
                return (row["musicxml"], 200, {"Content-Type": "application/vnd.recordare.musicxml+xml"}) if row and row["musicxml"] else ("", 204)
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
        return Response(row["musicxml"], 200, {"Content-Type": "application/vnd.recordare.musicxml+xml"})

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

