"""Background transcription jobs with monotonic percent + stage for polling clients."""
from __future__ import annotations

import logging
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

from modules.audio_to_musicxml import transcribe_audio_to_musicxml
from modules.constants import MAX_MUSICXML_BYTES
from modules.db import db, now_iso
from modules.transcription_history import persist_transcription_history
from modules.validation import ensure_size

logger = logging.getLogger("riffbase-api")

ProgressCb = Callable[[int, str], None]

_MAX_CONCURRENT = 2
_JOB_SEMA = threading.BoundedSemaphore(_MAX_CONCURRENT)
# Finished jobs stay fetchable long enough for users to return after leaving the tab.
_PRUNE_AFTER_SEC = 3600.0
_MAX_JOBS_STORED = 96

_lock = threading.Lock()
_jobs: dict[str, "JobRecord"] = {}


@dataclass
class JobRecord:
    id: str
    path: Path
    filename: str
    song_id: int | None
    apply: bool
    status: str  # queued | running | done | error
    percent: int
    stage: str
    error: str | None = None
    result: dict[str, Any] | None = None
    created_at: float = field(default_factory=time.time)
    finished_at: float | None = None


def _prune_finished() -> None:
    now = time.time()
    with _lock:
        to_del: list[str] = []
        for jid, j in _jobs.items():
            if j.status not in ("done", "error"):
                continue
            if j.finished_at is None:
                continue
            if now - j.finished_at > _PRUNE_AFTER_SEC:
                to_del.append(jid)
        if len(_jobs) - len(to_del) > _MAX_JOBS_STORED:
            # drop oldest finished jobs first
            finished = [(k, v) for k, v in _jobs.items() if v.status in ("done", "error") and v.finished_at]
            finished.sort(key=lambda kv: kv[1].finished_at or 0.0)
            for k, _ in finished[: max(0, len(_jobs) - _MAX_JOBS_STORED)]:
                if k not in to_del:
                    to_del.append(k)
        for k in to_del:
            rec = _jobs.pop(k, None)
            if rec and rec.path.exists():
                try:
                    rec.path.unlink()
                except OSError:
                    pass


def _progress_sink(jid: str) -> ProgressCb:
    def cb(percent: int, stage: str) -> None:
        with _lock:
            j = _jobs.get(jid)
            if not j or j.status == "error":
                return
            j.status = "running"
            j.percent = max(j.percent, min(99, int(percent)))
            j.stage = stage

    return cb


def _run_job(jid: str) -> None:
    path: Path | None = None
    try:
        with _lock:
            job = _jobs.get(jid)
            if not job:
                return
            path = job.path
            filename = job.filename
            song_id = job.song_id
            apply = job.apply
            job_created_at = job.created_at

        on_p = _progress_sink(jid)
        on_p(1, "read")
        raw = path.read_bytes()
        if not raw:
            raise ValueError("payload is empty")

        on_p(2, "validate")
        xml_text, meta = transcribe_audio_to_musicxml(raw, filename=filename, on_progress=on_p)
        ensure_size(xml_text, MAX_MUSICXML_BYTES, "musicxml")

        saved = False
        if song_id is not None and apply:
            on_p(98, "save_song")
            with db() as conn:
                conn.execute(
                    "INSERT INTO song_musicxml (song_id, musicxml, updated_at) VALUES (?, ?, ?) "
                    "ON CONFLICT(song_id) DO UPDATE SET musicxml=excluded.musicxml, updated_at=excluded.updated_at",
                    (song_id, xml_text, now_iso()),
                )
            saved = True

        result = {"ok": True, "musicxml": xml_text, "meta": meta, "saved": saved}
        fin = time.time()
        with _lock:
            j = _jobs.get(jid)
            if j:
                j.status = "done"
                j.percent = 100
                j.stage = "done"
                j.result = result
                j.finished_at = fin
        persist_transcription_history(
            external_id=jid,
            created_ts=job_created_at,
            filename=filename,
            status="done",
            meta=meta,
            musicxml=xml_text,
            song_id=song_id,
            saved_to_song=saved,
            error_message=None,
        )
    except ValueError as exc:
        _fail_job(jid, str(exc))
    except RuntimeError as exc:
        logger.warning("transcription_job_runtime_error", extra={"job": jid, "error": str(exc)})
        _fail_job(jid, str(exc), http_like=503)
    except Exception as exc:
        logger.exception("transcription_job_failed", extra={"job": jid})
        _fail_job(jid, str(exc))
    finally:
        if path is not None:
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass
        _JOB_SEMA.release()


def _fail_job(jid: str, message: str, *, http_like: int | None = None) -> None:
    fin = time.time()
    created_ts = time.time()
    filename = "audio"
    song_id: int | None = None
    with _lock:
        j = _jobs.get(jid)
        if j:
            created_ts = j.created_at
            filename = j.filename
            song_id = j.song_id
            j.status = "error"
            j.error = message
            j.stage = "error"
            j.finished_at = fin
            if http_like is not None:
                j.result = {"ok": False, "code": http_like}
            else:
                j.result = None
    meta: dict[str, Any] = {}
    if http_like is not None:
        meta["http_code"] = http_like
    persist_transcription_history(
        external_id=jid,
        created_ts=created_ts,
        filename=filename,
        status="error",
        meta=meta,
        musicxml=None,
        song_id=song_id,
        saved_to_song=False,
        error_message=message,
    )


def enqueue_transcription_job(
    raw: bytes,
    *,
    filename: str,
    song_id: int | None,
    apply: bool,
) -> str:
    """Persist bytes to a temp file, register a job, and start a worker thread. Caller must not hold locks."""
    import os
    import tempfile

    _prune_finished()
    jid = str(uuid.uuid4())
    suffix = Path(filename or "audio.wav").suffix or ".bin"
    fd, tmpp = tempfile.mkstemp(prefix="tx-", suffix=suffix)
    try:
        os.write(fd, raw)
    finally:
        os.close(fd)
    path = Path(tmpp)
    with _lock:
        _jobs[jid] = JobRecord(
            id=jid,
            path=path,
            filename=filename or "audio.wav",
            song_id=song_id,
            apply=apply,
            status="queued",
            percent=0,
            stage="queued",
        )
    threading.Thread(target=_run_job, args=(jid,), daemon=True, name=f"tx-{jid[:8]}").start()
    return jid


def try_acquire_job_slot() -> bool:
    """Non-blocking acquire of a worker slot. Release happens in ``_run_job`` finally."""
    return _JOB_SEMA.acquire(blocking=False)


def release_job_slot() -> None:
    """If job creation fails after ``try_acquire_job_slot`` but before thread owns work."""
    _JOB_SEMA.release()


def get_job_json(jid: str) -> dict[str, Any] | None:
    with _lock:
        j = _jobs.get(jid)
        if not j:
            return None
        out: dict[str, Any] = {
            "id": j.id,
            "status": j.status,
            "percent": j.percent,
            "stage": j.stage,
        }
        if j.error:
            out["error"] = j.error
            out["ok"] = False
        if j.result:
            out.update(j.result)
        return out
