"""Trusted-proxy (SSO) identity, roles, member upsert, and native session helpers."""
from __future__ import annotations

import re
import secrets as _secrets
import sqlite3
from datetime import datetime, timedelta, timezone
from html import escape as _escape

from flask import abort, request

from modules.constants import (
    RIFFBASE_BAND_NAME,
    RIFFBASE_INITIAL_ADMIN_EMAIL,
    RIFFBASE_PUBLIC_URL,
    RIFFBASE_TRUSTED_AUTH_HEADER,
    RIFFBASE_TRUSTED_AUTH_ID_HEADER,
    RIFFBASE_TRUSTED_AUTH_NAME_HEADER,
)
from modules.db import db, get_setting, now_iso
from modules.mailer import branded_email_html, send_email
from modules.settings_io import parse_setting_bool
from modules.validation import ensure_size

SESSION_COOKIE = "riffbase_session"
SESSION_DAYS = 30
INVITE_TOKEN_TTL_MINUTES = 60 * 24 * 7  # a week — an admin-sent invite shouldn't expire as fast as a self-requested reset link


# ---------------------------------------------------------------------------
# Trusted-proxy headers (external SSO) — see RIFFBASE_TRUSTED_AUTH_HEADER
# in modules/constants.py. Centralized here so every call site honors the
# same configurable header instead of a Cloudflare-specific one hardcoded
# in five different places (the original shape of this module).
# ---------------------------------------------------------------------------

def trusted_auth_email() -> str:
    if not RIFFBASE_TRUSTED_AUTH_HEADER:
        return ""
    return (request.headers.get(RIFFBASE_TRUSTED_AUTH_HEADER) or "").strip()


def trusted_auth_name() -> str | None:
    if not RIFFBASE_TRUSTED_AUTH_NAME_HEADER:
        return None
    return (request.headers.get(RIFFBASE_TRUSTED_AUTH_NAME_HEADER) or "").strip() or None


def trusted_auth_id() -> str | None:
    if not RIFFBASE_TRUSTED_AUTH_ID_HEADER:
        return None
    return (request.headers.get(RIFFBASE_TRUSTED_AUTH_ID_HEADER) or "").strip() or None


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
    # 2. Trusted external auth header (SSO/reverse-proxy) — match primary email or alt_email
    email = trusted_auth_email().lower()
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
    header = trusted_auth_email()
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
) -> tuple[bool, bool, int]:
    """Return (created, was_updated, member_id). For existing rows, was_updated is only True if data (or last_seen) actually changed.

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
                return False, False, rid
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
            return False, True, rid
        insert_role = role_norm or "member"
        if int(active) == 1:
            from modules.entitlements import assert_can_add_active_member

            assert_can_add_active_member(conn)
        cur = conn.execute(
            "INSERT INTO band_members (email, name, role, active, cf_user_id, source, last_seen_at, created_at, updated_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (email_norm, name, insert_role, active, cf_user_id, source, now, now, now),
        )
        return True, False, int(cur.lastrowid)


def send_member_invite_email(member_id: int, email: str) -> None:
    """Best-effort: emails a newly-added member a link to set their password.

    Reuses the same password_reset_tokens table/flow as "forgot password" —
    a brand-new member with no password set is in the same situation as
    someone who forgot theirs, just triggered by an admin instead of by the
    member themselves. Silently a no-op if Resend isn't configured for this
    instance (send_email already logs that case)."""
    token = _secrets.token_urlsafe(32)
    now = now_iso()
    expires = (
        datetime.now(timezone.utc) + timedelta(minutes=INVITE_TOKEN_TTL_MINUTES)
    ).strftime("%Y-%m-%dT%H:%M:%SZ")
    with db() as conn:
        conn.execute(
            "INSERT INTO password_reset_tokens (token, member_id, created_at, expires_at)"
            " VALUES (?, ?, ?, ?)",
            (token, member_id, now, expires),
        )
    base_url = RIFFBASE_PUBLIC_URL or f"{request.scheme}://{request.host}"
    set_password_url = f"{base_url}/?view=reset-password&token={token}"
    band_name = RIFFBASE_BAND_NAME or "Riffbase"
    send_email(
        to=email,
        subject=f"Te han añadido a {band_name} en Riffbase",
        html=branded_email_html(
            eyebrow="Cloud Beta",
            title="Ya formas parte de la banda",
            body=(
                f"Te han añadido como miembro de {_escape(band_name)} en Riffbase. "
                f"Elige tu contraseña para entrar — este enlace caduca en 7 días."
            ),
            cta_label="Elegir contraseña y entrar",
            cta_url=set_password_url,
            tagline="Tus reglas, tu rock.",
        ),
        text=(
            f"Te han añadido como miembro de {band_name} en Riffbase.\n\n"
            f"Elige tu contraseña aquí: {set_password_url}\n\n"
            f"Este enlace caduca en 7 días."
        ),
    )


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


def require_admin_manager_or_bootstrap_settings() -> None:
    """Like require_admin_or_bootstrap_settings, but a manager (not just an
    admin) can also pass — scoped to brand identity specifically, which a
    manager reasonably needs to touch without being handed full admin."""
    with db() as conn:
        admin_n = int(
            conn.execute("SELECT COUNT(*) FROM band_members WHERE active = 1 AND role = 'admin'").fetchone()[0] or 0
        )
    if admin_n == 0:
        require_active_non_viewer()
        return
    member = get_current_member()
    if (
        not member
        or int(member["active"] or 0) != 1
        or str(member["role"] or "").strip().lower() not in {"admin", "manager"}
    ):
        abort(403, description="admin or manager role required")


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
        }
    role = str(member["role"] or "member")
    if role == "viewer":
        return {
            "theme_editable": False,
            "branding_identity_editable": False,
            "advanced_editable": False,
        }
    admin_n = count_active_admins(conn)
    bootstrap = admin_n == 0
    is_admin = role == "admin"
    return {
        "theme_editable": role in {"admin", "manager", "member"},
        "branding_identity_editable": is_admin or role == "manager" or bootstrap,
        "advanced_editable": is_admin or bootstrap,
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


def seed_initial_admin_if_needed() -> None:
    """Called once at app startup (app.py, right after init_db()). A tenant
    created via riffbase.org's "create a band" flow gets its creator's email
    baked in as RIFFBASE_INITIAL_ADMIN_EMAIL at provision time — that person
    already has a central account there, so this seeds the first admin
    automatically instead of showing the manual /api/auth/setup wizard.
    password_hash stays NULL: login always goes through the central check
    in routes/auth.py's auth_login(), same as any other migrated account.
    A no-op on self-hosted instances (env var unset) or if setup already
    happened some other way (band_members not empty)."""
    if not RIFFBASE_INITIAL_ADMIN_EMAIL:
        return
    with db() as conn:
        count = int(conn.execute("SELECT COUNT(*) FROM band_members").fetchone()[0] or 0)
        if count > 0:
            return
        now = now_iso()
        conn.execute(
            "INSERT INTO band_members"
            " (email, role, active, source, last_seen_at, created_at, updated_at)"
            " VALUES (?, 'admin', 1, 'central', ?, ?, ?)",
            (RIFFBASE_INITIAL_ADMIN_EMAIL, now, now, now),
        )
