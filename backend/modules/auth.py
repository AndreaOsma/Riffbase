"""Cloudflare Access identity, roles, and member upsert helpers."""
from __future__ import annotations

import re
import sqlite3
from datetime import datetime, timezone

from flask import abort, request

from modules.constants import (
    APP_RUNTIME,
    SAAS_PRO_GRANTS_OPERATOR_EMAIL,
)
from modules.db import db, get_setting, now_iso
from modules.settings_io import parse_setting_bool
from modules.validation import ensure_size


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
    (name, role, active, cf id, source) would change—so bulk sync does not report fake “updated” for every user.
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
            # Effective UPDATE result (COALESCE in SQL) to decide whether to touch the row without bumping last_seen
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
        conn.execute(
            "INSERT INTO band_members (email, name, role, active, cf_user_id, source, last_seen_at, created_at, updated_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (email_norm, name, insert_role, active, cf_user_id, source, now, now, now),
        )
        return True, False


def require_active_non_viewer() -> None:
    email = (request.headers.get("Cf-Access-Authenticated-User-Email") or "").strip().lower()
    if not email:
        abort(403, description="member role required")
    with db() as conn:
        row = conn.execute(
            "SELECT role, active FROM band_members WHERE email = ?",
            (email,),
        ).fetchone()
    if not row or int(row["active"] or 0) != 1:
        abort(403, description="inactive or unknown member")
    if row["role"] == "viewer":
        abort(403, description="read-only member cannot modify this resource")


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
    email = (request.headers.get("Cf-Access-Authenticated-User-Email") or "").strip().lower()
    if not email:
        abort(403, description="admin role required")
    with db() as conn:
        row = conn.execute(
            "SELECT role, active FROM band_members WHERE email = ?",
            (email,),
        ).fetchone()
    if not row or int(row["active"] or 0) != 1 or row["role"] != "admin":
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


def get_current_member() -> sqlite3.Row | None:
    email = (request.headers.get("Cf-Access-Authenticated-User-Email") or "").strip().lower()
    if not email:
        return None
    with db() as conn:
        return conn.execute(
            "SELECT id, email, role, active FROM band_members WHERE email = ?",
            (email,),
        ).fetchone()


def role_permission_flag(conn: sqlite3.Connection, key: str, default: bool) -> bool:
    raw = get_setting(conn, key)
    return parse_setting_bool(raw, default)
