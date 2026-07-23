"""Seat limits and plan entitlements for SaaS band instances."""
from __future__ import annotations

import sqlite3

from flask import abort

from modules.auth import is_grant_active_now
from modules.constants import APP_RUNTIME, SAAS_SEAT_LIMIT, RIFFBASE_BAND_KEY

DEFAULT_COMMUNITY_SEATS = 5


def _parse_seat_limit(raw: str) -> int | None:
    text = (raw or "").strip()
    if not text:
        return None
    try:
        value = int(text)
    except ValueError:
        return None
    if value < 1 or value > 500:
        return None
    return value


def get_seat_limit(conn: sqlite3.Connection) -> int | None:
    if APP_RUNTIME != "saas":
        return None
    env_limit = _parse_seat_limit(SAAS_SEAT_LIMIT)
    if env_limit is not None:
        return env_limit
    band_key = (RIFFBASE_BAND_KEY or "").strip().lower()
    if band_key:
        row = conn.execute(
            "SELECT seats, active, starts_at, ends_at FROM saas_pro_grants WHERE band_key = ?",
            (band_key,),
        ).fetchone()
        if row and is_grant_active_now(int(row["active"] or 0), row["starts_at"], row["ends_at"]):
            return int(row["seats"] or DEFAULT_COMMUNITY_SEATS)
    return DEFAULT_COMMUNITY_SEATS


def count_active_seats(conn: sqlite3.Connection) -> int:
    row = conn.execute("SELECT COUNT(*) FROM band_members WHERE active = 1").fetchone()
    return int(row[0] or 0) if row else 0


def assert_can_add_active_member(conn: sqlite3.Connection, *, exclude_member_id: int | None = None) -> None:
    limit = get_seat_limit(conn)
    if limit is None:
        return
    if exclude_member_id is not None:
        row = conn.execute("SELECT active FROM band_members WHERE id = ?", (exclude_member_id,)).fetchone()
        if row and int(row["active"] or 0) == 1:
            return
    if count_active_seats(conn) >= limit:
        abort(403, description=f"seat limit reached ({limit})")


def read_entitlements(conn: sqlite3.Connection) -> dict[str, object]:
    limit = get_seat_limit(conn)
    active = count_active_seats(conn)
    return {
        "runtime": APP_RUNTIME,
        "band_key": RIFFBASE_BAND_KEY or None,
        "seat_limit": limit,
        "seats_active": active,
        "seats_available": None if limit is None else max(0, limit - active),
    }
