"""Cloudflare Access identity, roles, member upsert, and native session helpers."""
from __future__ import annotations

import re
import secrets as _secrets
import sqlite3
from datetime import datetime, timedelta, timezone

from flask import abort, request

from modules.constants import (
    APP_RUNTIME,
    SAAS_PRO_GRANTS_OPERATOR_EMAIL,
)
from modules.db import db, get_setting, now_iso
from modules.settings_io import parse_setting_bool
from modules.validation import ensure_size

SESSION_COOKIE = "riffbase_session"
SESSION_DAYS = 30


# ---------------------------------------------------------------------------
# Native session helpers
# ---------------------------------------------------------------------------

def _cleanup_expired_sessions(conn: sqlite3.Connection) -> None:
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    conn.execute("DELETE FROM auth_sessions WHERE expires_at < ?", (now,))


def create_session(member_id: int) -> str:
    token = _secrets.token_hex(32)
    now = now_iso()
    expires = (datetime.now(timezone.utc) + timedelta(days=SESSION_DAYS)).strftime(
        "%Y-%m-%dT%H:%M:%SZ"
    )
    with db() as conn:
        _cleanup_expired_sessions(conn)
        conn.execute(
            "INSERT INTO auth_sessions (token, member_id, created_at, last_used_at, expires_at)"
            " VALUES (?, ?, ?, ?, ?)",
            (token, member_id, now, now, expires),
        )
    return token


def delete_session(token: str) -> None:
    with db() as conn:
        conn.execute("DELETE FROM auth_sessions WHERE token = ?", (token,))


def get_member_from_session(token: str) -> sqlite3.Row | None:
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    with db() as conn:
        row = conn.execute(
            "SELECT m.id, m.email, m.name, m.role, m.active"
            " FROM auth_sessions s JOIN band_members m ON m.id = s.member_id"
            " WHERE s.token = ? AND s.expires_at > ?",
            (token, now),
        ).fetchone()
        if row is None:
            return None
        conn.execute(
            "UPDATE auth_sessions SET last_used_at = ? WHERE token = ?", (now, token)
        )
        return row


# ---------------------------------------------------------------------------
# Identity resolution
# ---------------------------------------------------------------------------

def get_current_member() -> sqlite3.Row | None:
    # 1. Native session cookie
    token = (request.cookies.get(SESSION_COOKIE) or "").strip()
    if token:
        member = get_member_from_session(token)
        if member is not None:
            return member
    # 2. Cloudflare Access header — match primary email or alt_email
    email = (request.headers.get("Cf-Access-Authenticated-User-Email") or "").strip().lower()
    if not email:
        return None
    with db() as conn:
        row = conn.execute(
            "SELECT id, email, name, role, active FROM band_members WHERE email = ?",
            (email,),
        ).fetchone()
        if row is not None:
            return row
        # Fall back to any registered alternative email
        return conn.execute(
            """
            SELECT m.id, m.email, m.name, m.role, m.active
            FROM band_members m
            INNER JOIN band_member_alt_emails ae ON ae.member_id = m.id
            WHERE lower(trim(ae.email)) = ?
            LIMIT 1
            """,
            (email,),
        ).fetchone()


def member_display_label(member: sqlite3.Row | dict | None) -> str:
    """Preferred label for UI: member name, then primary email."""
    if member is None:
        return ""
    if isinstance(member, dict):
        name = str(member.get("name") or "").strip()
        if name:
            return name
        return str(member.get("email") or "").strip()
    name = str(member["name"] or "").strip()
    if name:
        return name
    return str(member["email"] or "").strip()


def resolve_history_author_display(conn: sqlite3.Connection, author_raw: str | None) -> str:
    """Map stored history author (often login email / alt_email) to member display name."""
    text = str(author_raw or "").strip()
    if not text or text.lower() in {"studio", "system"}:
        return text
    if "@" not in text:
        return text
    email = text.lower()
    row = conn.execute(
        """
        SELECT m.name
        FROM band_members m
        WHERE lower(trim(m.email)) = ?
           OR EXISTS (
             SELECT 1 FROM band_member_alt_emails ae
             WHERE ae.member_id = m.id AND lower(trim(ae.email)) = ?
           )
        LIMIT 1
        """,
        (email, email),
    ).fetchone()
    if row:
        name = str(row["name"] or "").strip()
        if name:
            return name
    return text


def history_author_from_request() -> str:
    """Author string stored on lyrics version history — member name when known."""
    member = get_current_member()
    if member is not None:
        label = member_display_label(member)
        if label:
            return label
    header = (request.headers.get("Cf-Access-Authenticated-User-Email") or "").strip()
    data = request.get_json(silent=True) or {}
    return header or str(data.get("author") or "").strip() or "studio"


# ---------------------------------------------------------------------------
# Role helpers
# ---------------------------------------------------------------------------

def normalize_role(value: str | None) -> str:
    role = (value or "member").strip().lower()
    if role not in {"viewer", "member", "manager", "admin"}:
        abort(400, description="'role' must be one of: viewer, member, manager, admin")
    return role


def upsert_member(
    *,
    email: str,
    name: str | None = None,
    role: str | None = None,
    cf_user_id: str | None = None,
    source: str = "manual",
    active: int = 1,
    bump_last_seen: bool = True,
) -> tuple[bool, bool]:
    """Return (created, was_updated). For existing rows, was_updated is only True if data (or last_seen) actually changed.

    *bump_last_seen* False: used by Access directory sync; does not set last_seen and skips UPDATE if nothing
    (name, role, active, cf id, source) would change—so bulk sync does not report fake "updated" for every user.
    """
    email_norm = (email or "").strip().lower()
    if not email_norm:
        abort(400, description="'email' is required")
    ensure_size(email_norm, 220, "email")
    if name is not None:
        ensure_size(name, 180, "name")
    role_norm = normalize_role(role) if role is not None else None
    with db() as conn:
        now = now_iso()
        row = conn.execute(
            "SELECT id, name, role, active, cf_user_id, source, last_seen_at FROM band_members WHERE email = ?",
            (email_norm,),
        ).fetchone()
        if row is not None:
            rid = int(row["id"])
            old_name, old_role = row["name"], row["role"]
            old_active, old_cf, old_src = int(row["active"] or 0), row["cf_user_id"], row["source"]
            eff_name: str | None
            if name is not None:
                eff_name = (str(name).strip() or None)
            else:
                eff_name = (str(old_name).strip() or None) if old_name is not None else None
            eff_r = normalize_role(role_norm) if role_norm is not None else str(old_role or "member")
            eff_active = int(active)
            eff_cf: str | None
            if cf_user_id is not None:
                t = str(cf_user_id).strip()
                eff_cf = t or None
            else:
                t2 = (str(old_cf).strip() or "") if old_cf is not None else ""
                eff_cf = t2 or None
            old_cf_norm = (str(old_cf).strip() or None) if old_cf is not None else None
            old_src_s = (str(old_src) if old_src is not None else "manual")
            n_src = str(source) if source is not None else old_src_s
            data_same = (
                (eff_name or "") == (str(old_name or "").strip() or "")
                and eff_r.lower() == str(old_role or "member").strip().lower()
                and eff_active == old_active
                and (eff_cf or "") == (old_cf_norm or "")
                and n_src == old_src_s
            )
            if data_same and not bump_last_seen:
                return False, False
            if int(active) == 1 and old_active != 1:
                from modules.entitlements import assert_can_add_active_member

                assert_can_add_active_member(conn, exclude_member_id=rid)
            n_ls = now
            if bump_last_seen:
                conn.execute(
                    "UPDATE band_members SET name = COALESCE(?, name), role = COALESCE(?, role), active = ?,"
                    " cf_user_id = COALESCE(?, cf_user_id), source = COALESCE(?, source), last_seen_at = ?,"
                    " updated_at = ? WHERE id = ?",
                    (name, role_norm, active, cf_user_id, source, n_ls, now, rid),
                )
            elif not data_same:
                conn.execute(
                    "UPDATE band_members SET name = COALESCE(?, name), role = COALESCE(?, role), active = ?,"
                    " cf_user_id = COALESCE(?, cf_user_id), source = COALESCE(?, source), updated_at = ?"
                    " WHERE id = ?",
                    (name, role_norm, active, cf_user_id, source, now, rid),
                )
            return False, True
        insert_role = role_norm or "member"
        if int(active) == 1:
            from modules.entitlements import assert_can_add_active_member

            assert_can_add_active_member(conn)
        conn.execute(
            "INSERT INTO band_members (email, name, role, active, cf_user_id, source, last_seen_at, created_at, updated_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (email_norm, name, insert_role, active, cf_user_id, source, now, now, now),
        )
        return True, False


# ---------------------------------------------------------------------------
# Auth guards
# ---------------------------------------------------------------------------

def require_active_non_viewer() -> None:
    member = get_current_member()
    if not member:
        abort(403, description="member role required")
    if int(member["active"] or 0) != 1:
        abort(403, description="inactive or unknown member")
    if member["role"] == "viewer":
        abort(403, description="read-only member cannot modify this resource")


def require_admin_or_manager() -> None:
    member = get_current_member()
    if not member or int(member["active"] or 0) != 1:
        abort(403, description="active member required")
    if str(member["role"] or "").strip().lower() not in {"admin", "manager"}:
        abort(403, description="admin or manager role required to manage members")


def require_saas_pro_grants_operator() -> None:
    if APP_RUNTIME != "saas":
        abort(404)
    if not SAAS_PRO_GRANTS_OPERATOR_EMAIL:
        abort(403, description="saas pro grants operator not configured")
    email = (request.headers.get("Cf-Access-Authenticated-User-Email") or "").strip().lower()
    if not email or email != SAAS_PRO_GRANTS_OPERATOR_EMAIL:
        abort(403, description="saas pro grants operator only")


def require_admin_or_bootstrap_settings() -> None:
    with db() as conn:
        admin_n = int(
            conn.execute("SELECT COUNT(*) FROM band_members WHERE active = 1 AND role = 'admin'").fetchone()[0] or 0
        )
    if admin_n == 0:
        require_active_non_viewer()
        return
    member = get_current_member()
    if not member or int(member["active"] or 0) != 1 or member["role"] != "admin":
        abort(403, description="admin role required")


def count_active_admins(conn: sqlite3.Connection) -> int:
    return int(
        conn.execute("SELECT COUNT(*) FROM band_members WHERE active = 1 AND role = 'admin'").fetchone()[0] or 0
    )


def settings_acl_for_request(conn: sqlite3.Connection) -> dict[str, bool]:
    member = get_current_member()
    if not member or int(member["active"] or 0) != 1:
        return {
            "theme_editable": False,
            "branding_identity_editable": False,
            "advanced_editable": False,
            "saas_grants_editable": False,
        }
    role = str(member["role"] or "member")
    if role == "viewer":
        return {
            "theme_editable": False,
            "branding_identity_editable": False,
            "advanced_editable": False,
            "saas_grants_editable": False,
        }
    admin_n = count_active_admins(conn)
    bootstrap = admin_n == 0
    is_admin = role == "admin"
    hdr_email = (request.headers.get("Cf-Access-Authenticated-User-Email") or "").strip().lower()
    saas_grants_editable = (
        APP_RUNTIME == "saas"
        and bool(SAAS_PRO_GRANTS_OPERATOR_EMAIL)
        and bool(hdr_email)
        and hdr_email == SAAS_PRO_GRANTS_OPERATOR_EMAIL
    )
    return {
        "theme_editable": role in {"admin", "manager", "member"},
        "branding_identity_editable": is_admin or bootstrap,
        "advanced_editable": is_admin or bootstrap,
        "saas_grants_editable": saas_grants_editable,
    }


def validate_band_key(value: str | None) -> str:
    band_key = (value or "").strip().lower()
    if not band_key:
        abort(400, description="'band_key' is required")
    if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{1,63}", band_key):
        abort(400, description="'band_key' must match [a-z0-9][a-z0-9._-]{1,63}")
    return band_key


def validate_optional_email(value: str | None, field: str) -> str | None:
    email = (value or "").strip().lower()
    if not email:
        return None
    ensure_size(email, 220, field)
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        abort(400, description=f"'{field}' is not a valid email")
    return email


def is_grant_active_now(active_flag: int, starts_at: str | None, ends_at: str | None) -> bool:
    if int(active_flag or 0) != 1:
        return False
    now = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    start_text = (starts_at or "").strip()
    end_text = (ends_at or "").strip()
    if start_text and start_text > now:
        return False
    if end_text and end_text < now:
        return False
    return True


def role_permission_flag(conn: sqlite3.Connection, key: str, default: bool) -> bool:
    raw = get_setting(conn, key)
    return parse_setting_bool(raw, default)


def social_acl_for_request(conn: sqlite3.Connection) -> dict[str, bool]:
    """Social networks: read feed (all active), publish posts, manage OAuth integration."""
    denied = {"read": False, "publish": False, "manage": False}
    member = get_current_member()
    if not member or int(member["active"] or 0) != 1:
        return denied
    role = str(member["role"] or "member").strip().lower()
    admin_n = count_active_admins(conn)
    bootstrap = admin_n == 0

    if role == "admin":
        return {"read": True, "publish": True, "manage": True}

    if bootstrap:
        manage = role != "viewer"
        publish = manage and (
            (
                role == "manager"
                and role_permission_flag(
                    conn, "advanced.role_permissions.manager_can_publish_social", False
                )
            )
            or (
                role == "member"
                and role_permission_flag(
                    conn, "advanced.role_permissions.member_can_publish_social", False
                )
            )
        )
        return {"read": True, "publish": publish, "manage": manage}

    publish = (role == "manager" and role_permission_flag(
        conn, "advanced.role_permissions.manager_can_publish_social", False
    )) or (role == "member" and role_permission_flag(
        conn, "advanced.role_permissions.member_can_publish_social", False
    ))
    return {"read": True, "publish": publish, "manage": False}


def require_social_publish(conn: sqlite3.Connection) -> None:
    acl = social_acl_for_request(conn)
    if not acl.get("publish"):
        abort(403, description="social publish permission required")


def require_social_manage(conn: sqlite3.Connection) -> None:
    acl = social_acl_for_request(conn)
    if not acl.get("manage"):
        abort(403, description="social integration manage permission required")
