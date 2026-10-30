# Windows desktop

A native-feeling desktop build for solo/offline use: the same Flask API and
SPA as the Docker image, packaged with PyInstaller behind a local [waitress](https://github.com/Pylons/waitress)
server, with your data in a per-user folder instead of a Docker volume.

## Install

1. Download `RiffbaseSetup-x.y.z.exe` from **[Releases → latest](https://github.com/AndreaOsma/Riffbase/releases/latest)**.
2. Run the installer, then open **Riffbase** — it opens your default browser at
   `http://127.0.0.1:17891`.
3. First load shows the same setup screen as Docker (admin email + password,
   band or solo artist). Everything after that runs identically to the
   self-hosted version — same features, same UI, same SQLite schema.

## Where your data lives

| | Path |
|---|---|
| Database | `%LOCALAPPDATA%\Riffbase\data\riffbase.db` |
| Logs | `%LOCALAPPDATA%\Riffbase\logs\riffbase.log` |

No internet connection is required for day-to-day use. Back up by copying
`riffbase.db` while the app is closed (or use **Ajustes → Datos** inside the
app, same export as the Docker image).

## Updates

Desktop builds aren't auto-updating. Check
**[Releases](https://github.com/AndreaOsma/Riffbase/releases)** for a newer
`RiffbaseSetup-*.exe` and install over the existing one — your data folder
is untouched by reinstalling.

## Session key

Like the Docker image, Riffbase seals login sessions with a secret key. The
desktop build generates one automatically on first run and stores it next to
your database (`%LOCALAPPDATA%\Riffbase\data\.secret_key`) — regenerated
only if that file is deleted, which would sign everyone out.

## Running from source (no installer)

Requires Python 3.11+ and Node.js 20+, from the repo root:

```powershell
npm install; npm run build
cd backend
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt -r requirements-desktop.txt
.venv\Scripts\python desktop_launcher.py
```

Building the installer yourself:

```powershell
.\deploy\scripts\build-desktop.ps1 -Version 1.1.1
```

Uses the `backend/riffbase-desktop.spec` PyInstaller spec; output lands in
`packaging/out/`.
