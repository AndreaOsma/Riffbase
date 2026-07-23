"""Request body helpers and size guards for the Studio API."""
from __future__ import annotations

import base64
import binascii
import re
from urllib.parse import parse_qs, urlparse

from flask import abort


def required_text(data: dict, field: str) -> str:
    value = str(data.get(field, "")).strip()
    if not value:
        abort(400, description=f"'{field}' is required")
    return value


def optional_text(data: dict, field: str) -> str | None:
    if field not in data:
        return None
    value = data.get(field)
    if value is None:
        return None
    text = str(value).strip()
    return text if text else None


def optional_text_limited(data: dict, field: str, max_len: int) -> str | None:
    text = optional_text(data, field)
    if text is None:
        return None
    return text[:max_len]


def optional_text_guarded(data: dict, field: str, max_len: int) -> str | None:
    text = optional_text(data, field)
    if text is None:
        return None
    if len(text) > max_len:
        abort(413, description=f"'{field}' is too large")
    return text


def required_text_guarded(data: dict, field: str, max_len: int) -> str:
    text = required_text(data, field)
    if len(text) > max_len:
        abort(413, description=f"'{field}' is too large")
    return text


def ensure_size(value: str, limit: int, field: str) -> None:
    if len(value.encode("utf-8")) > limit:
        abort(413, description=f"'{field}' is too large")


def estimate_data_url_size(value: str) -> int:
    if value.startswith("data:") and ";base64," in value:
        payload = value.split(",", 1)[1]
        try:
            return len(binascii.a2b_base64(payload))
        except (binascii.Error, ValueError):
            abort(400, description="invalid base64 payload")
    return len(value.encode("utf-8"))


def ensure_data_url_size(value: str, limit: int, field: str) -> None:
    if estimate_data_url_size(value) > limit:
        abort(413, description=f"'{field}' exceeds allowed size")


def safe_filename(value: str, fallback: str) -> str:
    text = re.sub(r"[^a-zA-Z0-9._-]+", "_", (value or "").strip()).strip("._-")
    return text or fallback


def decode_data_url(value: str) -> tuple[str, bytes] | None:
    text = (value or "").strip()
    if not text.startswith("data:") or "," not in text:
        return None
    header, payload = text.split(",", 1)
    if ";base64" not in header.lower():
        return None
    mime = (header[5:].split(";", 1)[0] or "application/octet-stream").strip().lower()
    try:
        raw = base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError):
        return None
    return mime, raw


def ext_for_mime(mime: str) -> str:
    mt = (mime or "").strip().lower()
    if mt == "image/jpeg":
        return ".jpg"
    if mt == "image/png":
        return ".png"
    if mt == "image/webp":
        return ".webp"
    if mt == "image/gif":
        return ".gif"
    if mt in {"audio/mp3", "audio/mpeg"}:
        return ".mp3"
    if mt == "audio/wav":
        return ".wav"
    if mt == "audio/ogg":
        return ".ogg"
    if mt == "audio/webm":
        return ".webm"
    if mt == "audio/aac":
        return ".aac"
    if "/" in mt:
        return f".{mt.split('/', 1)[1].split('+', 1)[0]}"
    return ".bin"


def required_data_url_guarded(data: dict, field: str, max_chars: int, max_bytes: int) -> str:
    value = required_text(data, field)
    if len(value) > max_chars:
        abort(413, description=f"'{field}' exceeds allowed size")
    ensure_data_url_size(value, max_bytes, field)
    return value


def _extract_youtube_video_id(value: str) -> str | None:
    raw = str(value or "").strip()
    if not raw:
        return None
    try:
        parsed = urlparse(raw)
    except ValueError:
        return None
    host = (parsed.netloc or "").lower()
    if host.startswith("www."):
        host = host[4:]
    if host == "youtu.be":
        candidate = (parsed.path or "").strip("/").split("/", 1)[0]
        return candidate if re.fullmatch(r"[A-Za-z0-9_-]{11}", candidate or "") else None
    if host not in {"youtube.com", "m.youtube.com", "music.youtube.com"}:
        return None
    query = parse_qs(parsed.query or "")
    if query.get("v"):
        candidate = str(query["v"][0] or "").strip()
        return candidate if re.fullmatch(r"[A-Za-z0-9_-]{11}", candidate or "") else None
    parts = [p for p in (parsed.path or "").split("/") if p]
    if len(parts) >= 2 and parts[0] in {"embed", "shorts", "live"}:
        candidate = parts[1]
        return candidate if re.fullmatch(r"[A-Za-z0-9_-]{11}", candidate or "") else None
    return None


def required_audio_source_guarded(
    data: dict,
    field: str,
    max_chars: int,
    max_bytes: int,
    max_url_len: int = 1024,
) -> str:
    value = required_text(data, field)
    if value.startswith("data:"):
        if len(value) > max_chars:
            abort(413, description=f"'{field}' exceeds allowed size")
        ensure_data_url_size(value, max_bytes, field)
        return value
    if len(value) > max_url_len:
        abort(413, description=f"'{field}' exceeds allowed size")
    if _extract_youtube_video_id(value) is None:
        abort(400, description=f"'{field}' must be a valid audio data URL or YouTube URL")
    return value


def set_if_present(data: dict, key: str, fields: list[str], values: list[object], max_len: int) -> None:
    if key not in data:
        return
    val = optional_text_guarded(data, key, max_len)
    fields.append(f"{key} = ?")
    values.append(val)
