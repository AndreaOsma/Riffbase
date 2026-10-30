"""Per-track score documents (Guitar Pro 7 bytes from alphaTab) with version history.

The SPA edits an alphaTab ``Score`` and stores it as a GP7 (.gp, a zip) blob per
arrangement track. Every accepted save also lands in ``arrangement_track_doc_history``
so a band can browse and restore earlier versions. The server never parses the
file; it only checks the container signature and size.
"""

from __future__ import annotations

import hashlib
import re
import sqlite3
import unicodedata

from modules.db import now_iso

MAX_GP_BYTES = 20 * 1024 * 1024
DOC_HISTORY_KEEP = 50
MAX_DOC_LABEL = 120

_ZIP = b"PK\x03\x04"


def is_gp7_bytes(raw: bytes) -> bool:
    """GP7 (.gp) is a zip container."""
    return raw[:4] == _ZIP


def is_tab_exchange_bytes(raw: bytes) -> bool:
    """Formats accepted as a song's attached tab file: GP3-5, GPX (GP6), GP7, PowerTab, MusicXML zip."""
    if raw[:4] in (_ZIP, b"BCFZ", b"BCFS", b"ptab"):
        return True
    # GP3-5: Pascal string header "FICHIER GUITAR PRO v3.00" (length byte first).
    return raw[1:15] == b"FICHIER GUITAR"


_FILENAME_UNSAFE = re.compile(r"[^A-Za-z0-9._ ()\-]+")


def safe_download_filename(name: str, default: str = "score.gp") -> str:
    """ASCII-only, header-safe filename (no quotes, CR/LF, path separators)."""
    norm = unicodedata.normalize("NFKD", str(name or "")).encode("ascii", "ignore").decode("ascii")
    norm = _FILENAME_UNSAFE.sub("-", norm.replace("/", "-").replace("\\", "-")).strip(" .-")
    return (norm[:120] or default)


def content_disposition(name: str, default: str = "score.gp") -> str:
    return f'attachment; filename="{safe_download_filename(name, default)}"'


def parse_duration_header(value: str | None) -> int | None:
    if not value or not value.strip().isdigit():
        return None
    seconds = int(value.strip())
    return seconds if 0 < seconds <= 3600 else None


def get_doc(conn: sqlite3.Connection, track_id: int) -> sqlite3.Row | None:
    return conn.execute(
        "SELECT gp_data, revision, updated_at, updated_by FROM arrangement_track_doc WHERE track_id = ?",
        (track_id,),
    ).fetchone()


def _append_history(
    conn: sqlite3.Connection, track_id: int, data: bytes, revision: int, author: str | None, label: str | None
) -> None:
    digest = hashlib.sha256(data).hexdigest()
    last = conn.execute(
        "SELECT sha256 FROM arrangement_track_doc_history WHERE track_id = ? ORDER BY id DESC LIMIT 1",
        (track_id,),
    ).fetchone()
    if last and last["sha256"] == digest and not label:
        return
    conn.execute(
        "INSERT INTO arrangement_track_doc_history (track_id, gp_data, size_bytes, sha256, revision, author, label, created_at)"
        " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (track_id, data, len(data), digest, revision, author, label, now_iso()),
    )
    # Keep the newest N plus every labelled version (named milestones are never pruned).
    conn.execute(
        "DELETE FROM arrangement_track_doc_history WHERE track_id = ? AND label IS NULL AND id NOT IN ("
        "  SELECT id FROM arrangement_track_doc_history WHERE track_id = ? AND label IS NULL ORDER BY id DESC LIMIT ?)",
        (track_id, track_id, DOC_HISTORY_KEEP),
    )


def upsert_doc(
    conn: sqlite3.Connection,
    track_id: int,
    data: bytes,
    client_revision: int | None,
    author: str | None,
    label: str | None = None,
) -> tuple[int, bool]:
    """Optimistic-lock save. Returns (revision, ok); ok=False means the client revision is stale."""
    row = conn.execute("SELECT revision FROM arrangement_track_doc WHERE track_id = ?", (track_id,)).fetchone()
    current = int(row["revision"] or 0) if row else 0
    if client_revision is not None and client_revision != current:
        return current, False
    nxt = current + 1
    conn.execute(
        "INSERT INTO arrangement_track_doc (track_id, gp_data, size_bytes, revision, updated_at, updated_by)"
        " VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(track_id) DO UPDATE SET gp_data=excluded.gp_data,"
        " size_bytes=excluded.size_bytes, revision=excluded.revision, updated_at=excluded.updated_at,"
        " updated_by=excluded.updated_by",
        (track_id, data, len(data), nxt, now_iso(), author),
    )
    _append_history(conn, track_id, data, nxt, author, label)
    return nxt, True


def list_history(conn: sqlite3.Connection, track_id: int) -> list[dict]:
    rows = conn.execute(
        "SELECT id, revision, size_bytes, author, label, created_at FROM arrangement_track_doc_history"
        " WHERE track_id = ? ORDER BY id DESC",
        (track_id,),
    ).fetchall()
    return [dict(r) for r in rows]


def get_history_entry(conn: sqlite3.Connection, track_id: int, hid: int) -> sqlite3.Row | None:
    return conn.execute(
        "SELECT id, gp_data, revision, label, created_at FROM arrangement_track_doc_history WHERE id = ? AND track_id = ?",
        (hid, track_id),
    ).fetchone()


def label_history_entry(conn: sqlite3.Connection, track_id: int, hid: int, label: str | None) -> bool:
    cur = conn.execute(
        "UPDATE arrangement_track_doc_history SET label = ? WHERE id = ? AND track_id = ?",
        (label, hid, track_id),
    )
    return cur.rowcount > 0


def normalize_label(value: object) -> str | None:
    text = " ".join(str(value or "").split())
    return text[:MAX_DOC_LABEL] or None


def patch_song_duration_for_track(conn: sqlite3.Connection, track_id: int, seconds: int) -> None:
    row = conn.execute(
        "SELECT sa.song_id AS song_id FROM arrangement_tracks at"
        " JOIN song_arrangements sa ON sa.id = at.arrangement_id WHERE at.id = ?",
        (track_id,),
    ).fetchone()
    if row:
        conn.execute("UPDATE songs SET duration_seconds = ? WHERE id = ?", (seconds, int(row["song_id"])))
