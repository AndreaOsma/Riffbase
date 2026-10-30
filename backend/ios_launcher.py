"""iOS on-device entrypoint (embedded CPython via Python.xcframework) — local SQLite,
waitress on 127.0.0.1:PORT.

Mirrors Soberan's dev/apps/soberan/backend/ios_launcher.py (same embedding approach,
same PythonRunner.m glue, ios-native/ copied near-verbatim from there) adapted for
Flask/waitress instead of FastAPI/uvicorn — see desktop_launcher.py's own comment for
why waitress: gunicorn (the Docker image's production server) needs fork(), UNIX-only,
doesn't run on this embedded interpreter at all.
"""
import logging
import os
import sys

logger = logging.getLogger("riffbase.ios")

PORT = 17891
HOST = "127.0.0.1"

_started = False


def start(data_root: str) -> None:
    """Called once from the Swift/ObjC app bootstrap with a writable, app-private
    directory (NSApplicationSupportDirectory in the app's sandboxed container).
    Idempotent.

    Blocks forever running the backend, same as Soberan's ios_launcher.py and for the
    same reason: on this CPython iOS build, a thread started via threading.Thread
    reports is_alive() == True but its target never actually runs — PythonRunner.m
    already dispatches this whole call onto a background GCD queue, so blocking here
    doesn't block the UI thread regardless of whether a further Python-level thread
    would have worked.
    """
    global _started
    if _started:
        return
    _started = True

    data_dir = os.path.join(data_root, "riffbase")
    os.makedirs(data_dir, exist_ok=True)
    db_path = os.path.join(data_dir, "riffbase.db")

    os.environ["RIFFBASE_DB_PATH"] = db_path
    # Gates the CORS + cross-origin session cookie config in app.py — the WKWebView's
    # origin (capacitor://localhost) differs from this backend's (127.0.0.1:PORT),
    # unlike Docker/desktop where they share an origin and need none of this.
    os.environ["RIFFBASE_NATIVE_MODE"] = "1"

    # A normal app launch has nothing attached to read stdout/stderr — without this,
    # waitress's own request/error logging below is invisible. Same role as
    # desktop_logs_dir()'s logs/riffbase.log on Windows/macOS, not iOS-only debug code.
    log_dir = os.path.join(data_root, "logs")
    os.makedirs(log_dir, exist_ok=True)
    log_path = os.path.join(log_dir, "riffbase.log")
    log_file = open(log_path, "a", buffering=1)
    sys.stdout = log_file
    sys.stderr = log_file
    logging.basicConfig(level=logging.INFO, stream=log_file, force=True)

    from waitress import serve
    from app import app  # import alone runs init_db()

    logger.info("Riffbase backend starting on http://%s:%s (db=%s)", HOST, PORT, db_path)
    serve(app, host=HOST, port=PORT, _quiet=True)
