"""Audio (WAV, MP3, …) or standard MIDI → MusicXML (Basic Pitch + music21, or music21 only for MIDI)."""
from __future__ import annotations

import contextlib
import io
import logging
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Callable

logger = logging.getLogger("riffbase-api")

ProgressCb = Callable[[int, str], None]

_model_lock = threading.Lock()
_cached_model: object | None = None
_cached_model_path: str | None = None


def _is_standard_midi_file(data: bytes, filename: str) -> bool:
    """Detect SMF (.mid) by extension or ``MThd`` magic header."""
    suf = Path(filename or "").suffix.lower()
    if suf in {".mid", ".midi"}:
        return True
    return len(data) >= 4 and data[:4] == b"MThd"


def _audio_duration_seconds(audio_path: Path) -> float | None:
    """Best-effort audio length in seconds (for progress ETA during Basic Pitch)."""
    try:
        import soundfile as sf  # type: ignore[import-untyped]

        info = sf.info(str(audio_path))
        if info.duration and info.duration > 0:
            return float(info.duration)
    except Exception:
        return None
    return None


def _midi_bytes_to_musicxml(
    data: bytes,
    *,
    filename: str = "score.mid",
    on_progress: ProgressCb | None = None,
) -> tuple[str, dict[str, Any]]:
    """Convert Standard MIDI bytes to MusicXML (no ML stack; only music21)."""
    try:
        from music21 import converter
    except ImportError as exc:
        raise RuntimeError(
            "MIDI import requires music21. Install optional packages (e.g. requirements-transcription.txt)."
        ) from exc
    if not data:
        raise ValueError("midi_bytes is empty")
    if on_progress:
        on_progress(8, "decode_midi")
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(filename or "in.mid").name
        mid_path = Path(tmp) / (base if Path(base).suffix.lower() in {".mid", ".midi"} else "in.mid")
        if mid_path.suffix.lower() not in {".mid", ".midi"}:
            mid_path = mid_path.with_suffix(".mid")
        mid_path.write_bytes(data)
        xml_path = Path(tmp) / "out.musicxml"
        try:
            stream = converter.parse(str(mid_path))
            if on_progress:
                on_progress(55, "musicxml_convert")
            stream.write("musicxml", fp=str(xml_path))
        except Exception as exc:
            logger.exception("midi_to_musicxml_failed")
            raise RuntimeError(f"MIDI to MusicXML conversion failed: {exc}") from exc
        if on_progress:
            on_progress(92, "finalize")
        xml_text = xml_path.read_text(encoding="utf-8")
    parts = getattr(stream, "parts", None) or []
    meta: dict[str, Any] = {
        "source": "midi",
        "parts": len(parts) if parts else 1,
    }
    return xml_text, meta


def _resolve_model_path() -> Path:
    """Prefer bundled ONNX weights so TensorFlow is not required."""
    try:
        import onnxruntime  # noqa: F401

        from basic_pitch import FilenameSuffix, build_icassp_2022_model_path

        path = build_icassp_2022_model_path(FilenameSuffix.onnx)
        if path.exists():
            return path
    except ImportError:
        pass
    try:
        from basic_pitch import ICASSP_2022_MODEL_PATH

        return Path(ICASSP_2022_MODEL_PATH)
    except ImportError as exc:
        raise RuntimeError(
            "basic-pitch is not installed. Add transcription dependencies to the image "
            "(see requirements-transcription.txt and Dockerfile)."
        ) from exc


def _get_model(model_path: Path) -> object:
    global _cached_model, _cached_model_path
    key = str(model_path.resolve())
    with _model_lock:
        if _cached_model is not None and _cached_model_path == key:
            return _cached_model
        from basic_pitch.inference import Model

        _cached_model = Model(key)
        _cached_model_path = key
        return _cached_model


def _audio_bytes_to_musicxml_via_basic_pitch(
    audio_bytes: bytes,
    *,
    filename: str = "audio.wav",
    onset_threshold: float = 0.5,
    frame_threshold: float = 0.3,
    minimum_note_length_ms: float = 127.70,
    midi_tempo: float = 120,
    on_progress: ProgressCb | None = None,
) -> tuple[str, dict[str, Any]]:
    try:
        from basic_pitch.inference import predict
        from music21 import converter
    except ImportError as exc:
        raise RuntimeError(
            "Audio transcription is not available. Install optional packages "
            "(requirements-transcription.txt + pip install --no-deps basic-pitch==0.4.0)."
        ) from exc

    suffix = Path(filename or "audio.wav").suffix.lower()
    if suffix not in {".wav", ".mp3", ".flac", ".ogg", ".m4a", ".aac", ".webm"}:
        suffix = ".wav"

    model_path = _resolve_model_path()
    if on_progress:
        on_progress(12, "load_model")
    model = _get_model(model_path)

    with tempfile.TemporaryDirectory() as tmp:
        in_path = Path(tmp) / f"input{suffix}"
        in_path.write_bytes(audio_bytes)
        if on_progress:
            on_progress(15, "prepare")
        mid_path = Path(tmp) / "out.mid"
        xml_path = Path(tmp) / "out.musicxml"
        dur = _audio_duration_seconds(in_path)
        if dur is None:
            dur = max(30.0, min(300.0, len(audio_bytes) / 80_000.0))
        eta = max(45.0, min(600.0, float(dur) * 3.0))
        stop = threading.Event()

        def _tick_predict_progress() -> None:
            t0 = time.monotonic()
            while not stop.wait(0.35):
                elapsed = time.monotonic() - t0
                ratio = min(1.0, elapsed / eta)
                tick = 22 + int(58 * ratio)
                if on_progress:
                    on_progress(min(81, tick), "predict")

        tick_thr = threading.Thread(target=_tick_predict_progress, name="bp-progress", daemon=True)
        tick_thr.start()
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                _, midi_data, note_events = predict(
                    str(in_path),
                    model,
                    onset_threshold=onset_threshold,
                    frame_threshold=frame_threshold,
                    minimum_note_length=minimum_note_length_ms,
                    midi_tempo=midi_tempo,
                )
        except Exception as exc:
            logger.exception("basic_pitch_predict_failed")
            raise RuntimeError(f"Transcription failed: {exc}") from exc
        finally:
            stop.set()
            tick_thr.join(timeout=2.0)

        if on_progress:
            on_progress(84, "write_midi")
        midi_data.write(str(mid_path))
        try:
            if on_progress:
                on_progress(88, "musicxml_convert")
            stream = converter.parse(str(mid_path))
            stream.write("musicxml", fp=str(xml_path))
        except Exception as exc:
            logger.exception("midi_to_musicxml_failed")
            raise RuntimeError(f"MIDI to MusicXML conversion failed: {exc}") from exc

        if on_progress:
            on_progress(95, "finalize")
        xml_text = xml_path.read_text(encoding="utf-8")

    meta: dict[str, Any] = {
        "source": "audio",
        "note_events": len(note_events),
        "midi_instruments": len(midi_data.instruments),
        "model_path": str(model_path),
    }
    return xml_text, meta


def transcribe_audio_to_musicxml(
    audio_bytes: bytes,
    *,
    filename: str = "audio.wav",
    onset_threshold: float = 0.5,
    frame_threshold: float = 0.3,
    minimum_note_length_ms: float = 127.70,
    midi_tempo: float = 120,
    on_progress: ProgressCb | None = None,
) -> tuple[str, dict[str, Any]]:
    """
    Turn **WAV / MP3 / FLAC / …** (audio) or **Standard MIDI** (``.mid`` / ``.midi`` / ``MThd`` header)
    into a MusicXML string plus a small metadata dict.

    - **Audio**: Spotify Basic Pitch → MIDI → MusicXML (needs full transcription stack).
    - **MIDI**: direct conversion with music21 only (no Basic Pitch / ONNX).

    ``filename`` helps choose decoder suffix for audio and output names for MIDI.
    """
    if not audio_bytes:
        raise ValueError("payload is empty")
    if on_progress:
        on_progress(1, "validate")
    if _is_standard_midi_file(audio_bytes, filename):
        return _midi_bytes_to_musicxml(audio_bytes, filename=filename, on_progress=on_progress)
    return _audio_bytes_to_musicxml_via_basic_pitch(
        audio_bytes,
        filename=filename,
        onset_threshold=onset_threshold,
        frame_threshold=frame_threshold,
        minimum_note_length_ms=minimum_note_length_ms,
        midi_tempo=midi_tempo,
        on_progress=on_progress,
    )
