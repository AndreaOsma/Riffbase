"""Alternative login emails per band member (Cloudflare Access / history resolution)."""
from __future__ import annotations

import sqlite3

from flask import abort

from modules.auth import validate_optional_email
from repositories.sqlite import now_iso


def _normalize_alt_list(raw: list | None) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for item in raw or []:
        email = str(item or "").strip().lower()
        if not email or email in seen:
            continue
        validate_optional_email(email, "alt_email")
        seen.add(email)
        out.append(email)
    return out


def fetch_alt_emails_map(conn: sqlite3.Connection, member_ids: list[int]) -> dict[int, list[str]]:
    if not member_ids:
        return {}
    placeholders = ",".join("?" * len(member_ids))
    rows = conn.execute(
        f"""
        SELECT member_id, email
        FROM band_member_alt_emails
        WHERE member_id IN ({placeholders})
        ORDER BY member_id ASC, id ASC
        """,
        member_ids,
    ).fetchall()
    out: dict[int, list[str]] = {mid: [] for mid in member_ids}
    for row in rows:
        mid = int(row["member_id"])
        out.setdefault(mid, []).append(str(row["email"] or "").strip().lower())
    return out


def replace_member_alt_emails(
    conn: sqlite3.Connection,
    member_id: int,
    raw_emails: list | None,
) -> list[str]:
    """Replace all alternative emails for a member. Returns normalized list."""
    row = conn.execute("SELECT email FROM band_members WHERE id = ?", (member_id,)).fetchone()
    if row is None:
        abort(404)
    primary = str(row["email"] or "").strip().lower()
    emails = _normalize_alt_list(raw_emails)

    for email in emails:
        if email == primary:
            abort(400, description="alternative email cannot match primary email")
        other = conn.execute(
            "SELECT id FROM band_members WHERE lower(trim(email)) = ? AND id != ?",
            (email, member_id),
        ).fetchone()
        if other is not None:
            abort(409, description="email already used as primary for another member")

    conn.execute("DELETE FROM band_member_alt_emails WHERE member_id = ?", (member_id,))
    ts = now_iso()
    for email in emails:
        try:
            conn.execute(
                "INSERT INTO band_member_alt_emails (member_id, email, created_at) VALUES (?, ?, ?)",
                (member_id, email, ts),
            )
        except sqlite3.IntegrityError:
            abort(409, description="email already used as alternative for another member")

    legacy = emails[0] if emails else None
    conn.execute(
        "UPDATE band_members SET alt_email = ?, updated_at = ? WHERE id = ?",
        (legacy, ts, member_id),
    )
    return emails
