"""Persist completed or failed audio/MIDI → MusicXML jobs for the Tools history UI."""
from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from typing import Any

from modules.constants import MAX_TEXT_SHORT
from modules.db import db, now_iso

logger = logging.getLogger("riffbase-api")


def _iso_from_unix(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def persist_transcription_history(
    *,
    external_id: str,
    created_ts: float,
    filename: str,
    status: str,
    meta: dict[str, Any] | None,
    musicxml: str | None,
    song_id: int | None,
    saved_to_song: bool,
    error_message: str | None,
) -> None:
    """Insert one row; ``external_id`` is the async job UUID. Ignores duplicate ids."""
    finished = now_iso()
    created = _iso_from_unix(created_ts)
    safe_name = (filename or "audio")[:512]
    err = (error_message or "")[:MAX_TEXT_SHORT] or None
    meta_json = json.dumps(meta or {}, separators=(",", ":"))
    try:
        with db() as conn:
            conn.execute(
                """
                INSERT INTO transcription_history (
                  external_id, created_at, finished_at, filename, status,
                  song_id, saved_to_song, error_message, musicxml, meta_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    external_id,
                    created,
                    finished,
                    safe_name,
                    status,
                    song_id,
                    1 if saved_to_song else 0,
                    err,
                    musicxml,
                    meta_json,
                ),
            )
    except Exception:
        logger.exception("transcription_history_insert_failed", extra={"external_id": external_id})
