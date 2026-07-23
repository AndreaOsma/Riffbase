"""ZIP package for PRO / SGAE-style work registration (human-readable filenames)."""

from __future__ import annotations

import io
import json
import zipfile
from datetime import datetime, timezone
from typing import Any

from modules.validation import decode_data_url, ext_for_mime, safe_filename

MISSING_LABELS_ES: dict[str, str] = {
    "title": "Título de la canción",
    "song_type": "Tipo (Original / Cover)",
    "lyrics": "Letra escrita",
    "lyrics_finalized": "Marcar «Letra finalizada» en Configuración",
    "audio_master": "Grabación marcada como master",
    "music_proof": "Grabación master o partitura (al menos una)",
    "authors": "Autores y porcentajes (recomendado)",
    "cover_art": "Portada (opcional para la SGAE)",
}

def _row_get(row: Any, key: str, default: Any = None) -> Any:
    try:
        val = row[key]
        return default if val is None and default is not None else val
    except (KeyError, IndexError, TypeError):
        return default


AUTHOR_ROLE_LABELS_ES: dict[str, str] = {
    "music": "Música",
    "lyrics": "Letra",
    "music_lyrics": "Música y letra",
    "arrangement": "Arreglo",
}


def normalize_registration_authors_json(value: Any) -> str:
    if value is None:
        return "[]"
    if isinstance(value, str):
        raw = value.strip()
        if not raw:
            return "[]"
        try:
            parsed = json.loads(raw)
        except Exception:
            raise ValueError("registration_authors_json must be valid JSON array")
        if not isinstance(parsed, list):
            raise ValueError("registration_authors_json must be a JSON array")
        return json.dumps(parse_registration_authors(json.dumps(parsed)), ensure_ascii=False)
    if isinstance(value, list):
        cleaned = parse_registration_authors(json.dumps(value))
        return json.dumps(cleaned, ensure_ascii=False)
    raise ValueError("registration_authors_json must be a JSON array")


def parse_registration_authors(raw: str | None) -> list[dict[str, Any]]:
    text = (raw or "").strip()
    if not text:
        return []
    try:
        parsed = json.loads(text)
    except Exception:
        return []
    if not isinstance(parsed, list):
        return []
    out: list[dict[str, Any]] = []
    for item in parsed:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "").strip()
        if not name:
            continue
        role = str(item.get("role") or "music_lyrics").strip().lower()
        if role not in AUTHOR_ROLE_LABELS_ES:
            role = "music_lyrics"
        try:
            percent = int(item.get("percent") if item.get("percent") is not None else 0)
        except (TypeError, ValueError):
            percent = 0
        percent = max(0, min(100, percent))
        out.append({"name": name[:120], "role": role, "percent": percent})
    return out


def format_duration_human(seconds: int | None) -> str:
    if seconds is None or seconds < 0:
        return "—"
    minutes, secs = divmod(int(seconds), 60)
    if minutes <= 0:
        return f"{secs} s"
    return f"{minutes} min {secs:02d} s"


def build_lyrics_plaintext(raw: str) -> str:
    text = (raw or "").strip()
    if not text:
        return ""
    try:
        parsed = json.loads(text)
    except Exception:
        return text
    if not isinstance(parsed, list):
        return text
    chunks: list[str] = []
    for sec in parsed:
        if not isinstance(sec, dict):
            continue
        stype = str(sec.get("type") or "?").upper()
        voice = str(sec.get("voice") or "").strip()
        header = f"[{stype}{' · ' + voice.upper() if voice else ''}]"
        body = str(sec.get("text") or "")
        chunks.append(f"{header}\n{body}".strip())
    return "\n\n".join(chunks).strip()


def assess_registration_readiness(
    song: Any,
    recordings: list[Any],
    images: list[Any],
    musicxml: str,
    licensing_cfg: dict[str, Any] | None,
) -> dict[str, Any]:
    has_lyrics = bool((song["lyrics"] or "").strip())
    lyrics_finalized = int(song["lyrics_finalized"] or 0) == 1
    has_master = any(str(r["recording_type"] or "take").strip().lower() == "master" for r in recordings)
    has_any_recording = len(recordings) > 0
    has_score = bool((musicxml or "").strip())
    has_cover = len(images) > 0
    has_title = bool((song["title"] or "").strip())
    has_type = bool((song["song_type"] or "").strip())
    authors = parse_registration_authors(_row_get(song, "registration_authors_json"))
    has_authors = len(authors) > 0

    missing_keys: list[str] = []
    if not has_title:
        missing_keys.append("title")
    if not has_type:
        missing_keys.append("song_type")
    if not has_lyrics:
        missing_keys.append("lyrics")
    if not lyrics_finalized:
        missing_keys.append("lyrics_finalized")
    if not has_master and not has_score:
        missing_keys.append("music_proof")
    elif not has_master:
        missing_keys.append("audio_master")
    if not has_authors:
        missing_keys.append("authors")

    check_ready = (
        has_title
        and has_type
        and has_lyrics
        and lyrics_finalized
        and (has_master or has_score)
    )

    lic = licensing_cfg if isinstance(licensing_cfg, dict) else {}
    return {
        "check_ready_for_registration": check_ready,
        "missing_keys": missing_keys,
        "missing_labels_es": [MISSING_LABELS_ES.get(k, k) for k in missing_keys],
        "has_lyrics": has_lyrics,
        "lyrics_finalized": lyrics_finalized,
        "has_master": has_master,
        "has_any_recording": has_any_recording,
        "has_score": has_score,
        "has_cover": has_cover,
        "has_authors": has_authors,
        "authors": authors,
        "licensing_rights_owner": str(lic.get("rights_owner_default") or ""),
        "licensing_contact_email": str(lic.get("contact_email_default") or ""),
        "licensing_pro": str(lic.get("pro_default") or ""),
        "licensing_notes": str(lic.get("notes_default") or ""),
    }


def _authors_lines(authors: list[dict[str, Any]]) -> list[str]:
    if not authors:
        return ["(Añade autores en la ficha de la canción o en el formulario de la SGAE)"]
    lines: list[str] = []
    for a in authors:
        role_label = AUTHOR_ROLE_LABELS_ES.get(str(a.get("role") or ""), str(a.get("role") or ""))
        pct = a.get("percent")
        pct_txt = f" — {pct}%" if pct is not None else ""
        lines.append(f"- {a.get('name', '')} ({role_label}){pct_txt}")
    return lines


def build_readme_txt(song_title: str, pro_name: str) -> str:
    society = pro_name.strip() or "tu sociedad de autores (p. ej. SGAE)"
    return "\n".join(
        [
            "PAQUETE PARA REGISTRAR TU CANCIÓN",
            "================================",
            "",
            f"Canción: {song_title}",
            "",
            "Este ZIP NO envía nada automáticamente a la SGAE ni a ningún registrador.",
            "Te sirve para tener todo junto y subirlo o copiarlo en la web de tu sociedad.",
            "",
            "PASOS RECOMENDADOS:",
            f"1. Entra en la web de {society} con tu usuario de socio.",
            "2. Busca «Registro de obras» o «Declaración de obra».",
            "3. Abre «04 - Resumen para el formulario.txt» y copia los datos campo a campo.",
            "4. Adjunta «01 - Letra.txt» si la obra lleva letra.",
            "5. Adjunta «02 - Grabacion-master» (audio) y/o «03 - Partitura.musicxml».",
            "6. Si hay coautores, cada uno debe firmar en la plataforma de la sociedad.",
            "",
            "ARCHIVOS EN ESTA CARPETA:",
            "- 01 - Letra.txt",
            "- 02 - Grabacion-master.* (si existe)",
            "- 03 - Partitura.musicxml (si existe)",
            "- 04 - Resumen para el formulario.txt",
            "- Opcional - Guitar Pro.* / Opcional - Portada.*",
            "",
            "¿Dudas? Consulta la ayuda oficial de tu sociedad de autores.",
            "",
        ]
    )


def build_resumen_txt(song: Any, readiness: dict[str, Any]) -> str:
    authors = readiness.get("authors") or []
    genre = str(_row_get(song, "registration_genre", "") or "").strip()
    duration = format_duration_human(_row_get(song, "duration_seconds"))
    song_type = str(song["song_type"] or "").strip()
    cover_note = "Sí, es adaptación/cover — necesitarás autorización del original en la SGAE." if song_type.lower() == "cover" else "Obra original (según tipo indicado en Riffbase)."

    lines = [
        "RESUMEN PARA EL FORMULARIO DE REGISTRO",
        "========================================",
        "",
        "Copia estos datos en la declaración de obra de tu sociedad de autores.",
        "",
        f"TÍTULO DE LA OBRA: {song['title'] or ''}",
        f"GÉNERO: {genre or 'Canción (o el que elijas en el formulario)'}",
        f"DURACIÓN APROXIMADA: {duration}",
        f"TIPO EN RIFFBASE: {song_type or '—'}",
        f"NOTA SOBRE COVERS: {cover_note}",
        "",
        "AUTORES Y REPARTO (completar o revisar en la web de la sociedad):",
        *_authors_lines(authors),
        "",
        "DATOS DEL ESTUDIO / TITULAR (desde Ajustes de Riffbase):",
        f"- Titular habitual: {readiness.get('licensing_rights_owner') or '—'}",
        f"- Email de contacto: {readiness.get('licensing_contact_email') or '—'}",
        f"- Sociedad de autores: {readiness.get('licensing_pro') or '—'}",
        f"- Notas: {readiness.get('licensing_notes') or '—'}",
        "",
        "DATOS TÉCNICOS (referencia):",
        f"- Tonalidad: {song['key_center'] or '—'}",
        f"- Tempo (BPM): {_row_get(song, 'bpm') if _row_get(song, 'bpm') is not None else '—'}",
        "",
        "ESTADO DE ESTE PAQUETE:",
        f"- Listo para registrar: {'SÍ' if readiness.get('check_ready_for_registration') else 'NO (faltan datos)'}",
    ]
    missing = readiness.get("missing_labels_es") or []
    if missing:
        lines.append("- Pendiente: " + "; ".join(missing))
    else:
        lines.append("- Pendiente: nada crítico según Riffbase")
    lines.extend(
        [
            "",
            "ARCHIVOS QUE DEBES ADJUNTAR EN LA WEB:",
            "- 01 - Letra.txt (si hay letra)",
            "- 02 - Grabacion-master (audio de referencia)",
            "- 03 - Partitura.musicxml (si no envías solo audio)",
            "",
        ]
    )
    return "\n".join(lines)


def build_registration_zip(
    *,
    sid: int,
    song: Any,
    images: list[Any],
    recordings: list[Any],
    musicxml: str,
    gp_row: Any | None,
    licensing_cfg: dict[str, Any] | None,
) -> tuple[bytes, str]:
    readiness = assess_registration_readiness(song, recordings, images, musicxml, licensing_cfg)
    bundle_timestamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    slug_base = safe_filename(str(song["slug"] or song["title"] or f"song-{sid}"), f"song-{sid}")
    folder = f"{slug_base}-para-registrar"
    zip_filename = f"{slug_base}_para-registrar.zip"

    bundle = io.BytesIO()
    with zipfile.ZipFile(bundle, "w", compression=zipfile.ZIP_DEFLATED) as zf:

        def put(name: str, data: str | bytes) -> None:
            zf.writestr(f"{folder}/{name}", data)

        pro_name = str(readiness.get("licensing_pro") or "")
        put("LEEME - que hacer despues.txt", build_readme_txt(str(song["title"] or ""), pro_name))
        put("04 - Resumen para el formulario.txt", build_resumen_txt(song, readiness))

        lyrics_text = build_lyrics_plaintext(str(song["lyrics"] or ""))
        if lyrics_text:
            put("01 - Letra.txt", lyrics_text)

        master_recs = [r for r in recordings if str(r["recording_type"] or "take").strip().lower() == "master"]
        audio_candidates = master_recs or recordings[:1]
        embedded_master = False
        for rec in audio_candidates:
            parsed = decode_data_url(str(rec["url"] or ""))
            if not parsed:
                continue
            mime, raw = parsed
            ext = ext_for_mime(mime)
            put(f"02 - Grabacion-master{ext}", raw)
            embedded_master = True
            break

        if readiness["has_score"]:
            put("03 - Partitura.musicxml", musicxml)

        if gp_row and gp_row["gp_data"]:
            gp_name = safe_filename(str(gp_row["filename"] or "partitura.gp"), "partitura.gp")
            if not gp_name.lower().endswith((".gp", ".gp3", ".gp4", ".gp5", ".gpx", ".gp7")):
                gp_name = f"{gp_name}.gp"
            put(f"Opcional - Guitar Pro - {gp_name}", bytes(gp_row["gp_data"]))

        for img in images:
            if int(img["is_primary"] or 0) != 1:
                continue
            parsed = decode_data_url(str(img["image_url"] or ""))
            if not parsed:
                break
            mime, raw = parsed
            ext = ext_for_mime(mime)
            put(f"Opcional - Portada{ext}", raw)
            break

        manifest = {
            "exported_at": bundle_timestamp,
            "song_id": sid,
            "title": song["title"] or "",
            "ready_for_registration": readiness["check_ready_for_registration"],
            "missing": readiness["missing_keys"],
            "files_included": {
                "lyrics": bool(lyrics_text),
                "master_audio": embedded_master,
                "score": readiness["has_score"],
                "guitar_pro": bool(gp_row and gp_row["gp_data"]),
            },
        }
        put("_manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))

    bundle.seek(0)
    return bundle.getvalue(), zip_filename
