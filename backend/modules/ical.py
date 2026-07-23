"""iCal escaping and event time validation."""
from __future__ import annotations

import re
from datetime import datetime, timedelta

from flask import abort


def ical_escape(value: str | None) -> str:
    text = value or ""
    return (
        text.replace("\\", "\\\\")
        .replace("\r\n", "\n")
        .replace("\r", "\n")
        .replace("\n", "\\n")
        .replace(";", r"\;")
        .replace(",", r"\,")
    )


def parse_hhmm(value: str | None) -> int | None:
    text = (value or "").strip()
    if not text:
        return None
    m = re.fullmatch(r"([01]\d|2[0-3]):([0-5]\d)", text)
    if not m:
        abort(400, description="time fields must use HH:MM format")
    return int(m.group(1)) * 60 + int(m.group(2))


def format_place_location(name: str | None, address: str | None) -> str:
    """Same label as stored on events.location when picked from a saved place."""
    n = (name or "").strip()
    a = (address or "").strip()
    if n and a:
        return f"{n}, {a}"
    return n or a


def place_ical_location(name: str | None, address: str | None) -> str:
    """LOCATION field for subscribed calendars: address only when available."""
    a = (address or "").strip()
    if a:
        return a
    return (name or "").strip()


def build_place_location_lookup(place_rows) -> dict[str, str]:
    """Maps events.location text -> iCal LOCATION (address-only for saved places)."""
    out: dict[str, str] = {}
    for row in place_rows:
        key = format_place_location(row["name"], row["address"])
        if key:
            out[key] = place_ical_location(row["name"], row["address"])
    return out


def resolve_event_ical_location(
    stored_location: str | None,
    place_lookup: dict[str, str],
) -> str:
    loc = (stored_location or "").strip()
    if not loc:
        return loc
    return place_lookup.get(loc, loc)


def validate_event_times(
    event_type: str | None,
    _arrival: str | None,
    start: str | None,
    end: str | None,
    location: str | None = None,
    event_date: str | None = None,
    end_date: str | None = None,
) -> None:
    kind = (event_type or "").strip().lower()
    if kind in {"rehearsal", "concert"} and not (location or "").strip():
        abort(400, description="'location' is required for rehearsal and concert events")
    sta = parse_hhmm(start)
    if sta is None:
        abort(400, description="'start_time' is required")
    fin = parse_hhmm(end)
    start_day = (event_date or "").strip()
    finish_day = (end_date or start_day or "").strip() or start_day
    if start_day and finish_day and finish_day < start_day:
        abort(400, description="end_date must be on or after event_date")
    if fin is not None and start_day and finish_day and start_day == finish_day and sta > fin:
        abort(400, description="start_time must be before or equal to end_time on the same day")


def offset_end_date(
    base_event_date: str,
    base_end_date: str | None,
    occurrence_event_date: str,
) -> str | None:
    """Preserve multi-day span when shifting recurring occurrence dates."""
    end = (base_end_date or "").strip() or base_event_date
    if end <= base_event_date:
        return None
    try:
        d0 = datetime.strptime(base_event_date, "%Y-%m-%d")
        d1 = datetime.strptime(end, "%Y-%m-%d")
        occ = datetime.strptime(occurrence_event_date, "%Y-%m-%d")
    except ValueError:
        return None
    shifted = (occ + (d1 - d0)).strftime("%Y-%m-%d")
    return shifted if shifted != occurrence_event_date else None
