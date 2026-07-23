"""Estimate song duration (seconds) from MusicXML and song BPM."""

from __future__ import annotations

import re


def estimate_duration_seconds_from_musicxml(musicxml: str, bpm: int | None = None) -> int | None:
    text = (musicxml or "").strip()
    if not text:
        return None
    sample = text[:900_000]
    measures = len(re.findall(r"<measure[\s>]", sample, flags=re.I))
    if measures <= 0:
        return None
    safe_bpm = max(40, min(280, int(bpm) if bpm else 120))
    return max(1, round(measures * 4 * 60 / safe_bpm))


def patch_song_duration_from_track_score(conn, track_id: int, musicxml: str) -> None:
    row = conn.execute(
        """
        SELECT s.id AS song_id, s.bpm AS bpm
        FROM arrangement_tracks at
        JOIN song_arrangements sa ON sa.id = at.arrangement_id
        JOIN songs s ON s.id = sa.song_id
        WHERE at.id = ?
        """,
        (track_id,),
    ).fetchone()
    if not row:
        return
    seconds = estimate_duration_seconds_from_musicxml(musicxml, row["bpm"])
    if seconds is None:
        return
    conn.execute("UPDATE songs SET duration_seconds = ? WHERE id = ?", (seconds, int(row["song_id"])))
