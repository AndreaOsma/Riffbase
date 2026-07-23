"""Branding and advanced settings read/parse helpers (uses DB rows)."""
from __future__ import annotations

import json
import sqlite3

from modules.constants import APP_RUNTIME, RIFFBASE_BAND_NAME
from modules.db import get_setting


def parse_setting_bool(raw: str | None, fallback: bool = False) -> bool:
    text = (raw or "").strip().lower()
    if text in {"1", "true", "yes", "on"}:
        return True
    if text in {"0", "false", "no", "off"}:
        return False
    return fallback


def parse_setting_int(raw: str | None, fallback: int, min_value: int, max_value: int) -> int:
    text = (raw or "").strip()
    if not text:
        return fallback
    try:
        value = int(text)
    except (TypeError, ValueError):
        return fallback
    return max(min_value, min(max_value, value))


def read_branding_settings(conn: sqlite3.Connection) -> dict[str, object]:
    band_name_override = get_setting(conn, "branding.band_name")
    brand_title_override = get_setting(conn, "branding.brand_title")
    favicon_emoji = get_setting(conn, "branding.favicon_emoji")
    favicon_image_url = get_setting(conn, "branding.favicon_image_url")
    theme_preset = get_setting(conn, "branding.theme_preset")
    theme_custom_json = get_setting(conn, "branding.theme_custom_json")
    instagram_embed_url = get_setting(conn, "branding.instagram_embed_url")
    band_lore = get_setting(conn, "branding.band_lore")
    effective_band_name = (band_name_override or "").strip() or RIFFBASE_BAND_NAME
    effective_brand_title = (brand_title_override or "").strip() or effective_band_name
    band_switcher_raw = (get_setting(conn, "branding.band_switcher_json") or "").strip()
    band_switcher: list[dict[str, str]] = []
    try:
        if band_switcher_raw:
            parsed = json.loads(band_switcher_raw)
            if isinstance(parsed, list):
                band_switcher = [
                    {"name": str(item.get("name") or "").strip(), "url": str(item.get("url") or "").strip()}
                    for item in parsed
                    if isinstance(item, dict) and str(item.get("url") or "").strip().startswith("http")
                ]
    except Exception:
        pass
    return {
        "band_name": effective_band_name,
        "brand_title": effective_brand_title,
        "favicon_emoji": (favicon_emoji or "").strip() or "🎵",
        "favicon_image_url": (favicon_image_url or "").strip(),
        "theme_preset": (theme_preset or "").strip() or "dark",
        "theme_custom_json": (theme_custom_json or "").strip(),
        "instagram_embed_url": (instagram_embed_url or "").strip(),
        "band_lore": (band_lore or "").strip(),
        "band_switcher": band_switcher,
    }


def read_advanced_settings(conn: sqlite3.Connection) -> dict[str, object]:
    data: dict[str, object] = {
        "regional": {
            "timezone": (get_setting(conn, "advanced.regional.timezone") or "Europe/Madrid").strip() or "Europe/Madrid",
            "date_format": (get_setting(conn, "advanced.regional.date_format") or "YYYY-MM-DD").strip() or "YYYY-MM-DD",
            "time_format": (get_setting(conn, "advanced.regional.time_format") or "24h").strip() or "24h",
            "default_locale": (get_setting(conn, "advanced.regional.default_locale") or "es").strip() or "es",
        },
        "workflow": {
            "song_statuses_csv": (get_setting(conn, "advanced.workflow.song_statuses_csv") or "draft,review,approved,published").strip(),
        },
        "naming": {
            "song_title_prefix": (get_setting(conn, "advanced.naming.song_title_prefix") or "").strip(),
            "slug_style": (get_setting(conn, "advanced.naming.slug_style") or "kebab").strip() or "kebab",
            "strict_duplicates": parse_setting_bool(get_setting(conn, "advanced.naming.strict_duplicates"), False),
        },
        "notifications": {
            "enabled": parse_setting_bool(get_setting(conn, "advanced.notifications.enabled"), False),
            "reminder_hours_before_event": parse_setting_int(
                get_setting(conn, "advanced.notifications.reminder_hours_before_event"), 24, 1, 168
            ),
            "webhook_url": (get_setting(conn, "advanced.notifications.webhook_url") or "").strip(),
        },
        "retention": {
            "backup_retention_days": parse_setting_int(
                get_setting(conn, "advanced.retention.backup_retention_days"), 30, 1, 3650
            ),
            "monthly_licensing_export_enabled": parse_setting_bool(
                get_setting(conn, "advanced.retention.monthly_licensing_export_enabled"), False
            ),
        },
        "templates": {
            "event_default": (get_setting(conn, "advanced.templates.event_default") or "").strip(),
            "setlist_default": (get_setting(conn, "advanced.templates.setlist_default") or "").strip(),
            "contract_default": (get_setting(conn, "advanced.templates.contract_default") or "").strip(),
        },
        "role_permissions": {
            "viewer_can_export_licensing": parse_setting_bool(
                get_setting(conn, "advanced.role_permissions.viewer_can_export_licensing"), True
            ),
            "member_can_create_events": parse_setting_bool(
                get_setting(conn, "advanced.role_permissions.member_can_create_events"), True
            ),
            "member_can_edit_setlists": parse_setting_bool(
                get_setting(conn, "advanced.role_permissions.member_can_edit_setlists"), True
            ),
            "member_can_publish_social": parse_setting_bool(
                get_setting(conn, "advanced.role_permissions.member_can_publish_social"), False
            ),
            "manager_can_publish_social": parse_setting_bool(
                get_setting(conn, "advanced.role_permissions.manager_can_publish_social"), False
            ),
        },
        "module_visibility": {
            "hide_scores": parse_setting_bool(
                get_setting(conn, "advanced.module_visibility.hide_scores"), False
            ),
        },
        "branding_extended": {
            "logo_light_url": (get_setting(conn, "advanced.branding_extended.logo_light_url") or "").strip(),
            "logo_dark_url": (get_setting(conn, "advanced.branding_extended.logo_dark_url") or "").strip(),
            "og_image_url": (get_setting(conn, "advanced.branding_extended.og_image_url") or "").strip(),
            "legal_footer": (get_setting(conn, "advanced.branding_extended.legal_footer") or "").strip(),
        },
        "errors": {
            "generic_title": (get_setting(conn, "advanced.errors.generic_title") or "Ha ocurrido un error").strip() or "Ha ocurrido un error",
            "generic_message": (
                get_setting(conn, "advanced.errors.generic_message")
                or "Lo sentimos, algo ha fallado en Studio. Inténtalo de nuevo en unos segundos."
            ).strip()
            or "Lo sentimos, algo ha fallado en Studio. Inténtalo de nuevo en unos segundos.",
            "api_unavailable_message": (
                get_setting(conn, "advanced.errors.api_unavailable_message")
                or "No se ha podido contactar con el servidor de Studio. Comprueba tu conexión o inténtalo más tarde."
            ).strip()
            or "No se ha podido contactar con el servidor de Studio. Comprueba tu conexión o inténtalo más tarde.",
            "retry_cta": (
                get_setting(conn, "advanced.errors.retry_cta")
                or "Reintentar"
            ).strip()
            or "Reintentar",
        },
    }
    if APP_RUNTIME == "saas":
        data["licensing"] = {
            "rights_owner_default": (get_setting(conn, "advanced.licensing.rights_owner_default") or "").strip(),
            "contact_email_default": (get_setting(conn, "advanced.licensing.contact_email_default") or "").strip(),
            "pro_default": (get_setting(conn, "advanced.licensing.pro_default") or "").strip(),
            "notes_default": (get_setting(conn, "advanced.licensing.notes_default") or "").strip(),
        }
    if APP_RUNTIME == "saas":
        data["saas_gifts"] = {
            "default_seats": parse_setting_int(get_setting(conn, "advanced.saas_gifts.default_seats"), 5, 1, 500),
            "default_duration_days": parse_setting_int(
                get_setting(conn, "advanced.saas_gifts.default_duration_days"), 365, 1, 3650
            ),
            "auto_expire": parse_setting_bool(get_setting(conn, "advanced.saas_gifts.auto_expire"), True),
        }
    return data
