"""Band timeline: manual milestones plus auto entries from published catalog."""
from __future__ import annotations

import sqlite3
from datetime import datetime
from typing import Any


def _event_date(published_at: str | None, created_at: str | None) -> str:
    pub = (published_at or "").strip()
    if pub:
        return pub[:10]
    created = (created_at or "").strip()
    if created:
        return created[:10]
    return datetime.now().strftime("%Y-%m-%d")


def _auto_album_milestones(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = conn.execute(
        """
        SELECT
          a.id,
          a.title,
          a.album_type,
          a.published_at,
          a.created_at,
          (SELECT COUNT(*) FROM album_songs abs WHERE abs.album_id = a.id) AS track_count
        FROM albums a
        WHERE a.published = 1
        ORDER BY a.published_at ASC, a.id ASC
        """
    ).fetchall()
    out: list[dict[str, Any]] = []
    for row in rows:
        album_type = (row["album_type"] or "LP").strip()
        kind = "single_published" if album_type.lower() == "single" else "album_published"
        track_count = int(row["track_count"] or 0)
        out.append(
            {
                "id": -10_000 - int(row["id"]),
                "date": _event_date(row["published_at"], row["created_at"]),
                "title": str(row["title"] or "").strip(),
                "description": "",
                "source": "auto",
                "auto_kind": kind,
                "ref_type": "album",
                "ref_id": int(row["id"]),
                "meta": {"album_type": album_type, "track_count": track_count},
            }
        )
    return out


def _auto_song_milestones(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    """Songs published on their own (not via a published album)."""
    rows = conn.execute(
        """
        SELECT s.id, s.title, s.published_at, s.created_at
        FROM songs s
        WHERE s.published = 1
          AND NOT EXISTS (
            SELECT 1
            FROM album_songs abs
            JOIN albums a ON a.id = abs.album_id
            WHERE abs.song_id = s.id AND a.published = 1
          )
        ORDER BY s.published_at ASC, s.id ASC
        """
    ).fetchall()
    out: list[dict[str, Any]] = []
    for row in rows:
        out.append(
            {
                "id": -20_000 - int(row["id"]),
                "date": _event_date(row["published_at"], row["created_at"]),
                "title": str(row["title"] or "").strip(),
                "description": "",
                "source": "auto",
                "auto_kind": "song_published",
                "ref_type": "song",
                "ref_id": int(row["id"]),
                "meta": {},
            }
        )
    return out


def list_timeline_events(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    manual_rows = conn.execute(
        "SELECT id, date, title, description, created_at, updated_at "
        "FROM band_milestones ORDER BY date ASC, id ASC"
    ).fetchall()
    manual = [
        {
            **dict(row),
            "source": "manual",
            "auto_kind": None,
            "ref_type": None,
            "ref_id": None,
            "meta": {},
        }
        for row in manual_rows
    ]
    auto = _auto_album_milestones(conn) + _auto_song_milestones(conn)
    combined = manual + auto
    combined.sort(key=lambda item: (str(item.get("date") or ""), int(item.get("id") or 0)))
    return combined
