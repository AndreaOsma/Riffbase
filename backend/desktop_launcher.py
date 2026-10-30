"""Riffbase desktop entrypoint — configure env, start API + static UI, show a native window."""
from __future__ import annotations

import argparse
import socket
import sys
import threading
import time
import webbrowser
from pathlib import Path

# Ensure backend root is on path when frozen or run from repo.
_BACKEND_ROOT = Path(__file__).resolve().parent
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))

from modules.desktop import configure_desktop_environment, DESKTOP_HOST, DESKTOP_PORT  # noqa: E402


def _port_in_use(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.5)
        return sock.connect_ex((host, port)) == 0


def _wait_for_port(host: str, port: int, timeout: float = 15.0) -> bool:
    """Polls until the backend actually accepts connections — opening the native
    window before then briefly shows WKWebView's own "couldn't connect" error page
    instead of the app."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if _port_in_use(host, port):
            return True
        time.sleep(0.15)
    return False


def _open_browser(url: str, delay: float = 1.2) -> None:
    time.sleep(delay)
    webbrowser.open(url)


def main() -> int:
    parser = argparse.ArgumentParser(description="Riffbase — modo escritorio")
    parser.add_argument("--no-browser", action="store_true", help="No mostrar ventana, solo arrancar el servidor")
    parser.add_argument("--port", type=int, default=None, help=f"Puerto local (default {DESKTOP_PORT})")
    args = parser.parse_args()

    static_dir = _BACKEND_ROOT / "desktop" / "static"
    info = configure_desktop_environment(
        static_dir=str(static_dir) if static_dir.is_dir() else None,
        port=args.port,
    )
    host = info["host"]
    port = int(info["port"])
    url = info["url"]

    if _port_in_use(host, port):
        print(f"Riffbase ya está en ejecución o el puerto {port} está ocupado.", file=sys.stderr)
        print(f"Abre {url} en el navegador o cierra la otra instancia.", file=sys.stderr)
        if not args.no_browser:
            webbrowser.open(url)
        return 1

    # gunicorn (the Docker image's production server) needs fork() — UNIX-only,
    # doesn't run on Windows at all. waitress is pure-Python, cross-platform, and
    # more than sufficient for a single local user.
    from waitress import serve  # noqa: E402
    from app import app  # noqa: E402

    print(f"Riffbase en {url}")
    print(f"Datos: {info['data_dir']}")

    if args.no_browser:
        # Headless/background mode — no native window, this call blocks as the server
        # itself (previous default behavior). For anyone running the desktop build as
        # a manually-connected local service instead of the normal windowed app.
        serve(app, host=host, port=port, _quiet=True)
        return 0

    # Windowed mode (default): the backend runs on its own thread instead, since
    # pywebview's native window needs the main thread for its GUI event loop (mandatory
    # on macOS/Cocoa) — the previous "open the system browser" behavior looked like a
    # website, not an installed app.
    threading.Thread(
        target=serve,
        kwargs={"app": app, "host": host, "port": port, "_quiet": True},
        daemon=True,
    ).start()
    if not _wait_for_port(host, port):
        print("El backend no respondió a tiempo — abriendo la ventana igualmente.", file=sys.stderr)

    import webview  # noqa: E402

    webview.create_window("Riffbase", url, width=1280, height=860, min_size=(760, 560))
    webview.start()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
