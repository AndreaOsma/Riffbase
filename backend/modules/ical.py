"""iCal escaping and event time validation."""
from __future__ import annotations

import re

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


def validate_event_times(
    event_type: str | None,
    _arrival: str | None,
    start: str | None,
    end: str | None,
    location: str | None = None,
) -> None:
    kind = (event_type or "").strip().lower()
    if kind in {"rehearsal", "concert"} and not (location or "").strip():
        abort(400, description="'location' is required for rehearsal and concert events")
    sta = parse_hhmm(start)
    if sta is None:
        abort(400, description="'start_time' is required")
    fin = parse_hhmm(end)
    if fin is not None and sta > fin:
        abort(400, description="start_time must be before or equal to end_time")
