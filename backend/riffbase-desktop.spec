# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller spec for Riffbase Windows desktop (folder bundle)."""
from pathlib import Path

backend = Path(SPECPATH)
static = backend / "desktop" / "static"
version_file = backend / "desktop" / "VERSION"

datas = []
if version_file.is_file():
    datas.append((str(version_file), "desktop"))
if static.is_dir() and any(static.iterdir()):
    datas.append((str(static), "desktop/static"))

hiddenimports = [
    "waitress",
    "flask_limiter",
    "werkzeug.middleware.proxy_fix",
]

a = Analysis(
    ["desktop_launcher.py"],
    pathex=[str(backend)],
    binaries=[],
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="Riffbase",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    icon=None,
)
coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name="Riffbase",
)
