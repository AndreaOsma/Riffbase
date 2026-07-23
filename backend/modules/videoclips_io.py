"""Video clips: link parsing, list query, and display labels."""
from __future__ import annotations

import sqlite3

from flask import abort, request

from modules.validation import optional_text_guarded

VIDEO_CLIPS_LIST_SQL = """
SELECT vc.*,
  s.title AS song_title,
  sl.title AS setlist_title,
  e.title AS event_title,
  e.event_date AS event_date
FROM video_clips vc
LEFT JOIN songs s ON s.id = vc.song_id
LEFT JOIN setlists sl ON sl.id = vc.setlist_id
LEFT JOIN events e ON e.id = vc.event_id
"""


def infer_link_type(row: dict[str, object]) -> str:
    if row.get("song_id"):
        return "song"
    if row.get("event_id"):
        return "event"
    if row.get("setlist_id"):
        return "setlist"
    return "none"


def compute_display_title(row: dict[str, object]) -> str:
    title = str(row.get("title") or "").strip()
    if title:
        return title
    song_title = str(row.get("song_title") or "").strip()
    if song_title:
        return song_title
    event_title = str(row.get("event_title") or "").strip()
    if event_title:
        event_date = str(row.get("event_date") or "").strip()
        return f"{event_title} ({event_date})" if event_date else event_title
    setlist_title = str(row.get("setlist_title") or "").strip()
    if setlist_title:
        return setlist_title
    return ""


VALID_CLIP_KINDS = {"performance", "venue", "other", "videoclip"}
VALID_YOUTUBE_AIR_STATUSES = {"on_air", "not_on_air"}


def normalize_clip_kind(raw: object) -> str:
    text = str(raw or "performance").strip().lower()
    return text if text in VALID_CLIP_KINDS else "performance"


def normalize_youtube_air_status(raw: object, *, source_type: str) -> str:
    if str(source_type or "").strip().lower() == "youtube":
        return "on_air"
    text = str(raw or "").strip().lower()
    return text if text in VALID_YOUTUBE_AIR_STATUSES else "not_on_air"


def row_to_api(row: sqlite3.Row) -> dict[str, object]:
    data = dict(row)
    data["link_type"] = infer_link_type(data)
    data["display_title"] = compute_display_title(data)
    data["clip_kind"] = normalize_clip_kind(data.get("clip_kind"))
    data["youtube_air_status"] = normalize_youtube_air_status(
        data.get("youtube_air_status"), source_type=str(data.get("source_type") or "")
    )
    return data


def _parse_positive_id(raw: object, field: str) -> int | None:
    if raw is None or raw == "":
        return None
    try:
        value = int(raw)
    except (TypeError, ValueError):
        abort(400, description=f"'{field}' must be a positive integer")
    if value <= 0:
        abort(400, description=f"'{field}' must be a positive integer")
    return value


def _field_value(data: dict, key: str) -> object:
    if key in data:
        return data.get(key)
    if request.form:
        return request.form.get(key)
    return None


def parse_videoclip_links(data: dict) -> tuple[int | None, int | None, int | None]:
    link_type = str(_field_value(data, "link_type") or "none").strip().lower()
    song_id = _parse_positive_id(_field_value(data, "song_id"), "song_id")
    setlist_id = _parse_positive_id(_field_value(data, "setlist_id"), "setlist_id")
    event_id = _parse_positive_id(_field_value(data, "event_id"), "event_id")

    if link_type == "song":
        if not song_id:
            abort(400, description="'song_id' is required when link_type is song")
        setlist_id = None
        event_id = None
    elif link_type == "setlist":
        if not setlist_id:
            abort(400, description="'setlist_id' is required when link_type is setlist")
        song_id = None
        event_id = None
    elif link_type == "event":
        if not event_id:
            abort(400, description="'event_id' is required when link_type is event")
        song_id = None
        setlist_id = None
    elif link_type in {"", "none", "general"}:
        song_id = None
        setlist_id = None
        event_id = None
    else:
        abort(400, description="'link_type' must be one of: none, song, setlist, event")

    set_count = sum(1 for x in (song_id, setlist_id, event_id) if x)
    if set_count > 1:
        abort(400, description="only one of song_id, setlist_id, or event_id may be set")
    return song_id, setlist_id, event_id


def parse_optional_clip_title(data: dict) -> str:
    raw = optional_text_guarded(data, "title", 180)
    return (raw or "").strip()


def parse_optional_captured_at(data: dict) -> str | None:
    raw = optional_text_guarded(data, "captured_at", 40)
    text = (raw or "").strip()
    return text or None


def parse_optional_location_label(data: dict) -> str | None:
    raw = optional_text_guarded(data, "location_label", 240)
    text = (raw or "").strip()
    return text or None


def parse_optional_poster_url(data: dict) -> str | None:
    from modules.validation import decode_data_url, ensure_data_url_size

    raw = _field_value(data, "poster_url")
    if raw is None or raw == "":
        return None
    text = str(raw).strip()
    if not text.startswith("data:image/"):
        return None
    ensure_data_url_size(text, 400_000, "poster_url")
    parsed = decode_data_url(text)
    if not parsed:
        return None
    mime, _payload = parsed
    if not mime.startswith("image/"):
        return None
    return text


def list_videoclips(
    conn: sqlite3.Connection,
    *,
    kind: str | None,
    link: str | None,
    air: str | None,
) -> list[dict[str, object]]:
    clauses: list[str] = []
    values: list[object] = []
    if kind and kind != "all":
        clauses.append("vc.clip_kind = ?")
        values.append(normalize_clip_kind(kind))
    if air in VALID_YOUTUBE_AIR_STATUSES:
        clauses.append("vc.youtube_air_status = ?")
        values.append(air)
    if link == "song":
        clauses.append("vc.song_id IS NOT NULL")
    elif link == "setlist":
        clauses.append("vc.setlist_id IS NOT NULL")
    elif link == "event":
        clauses.append("vc.event_id IS NOT NULL")
    elif link in {"none", "general"}:
        clauses.append("vc.song_id IS NULL AND vc.setlist_id IS NULL AND vc.event_id IS NULL")
    where = f" WHERE {' AND '.join(clauses)}" if clauses else ""
    sql = f"{VIDEO_CLIPS_LIST_SQL}{where} ORDER BY vc.created_at DESC, vc.id DESC"
    rows = conn.execute(sql, values).fetchall()
    return [row_to_api(r) for r in rows]


def assert_link_targets_exist(
    conn: sqlite3.Connection,
    *,
    song_id: int | None,
    setlist_id: int | None,
    event_id: int | None,
) -> None:
    if song_id is not None:
        if conn.execute("SELECT 1 FROM songs WHERE id = ?", (song_id,)).fetchone() is None:
            abort(404, description="song not found")
    if setlist_id is not None:
        if conn.execute("SELECT 1 FROM setlists WHERE id = ?", (setlist_id,)).fetchone() is None:
            abort(404, description="setlist not found")
    if event_id is not None:
        if conn.execute("SELECT 1 FROM events WHERE id = ?", (event_id,)).fetchone() is None:
            abort(404, description="event not found")
