"""Desktop mode: per-OS data dir, local SQLite path, persisted session secret.

Mirrors the same env vars the Docker all-in-one image already uses
(RIFFBASE_DB_PATH, RIFFBASE_STATIC_DIR, RIFFBASE_SECRET_KEY) — desktop mode is
just "point those at a per-user app-data directory instead of /data and
/app/static", not a separate code path in app.py/spa.py.
"""
from __future__ import annotations

import logging
import os
import secrets
import sys
from pathlib import Path
from typing import Optional

logger = logging.getLogger("riffbase.desktop")

DESKTOP_PORT = 17891
DESKTOP_HOST = "127.0.0.1"


def is_desktop_mode() -> bool:
    return os.getenv("RIFFBASE_DESKTOP", "").strip() in ("1", "true", "yes")


def _app_data_root() -> Path:
    local_app = os.getenv("LOCALAPPDATA")
    if local_app:
        return Path(local_app) / "Riffbase"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "Riffbase"
    return Path.home() / ".local" / "share" / "Riffbase"


def desktop_data_dir() -> Path:
    data = _app_data_root() / "data"
    data.mkdir(parents=True, exist_ok=True)
    return data


def desktop_logs_dir() -> Path:
    logs = _app_data_root() / "logs"
    logs.mkdir(parents=True, exist_ok=True)
    return logs


def _persisted_secret_key(data_dir: Path) -> str:
    """Generate once, reuse forever — an unset RIFFBASE_SECRET_KEY falls back to a
    fresh random one *per process* (backend/app.py), which would log a desktop
    user out on every restart. One key file per installation avoids that."""
    key_file = data_dir / ".secret_key"
    if key_file.is_file():
        existing = key_file.read_text(encoding="utf-8").strip()
        if existing:
            return existing
    value = secrets.token_hex(32)
    key_file.write_text(value, encoding="utf-8")
    try:
        key_file.chmod(0o600)
    except OSError:
        pass  # best-effort on platforms/filesystems that don't support it (e.g. some Windows setups)
    return value


def resolve_static_dir(explicit: Optional[str] = None) -> Optional[Path]:
    if explicit:
        path = Path(explicit)
        if path.is_dir():
            return path
    if getattr(sys, "frozen", False):
        bundle = Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent))
        for candidate in (
            bundle / "desktop" / "static",
            Path(sys.executable).parent / "desktop" / "static",
            Path(sys.executable).parent / "_internal" / "desktop" / "static",
        ):
            if candidate.is_dir():
                return candidate
    repo_static = Path(__file__).resolve().parent.parent / "desktop" / "static"
    if repo_static.is_dir() and any(repo_static.iterdir()):
        return repo_static
    return None


def configure_desktop_environment(static_dir: Optional[str] = None, port: Optional[int] = None) -> dict[str, str]:
    """Set env vars *before* `app.py` is imported — it reads them at import time."""
    os.environ["RIFFBASE_DESKTOP"] = "1"

    data_dir = desktop_data_dir()
    db_path = data_dir / "riffbase.db"
    os.environ["RIFFBASE_DB_PATH"] = str(db_path)
    os.environ["RIFFBASE_SECRET_KEY"] = _persisted_secret_key(data_dir)

    bind_port = str(port or DESKTOP_PORT)
    bind_host = DESKTOP_HOST

    static = resolve_static_dir(static_dir)
    if static:
        os.environ["RIFFBASE_STATIC_DIR"] = str(static)

    log_dir = desktop_logs_dir()
    log_file = log_dir / "riffbase.log"
    file_handler = logging.FileHandler(log_file, encoding="utf-8")
    file_handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
    logging.getLogger().addHandler(file_handler)
    logger.info("Desktop data: %s", data_dir)
    logger.info("Desktop static: %s", static)

    return {
        "data_dir": str(data_dir),
        "db_path": str(db_path),
        "static_dir": str(static) if static else "",
        "host": bind_host,
        "port": bind_port,
        "url": f"http://{bind_host}:{bind_port}",
    }
