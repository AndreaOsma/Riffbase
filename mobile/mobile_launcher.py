"""Android on-device entrypoint (Chaquopy) — local SQLite, waitress on 127.0.0.1:PORT.

Mirrors ios_launcher.py's embedded-backend approach (same env-var wiring, Flask/
waitress instead of FastAPI/uvicorn) but resolves the data directory from Android's
app-private storage instead of an NSApplicationSupportDirectory argument, and spawns a
real threading.Thread — unlike the iOS embedding, normal Python threading works fine
under Chaquopy, so there's no need to block the calling thread here.
"""
import logging
import os
import threading

logger = logging.getLogger("riffbase.mobile")

PORT = 17891
HOST = "127.0.0.1"

_started = False


def start(files_dir: str) -> str:
    """Called once from MainApplication.onCreate() with Context.getFilesDir(). Idempotent."""
    global _started
    url = f"http://{HOST}:{PORT}"
    if _started:
        return url
    _started = True

    data_dir = os.path.join(files_dir, "riffbase")
    os.makedirs(data_dir, exist_ok=True)
    db_path = os.path.join(data_dir, "riffbase.db")

    os.environ["RIFFBASE_DB_PATH"] = db_path
    # Gates the CORS + cross-origin session cookie config in app.py — see
    # ios_launcher.py's matching comment; Android's WebView origin is
    # "https://localhost" (capacitor.config.ts has no custom android.scheme), already
    # covered by app.py's fixed native-origin allowlist alongside iOS's.
    os.environ["RIFFBASE_NATIVE_MODE"] = "1"

    def _run():
        try:
            from waitress import serve
            from app import app  # import alone runs init_db()

            logger.info("Riffbase backend starting on %s (db=%s)", url, db_path)
            serve(app, host=HOST, port=PORT, _quiet=True)
        except Exception:
            logger.exception("Riffbase backend failed to start")

    threading.Thread(target=_run, daemon=True, name="riffbase-backend").start()
    return url
