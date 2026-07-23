"""Match band members to songs via lyrics voices and arrangement tracks."""
from __future__ import annotations

import json
import re
import sqlite3
from typing import Any


_TRACK_INSTRUMENTS = frozenset({"guitar", "bass", "drums", "keyboard", "other"})
_GENERIC_TRACK_LABEL = re.compile(
    r"^(guitar|bass|drums|keyboard|other|main)(\s+\d+)?$",
    re.IGNORECASE,
)


def _member_names(member: dict[str, Any]) -> list[str]:
    out: list[str] = []
    name = str(member.get("name") or "").strip()
    if name:
        out.append(name)
    email = str(member.get("email") or "").strip()
    if email and "@" in email:
        local = email.split("@", 1)[0].replace(".", " ").replace("_", " ").replace("-", " ")
        local = " ".join(local.split())
        if local and local.lower() not in {n.lower() for n in out}:
            out.append(local)
    return out


def _name_in_text(needle: str, haystack: str) -> bool:
    n = needle.strip().lower()
    h = haystack.strip().lower()
    if not n or not h:
        return False
    if n in h:
        return True
    return any(part and part in h for part in n.split())


def _lyrics_voice_parts(lyrics_raw: object, names: list[str]) -> bool:
    if not lyrics_raw or not names:
        return False
    try:
        parsed = json.loads(lyrics_raw if isinstance(lyrics_raw, str) else json.dumps(lyrics_raw))
    except (TypeError, json.JSONDecodeError):
        return False
    if not isinstance(parsed, list):
        return False
    for sec in parsed:
        if not isinstance(sec, dict):
            continue
        voice = str(sec.get("voice") or "").strip()
        if not voice or voice.lower() == "all":
            continue
        for part in voice.split(","):
            part_norm = part.strip().lower()
            if not part_norm:
                continue
            for name in names:
                if part_norm == name.strip().lower() or _name_in_text(name, part):
                    return True
    return False


def _track_assigned_to_member(
    instrument: str,
    display_name: str | None,
    names: list[str],
    member_instruments: set[str],
) -> bool:
    label = str(display_name or "").strip()
    inst = str(instrument or "").strip().lower()
    if inst not in _TRACK_INSTRUMENTS:
        inst = "other"

    if label:
        for name in names:
            if _name_in_text(name, label):
                return True
        if not _GENERIC_TRACK_LABEL.match(label):
            return False

    if inst in member_instruments:
        return True
    return False


def _track_has_part(row: sqlite3.Row) -> bool:
    score = str(row["musicxml"] or "").strip()
    tab = str(row["tab_text"] or "").strip()
    return bool(score or tab)


def list_member_song_contributions(conn: sqlite3.Connection, member: dict[str, Any]) -> list[dict[str, Any]]:
    names = _member_names(member)
    instruments_raw = member.get("instruments") if isinstance(member.get("instruments"), list) else []
    member_instruments = {
        str(i).strip().lower()
        for i in instruments_raw
        if str(i).strip().lower() in _TRACK_INSTRUMENTS
    }
    legacy = str(member.get("instrument") or "").strip().lower()
    if legacy in _TRACK_INSTRUMENTS:
        member_instruments.add(legacy)

    song_rows = conn.execute(
        """
        SELECT
          s.id,
          s.title,
          s.key_center,
          s.lyrics,
          (SELECT image_url FROM song_images i WHERE i.song_id = s.id AND i.is_primary = 1 LIMIT 1) AS primary_image,
          (SELECT a.cover_url FROM albums a JOIN album_songs abs ON a.id = abs.album_id WHERE abs.song_id = s.id LIMIT 1) AS album_cover
        FROM songs s
        ORDER BY s.title COLLATE NOCASE ASC
        """
    ).fetchall()

    track_rows = conn.execute(
        """
        SELECT
          sa.song_id,
          at.instrument,
          at.display_name,
          sc.musicxml,
          tb.tab_text
        FROM song_arrangements sa
        JOIN arrangement_tracks at ON at.arrangement_id = sa.id AND at.enabled = 1
        LEFT JOIN arrangement_track_score sc ON sc.track_id = at.id
        LEFT JOIN arrangement_track_tab tb ON tb.track_id = at.id
        WHERE sa.is_default = 1
        """
    ).fetchall()

    tracks_by_song: dict[int, list[sqlite3.Row]] = {}
    for tr in track_rows:
        sid = int(tr["song_id"])
        tracks_by_song.setdefault(sid, []).append(tr)

    out: list[dict[str, Any]] = []
    for song in song_rows:
        sid = int(song["id"])
        parts: set[str] = set()
        if _lyrics_voice_parts(song["lyrics"], names):
            parts.add("voice")

        for tr in tracks_by_song.get(sid, []):
            if not _track_has_part(tr):
                continue
            inst = str(tr["instrument"] or "other").strip().lower()
            if inst not in _TRACK_INSTRUMENTS:
                inst = "other"
            if _track_assigned_to_member(inst, tr["display_name"], names, member_instruments):
                parts.add(inst)

        if not parts:
            continue
        out.append(
            {
                "id": sid,
                "title": song["title"] or "",
                "key_center": song["key_center"] or "",
                "primary_image": song["primary_image"] or "",
                "album_cover": song["album_cover"] or "",
                "parts": sorted(parts, key=lambda p: ("voice" != p, p)),
            }
        )

    return out
