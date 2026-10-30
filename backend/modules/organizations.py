"""Organization workspace for SaaS control-plane (multi-band fleet)."""
from __future__ import annotations

import json
import re
import sqlite3
import urllib.request

from flask import abort

from modules.auth import validate_band_key, validate_optional_email
from modules.db import now_iso
from modules.validation import ensure_size

# Seat limits: 0 = unlimited (columns are NOT NULL; SAAS_SEAT_LIMIT=0 also means no cap).
# Community matches what riffbase.org promises: any band, free, no member limit.
PLAN_LIMITS: dict[str, dict[str, int]] = {
    "community": {"bands": 1, "seats_per_band": 0},
    "organization": {"bands": 25, "seats_per_band": 0},
}

VALID_ORG_ROLES = {"org_owner", "org_admin", "band_admin"}
VALID_BAND_STATUSES = {"pending", "active", "suspended", "archived"}


def validate_org_slug(value: str | None) -> str:
    slug = (value or "").strip().lower()
    if not slug:
        abort(400, description="'slug' is required")
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{1,48}", slug):
        abort(400, description="'slug' must match [a-z0-9][a-z0-9-]{1,48}")
    return slug


def normalize_org_role(raw: object) -> str:
    role = str(raw or "org_admin").strip().lower()
    return role if role in VALID_ORG_ROLES else "org_admin"


def get_org_member(conn: sqlite3.Connection, email: str, org_id: int | None = None) -> sqlite3.Row | None:
    """Active membership of `email`: in `org_id` when given, else the user's first org."""
    sql = """
        SELECT m.*, o.slug AS org_slug, o.name AS org_name, o.plan_tier, o.band_limit,
               o.seat_limit_per_band, o.active AS org_active
        FROM organization_members m
        JOIN organizations o ON o.id = m.org_id
        WHERE lower(trim(m.email)) = ? AND m.active = 1 AND o.active = 1
    """
    params: list[object] = [(email or "").strip().lower()]
    if org_id is not None:
        sql += " AND m.org_id = ?"
        params.append(int(org_id))
    sql += " ORDER BY m.id ASC LIMIT 1"
    return conn.execute(sql, params).fetchone()


def require_org_role(
    conn: sqlite3.Connection, email: str, allowed: set[str], org_id: int | None = None
) -> sqlite3.Row:
    """Abort 403 unless `email` holds one of `allowed` in `org_id` (or in their first org
    when `org_id` is None — only for endpoints that act on "my organization")."""
    row = get_org_member(conn, email, org_id)
    if not row:
        abort(403, description="organization membership required")
    if str(row["role"] or "") not in allowed:
        abort(403, description="insufficient organization role")
    return row


def create_organization(
    conn: sqlite3.Connection,
    *,
    slug: str,
    name: str,
    owner_email: str,
    owner_name: str | None,
    plan_tier: str = "community",
) -> dict[str, object]:
    slug_norm = validate_org_slug(slug)
    owner = (owner_email or "").strip().lower()
    if not owner:
        abort(400, description="owner_email is required")
    ensure_size(owner, 220, "owner_email")
    limits = PLAN_LIMITS.get(plan_tier, PLAN_LIMITS["community"])
    now = now_iso()
    try:
        cur = conn.execute(
            """
            INSERT INTO organizations
              (slug, name, plan_tier, band_limit, seat_limit_per_band, active, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 1, ?, ?)
            """,
            (slug_norm, name, plan_tier, limits["bands"], limits["seats_per_band"], now, now),
        )
    except sqlite3.IntegrityError:
        abort(409, description="organization slug already exists")
    org_id = int(cur.lastrowid)
    conn.execute(
        """
        INSERT INTO organization_members (org_id, email, name, role, active, created_at, updated_at)
        VALUES (?, ?, ?, 'org_owner', 1, ?, ?)
        """,
        (org_id, owner, owner_name, now, now),
    )
    return read_organization(conn, org_id)


def read_organization(conn: sqlite3.Connection, org_id: int) -> dict[str, object]:
    row = conn.execute("SELECT * FROM organizations WHERE id = ?", (org_id,)).fetchone()
    if not row:
        abort(404)
    bands = conn.execute(
        "SELECT * FROM organization_bands WHERE org_id = ? ORDER BY created_at DESC",
        (org_id,),
    ).fetchall()
    members = conn.execute(
        "SELECT id, email, name, role, active, created_at FROM organization_members WHERE org_id = ? ORDER BY role DESC, email ASC",
        (org_id,),
    ).fetchall()
    return {
        **dict(row),
        "bands": [dict(b) for b in bands],
        "members": [dict(m) for m in members],
    }


def list_organizations_for_email(conn: sqlite3.Connection, email: str) -> list[dict[str, object]]:
    rows = conn.execute(
        """
        SELECT o.id, o.slug, o.name, o.plan_tier, o.active, m.role
        FROM organization_members m
        JOIN organizations o ON o.id = m.org_id
        WHERE lower(trim(m.email)) = ? AND m.active = 1
        ORDER BY o.name ASC
        """,
        ((email or "").strip().lower(),),
    ).fetchall()
    return [dict(r) for r in rows]


def add_organization_band(
    conn: sqlite3.Connection,
    *,
    org_id: int,
    band_key: str,
    band_name: str,
    instance_url: str,
    seat_limit: int | None = None,
) -> dict[str, object]:
    org = conn.execute("SELECT band_limit, seat_limit_per_band FROM organizations WHERE id = ?", (org_id,)).fetchone()
    if not org:
        abort(404)
    count = int(
        conn.execute(
            "SELECT COUNT(*) FROM organization_bands WHERE org_id = ? AND status != 'archived'",
            (org_id,),
        ).fetchone()[0]
        or 0
    )
    if count >= int(org["band_limit"] or 1):
        abort(403, description="organization band limit reached")
    key = validate_band_key(band_key)
    url = (instance_url or "").strip()
    if not url.startswith("http"):
        abort(400, description="instance_url must be an absolute http(s) URL")
    seats = seat_limit if seat_limit is not None else int(org["seat_limit_per_band"] or 0)
    now = now_iso()
    try:
        cur = conn.execute(
            """
            INSERT INTO organization_bands
              (org_id, band_key, band_name, instance_url, seat_limit, status, stats_json, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 'pending', '{}', ?, ?)
            """,
            (org_id, key, band_name, url, seats, now, now),
        )
    except sqlite3.IntegrityError:
        abort(409, description="band_key already exists in this organization")
    row = conn.execute("SELECT * FROM organization_bands WHERE id = ?", (cur.lastrowid,)).fetchone()
    return dict(row)


def update_band_status(conn: sqlite3.Connection, band_id: int, status: str) -> dict[str, object]:
    if status not in VALID_BAND_STATUSES:
        abort(400, description="invalid band status")
    now = now_iso()
    fields = ["status = ?", "updated_at = ?"]
    values: list[object] = [status, now]
    if status == "active":
        fields.append("provisioned_at = ?")
        values.append(now)
    values.append(band_id)
    conn.execute(f"UPDATE organization_bands SET {', '.join(fields)} WHERE id = ?", values)
    row = conn.execute("SELECT * FROM organization_bands WHERE id = ?", (band_id,)).fetchone()
    if not row:
        abort(404)
    return dict(row)


def sync_band_stats(conn: sqlite3.Connection, band_id: int) -> dict[str, object]:
    row = conn.execute("SELECT * FROM organization_bands WHERE id = ?", (band_id,)).fetchone()
    if not row:
        abort(404)
    url = str(row["instance_url"] or "").rstrip("/")
    stats: dict[str, object] = {"reachable": False}
    try:
        req = urllib.request.Request(f"{url}/api/health", headers={"Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=8) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
            stats["reachable"] = bool(payload.get("ok"))
            stats["health"] = payload
    except Exception as exc:
        stats["error"] = str(exc)[:200]
    now = now_iso()
    conn.execute(
        "UPDATE organization_bands SET stats_json = ?, updated_at = ? WHERE id = ?",
        (json.dumps(stats, ensure_ascii=True), now, band_id),
    )
    out = dict(row)
    out["stats"] = stats
    out["updated_at"] = now
    return out


def organization_reporting(conn: sqlite3.Connection, org_id: int) -> dict[str, object]:
    bands = conn.execute(
        "SELECT id, band_key, band_name, instance_url, seat_limit, status, stats_json, provisioned_at FROM organization_bands WHERE org_id = ?",
        (org_id,),
    ).fetchall()
    members_count = int(
        conn.execute("SELECT COUNT(*) FROM organization_members WHERE org_id = ? AND active = 1", (org_id,)).fetchone()[0]
        or 0
    )
    active_bands = sum(1 for b in bands if str(b["status"]) == "active")
    pending_bands = sum(1 for b in bands if str(b["status"]) == "pending")
    return {
        "org_id": org_id,
        "members_active": members_count,
        "bands_total": len(bands),
        "bands_active": active_bands,
        "bands_pending": pending_bands,
        "bands": [
            {
                **dict(b),
                "stats": json.loads(str(b["stats_json"] or "{}") or "{}"),
            }
            for b in bands
        ],
    }


def invite_org_member(
    conn: sqlite3.Connection,
    *,
    org_id: int,
    email: str,
    name: str | None,
    role: str,
) -> dict[str, object]:
    email_norm = validate_optional_email(email, "email")
    if not email_norm:
        abort(400, description="email is required")
    role_norm = normalize_org_role(role)
    if role_norm == "org_owner":
        abort(400, description="cannot invite as org_owner")
    now = now_iso()
    existing = conn.execute(
        "SELECT id FROM organization_members WHERE org_id = ? AND lower(trim(email)) = ?",
        (org_id, email_norm),
    ).fetchone()
    if existing:
        conn.execute(
            "UPDATE organization_members SET name = COALESCE(?, name), role = ?, active = 1, updated_at = ? WHERE id = ?",
            (name, role_norm, now, int(existing["id"])),
        )
        row = conn.execute("SELECT * FROM organization_members WHERE id = ?", (int(existing["id"]),)).fetchone()
    else:
        cur = conn.execute(
            """
            INSERT INTO organization_members (org_id, email, name, role, active, created_at, updated_at)
            VALUES (?, ?, ?, ?, 1, ?, ?)
            """,
            (org_id, email_norm, name, role_norm, now, now),
        )
        row = conn.execute("SELECT * FROM organization_members WHERE id = ?", (cur.lastrowid,)).fetchone()
    return dict(row)
