"""Optional SPA static file serving for the all-in-one Docker image.

When RIFFBASE_STATIC_DIR points at a Vite build output directory, non-API
routes serve those files (or index.html for client-side routing).
"""
from __future__ import annotations

import os
from pathlib import Path

from flask import Flask, abort, send_from_directory


def register_spa_routes(app: Flask) -> None:
    raw = (os.environ.get("RIFFBASE_STATIC_DIR") or "").strip()
    if not raw:
        return
    root = Path(raw).resolve()
    if not root.is_dir():
        return
    index = root / "index.html"
    if not index.is_file():
        return

    def _safe_file(rel: str) -> Path | None:
        if not rel or rel.endswith("/") or ".." in Path(rel).parts:
            return None
        target = (root / rel).resolve()
        try:
            target.relative_to(root)
        except ValueError:
            return None
        return target if target.is_file() else None

    @app.route("/", defaults={"path": ""})
    @app.route("/<path:path>")
    def spa_fallback(path: str):
        # API and health stay on their own handlers; this only catches leftovers.
        if path == "api" or path.startswith("api/") or path == "health":
            abort(404)
        file_path = _safe_file(path)
        if file_path is not None:
            return send_from_directory(root, path)
        return send_from_directory(root, "index.html")
