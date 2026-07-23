"""Song tone assets: IR uploads, preset metadata, export pack."""
from __future__ import annotations

import base64
import io
import json
import re
import zipfile
from typing import Any

from flask import abort

from modules.constants import MAX_TONE_CHAIN_JSON_BYTES, MAX_TONE_UPLOAD_BYTES
from modules.validation import ensure_size, optional_text_guarded

TONE_INSTRUMENTS = frozenset(
    {"guitar", "bass", "drums", "keyboard", "vocal", "harmonica", "other"}
)
TONE_ASSET_KINDS = frozenset({"ir", "preset_ref", "chain_notes", "sample"})
TONE_SIM_PRESETS = frozenset(
    {"clean", "crunch", "muted", "finger", "pick", "tight", "room"}
)

_DATA_URL_RE = re.compile(r"^data:([^;,]+)?(?:;base64)?,(.*)$", re.DOTALL | re.IGNORECASE)


def normalize_tone_instrument(raw: str | None) -> str:
    value = (raw or "guitar").strip().lower()
    if value in TONE_INSTRUMENTS:
        return value
    if value in {"keys", "piano", "synth"}:
        return "keyboard"
    if value in {"voice", "vocals"}:
        return "vocal"
    return "other"


def normalize_tone_asset_kind(raw: str | None) -> str:
    value = (raw or "ir").strip().lower()
    return value if value in TONE_ASSET_KINDS else "ir"


def normalize_chain_json(raw: str | dict | None) -> str:
    if raw is None or raw == "":
        return "{}"
    if isinstance(raw, dict):
        payload = raw
    else:
        try:
            payload = json.loads(str(raw))
        except json.JSONDecodeError:
            abort(400, description="invalid chain_json")
    if not isinstance(payload, dict):
        abort(400, description="chain_json must be a JSON object")
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    ensure_size(text, MAX_TONE_CHAIN_JSON_BYTES, "chain_json")
    return text


def normalize_sim_preset(raw: str | None) -> str | None:
    if raw is None:
        return None
    value = str(raw).strip().lower()
    if not value:
        return None
    return value if value in TONE_SIM_PRESETS else None


def normalize_gain(raw: object) -> float:
    try:
        gain = float(raw if raw is not None else 1.0)
    except (TypeError, ValueError):
        return 1.0
    return max(0.1, min(4.0, gain))


def tone_row_public(row: dict[str, Any]) -> dict[str, Any]:
    """List/detail shape (includes url for client preview/download)."""
    out = dict(row)
    try:
        out["chain"] = json.loads(out.pop("chain_json", "{}") or "{}")
    except json.JSONDecodeError:
        out["chain"] = {}
    return out


def encode_upload_as_data_url(payload: bytes, mime: str) -> str:
    if len(payload) > MAX_TONE_UPLOAD_BYTES:
        abort(413, description="tone file exceeds allowed size")
    safe_mime = (mime or "application/octet-stream").strip().lower()
    if not (
        safe_mime.startswith("audio/")
        or safe_mime in {"application/octet-stream", "text/plain"}
    ):
        abort(400, description="unsupported tone file format")
    return f"data:{safe_mime};base64,{base64.b64encode(payload).decode('ascii')}"


def parse_data_url(url: str) -> tuple[str, bytes]:
    match = _DATA_URL_RE.match((url or "").strip())
    if not match:
        abort(400, description="invalid tone asset url")
    mime = (match.group(1) or "application/octet-stream").strip().lower()
    raw_b64 = match.group(2) or ""
    try:
        payload = base64.b64decode(raw_b64, validate=True)
    except Exception:
        abort(400, description="invalid tone asset payload")
    return mime, payload


def safe_zip_name(label: str, asset_id: int, mime: str, file_name: str | None) -> str:
    base = (file_name or label or f"tone-{asset_id}").strip()
    base = re.sub(r"[^\w.\- +]", "_", base)[:80] or f"tone-{asset_id}"
    if "." not in base:
        if "wav" in mime:
            base += ".wav"
        elif mime.endswith("json"):
            base += ".json"
        else:
            base += ".bin"
    return f"ir/{asset_id}_{base}"


def build_tone_pack_zip(song_title: str, assets: list[dict[str, Any]]) -> bytes:
    manifest_assets: list[dict[str, Any]] = []
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        readme = (
            "Riffbase Tone Pack\n"
            "==================\n\n"
            "Import IR .wav files into Logic Pro (Space Designer / convolution) "
            "or your pedalboard editor.\n\n"
            "manifest.json lists chain metadata per asset.\n"
            "logic-import-notes.txt has per-asset hints.\n"
        )
        zf.writestr("README.txt", readme)
        logic_lines = ["Logic Pro import hints", "====================", ""]
        for row in assets:
            item = tone_row_public(dict(row))
            asset_id = int(item["id"])
            label = str(item.get("label") or f"Tone {asset_id}")
            instrument = item.get("instrument") or "guitar"
            kind = item.get("asset_kind") or "ir"
            chain = item.get("chain") if isinstance(item.get("chain"), dict) else {}
            entry: dict[str, Any] = {
                "id": asset_id,
                "label": label,
                "instrument": instrument,
                "asset_kind": kind,
                "sim_preset": item.get("sim_preset"),
                "gain": item.get("gain"),
                "source_device": item.get("source_device"),
                "notes": item.get("notes"),
                "chain": chain,
                "files": [],
            }
            url = str(item.get("url") or "")
            if url.startswith("data:") and kind in {"ir", "sample"}:
                mime, payload = parse_data_url(url)
                rel = safe_zip_name(label, asset_id, mime, item.get("file_name"))
                zf.writestr(rel, payload)
                entry["files"].append(rel)
            manifest_assets.append(entry)
            logic_lines.append(f"## {label} ({instrument})")
            if chain.get("plugins"):
                logic_lines.append(f"  Plugins: {chain.get('plugins')}")
            if chain.get("pedalboard"):
                logic_lines.append(f"  Pedalboard: {chain.get('pedalboard')}")
            if item.get("source_device"):
                logic_lines.append(f"  Source: {item.get('source_device')}")
            if item.get("notes"):
                logic_lines.append(f"  Notes: {item.get('notes')}")
            for rel in entry["files"]:
                logic_lines.append(f"  IR file: {rel}")
            logic_lines.append("")
        zf.writestr(
            "manifest.json",
            json.dumps(
                {"song_title": song_title, "assets": manifest_assets},
                ensure_ascii=False,
                indent=2,
            ),
        )
        zf.writestr("logic-import-notes.txt", "\n".join(logic_lines))
    return buf.getvalue()
