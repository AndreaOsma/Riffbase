# Riffbase

Workspace for bands and solo artists: songs, **sheet music** (MusicXML + Guitar Pro via AlphaTab), **TAB**, recordings, calendar, setlists, and rehearsal tools (metronome, section loops, teleprompter lyrics, stage mode).

- **Backend:** Flask (Python 3.11) + SQLite
- **Frontend:** Vite + TypeScript
- **Login:** built-in (email + password), or point it at your own SSO/reverse-proxy (Authelia, Authentik, oauth2-proxy, Tailscale Serve, Cloudflare Access, ...)
- **Code:** [github.com/AndreaOsma/Riffbase](https://github.com/AndreaOsma/Riffbase)
- **Docker Hub:** [andreaosma/riffbase](https://hub.docker.com/r/andreaosma/riffbase)

UI available in **English** and **Spanish**. 🇪🇸 [Leer en español](README.es.md)

Sheet music renders with [OpenSheetMusicDisplay](https://opensheetmusicdisplay.github.io/) for MusicXML and [AlphaTab](https://alphatab.net/) for Guitar Pro files (notation + TAB simultaneously). Reference audio uses [WaveSurfer.js](https://wavesurfer-js.org/). The TAB editor adapts parts of [Escala](https://github.com/gallegretti/escala) (MIT) — see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

## 📥 Quick download

| | Platform | |
|:---:|---|---|
| 🐳 | **Docker / self-host** | `docker run --rm -p 8080:8080 -v riffbase_data:/data andreaosma/riffbase:latest` |
| 🪟 | **Windows** | [**Download installer**](https://github.com/AndreaOsma/Riffbase/releases/latest) — `RiffbaseSetup-x.y.z.exe` |

Details for each path (data, updates, requirements) below ↓

---

## Choose how to use it

| Path | For | Data |
|---|---|---|
| [🐳 Docker / self-host](#-self-hosted-docker) | Server for a band or solo artist, always-on, shared by everyone | SQLite in a Docker volume |
| [🪟 Windows (installer)](#-windows-desktop) | Solo daily use, no server to run | SQLite in `%LOCALAPPDATA%\Riffbase\` |
| [🛠️ Development](#️-development) | Changing code | SQLite local dev file |

---

<a id="-self-hosted-docker"></a>
## 🐳 Self-hosted (Docker)

Pre-built image: [andreaosma/riffbase](https://hub.docker.com/r/andreaosma/riffbase) on Docker Hub — SPA + API in a single container, port **8080**.

```bash
docker pull andreaosma/riffbase:latest
docker run --rm -p 8080:8080 -v riffbase_data:/data andreaosma/riffbase:latest
```

Or build from source with Compose:

```bash
git clone https://github.com/AndreaOsma/Riffbase.git
cd Riffbase/deploy

cp .env.example .env
# Edit .env only if you want a custom port or band name.
# Defaults: port 8080, band name "Band", English UI, native login enabled.

docker compose up -d --build
```

Open `http://localhost:8080/`. On first load, a **setup screen** asks you to create the admin account (email + password, min 8 characters) and pick **band or solo artist** mode. That's it.

**Useful defaults (no `.env` changes needed to get started):**

| Setting | Default |
|---|---|
| Port | 8080 |
| Band name | Band |
| Login | Native (email + password) |
| Data | SQLite in a named Docker volume |

To stop: `docker compose down`. Data persists in the volume across restarts. To back up the database:

```bash
docker compose cp riffbase:/data/riffbase.db ./riffbase-backup.db
```

See [docs/DOCKER.md](docs/DOCKER.md) for branding rebuilds, health checks, and restore; [docs/RUNBOOK.md](docs/RUNBOOK.md) for scheduled backups.

---

<a id="-windows-desktop"></a>
## 🪟 Windows (desktop)

Installer: **[Releases → latest](https://github.com/AndreaOsma/Riffbase/releases/latest)** (tag `v*`, e.g. `v1.1.1`)

1. Download `RiffbaseSetup-x.y.z.exe`.
2. Install and open **Riffbase** — opens your browser at `http://127.0.0.1:17891`.
3. Same setup screen as Docker. Data in `%LOCALAPPDATA%\Riffbase\data\` — no internet needed day-to-day.

No auto-updater — check [Releases](https://github.com/AndreaOsma/Riffbase/releases) for a newer installer when you want one; your data folder survives reinstalling.

Full guide (backup, session key, running from source): **[docs/desktop-windows.md](docs/desktop-windows.md)**

---

<a id="️-development"></a>
## 🛠️ Development

**Requirements:** Node.js 20+, Python 3.11+.

```bash
# Frontend
cp .env.example .env
npm install
npm run dev        # http://localhost:5173

# Backend (separate terminal)
cd backend
pip install -r requirements.txt
RIFFBASE_DB_PATH=./dev.db flask run --port 8080
```

The Vite dev server proxies `/api/` and `/auth/` to `:8080`. Configuration variables are documented in `.env.example` and consumed in `src/config.ts`.

### Validate before pushing

```bash
# Frontend — type-checks as part of the production build
npm run build

# Backend
cd backend
.venv/bin/python -m pytest -q
```

**Tests:** `npm test` runs the editor/import/export unit tests (vitest). The accessibility gate
(axe-core, WCAG 2.2 AA, day + night, 320px reflow) runs against a fresh instance — CI does it on
every deploy and blocks on any violation:

```bash
npm i --no-save playwright@1.63.0 @axe-core/playwright@4.13.0 && npx playwright install chromium
BASE_URL=http://127.0.0.1:8080 node e2e/a11y.mjs
```

**Mobile (optional, Capacitor):** neither `ios/` nor `android/` projects are committed. After `npm run build`, generate them locally with `npx cap sync ios` / `npx cap sync android` — see [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md). `CAP_REMOTE_URL` controls which server the native shell talks to (defaults to the bundled build's own API base if unset).

---

## Features

| Area | What's there |
|---|---|
| **Songs** | Title, type (original/cover), key, BPM, lyrics by section, recordings, images |
| **Sheet music** | MusicXML editor and viewer (OSMD). Guitar Pro files (`.gp`–`.gp7`) upload and render with notation + TAB via AlphaTab |
| **TAB editor** | Guitar Pro / TuxGuitar-style editor for guitar and bass tracks, built on AlphaTab: click or type frets, note values, techniques (hammer-on, slides, bends, vibrato, palm mute, harmonics…), chords, repeats, section markers, tunings, capo, multiple tracks, undo/redo, on-screen fret pad on phones. Saved per track as Guitar Pro 7 with full version history (preview, restore, named versions). Import GP3–7, GPX, MusicXML, CapXML, TuxGuitar; export GP7, MIDI, WAV, PDF, AlphaTex. Player with speed, loop selection, metronome, count-in and track mixer |
| **Setlists** | Ordered song lists, transition notes, PDF export (tracklist + lyrics), stage mode |
| **Rehearsal** | Metronome, section loops, teleprompter lyrics, score cursor sync |
| **Calendar & sessions** | Events, rehearsal sessions, photos |
| **Members** | Roles (admin / manager / member / viewer), instruments, avatar, native login or your own SSO. Works equally well for a solo artist with a manager or collaborators as for a full band |
| **Band or solo artist** | Pick your workspace type during setup (or later in Settings) — adapts copy across the app: "Band name" vs. "Artist name", "Band Members" vs. "Team" |
| **Albums & relations** | Group songs, link external resources |

---

## Authentication

By default, native login (email + password) is enabled. On a fresh install, the first request hits the setup screen to create the initial admin account.

**Forgot your password?** Click "Forgot your password?" on the login screen — it emails a reset link if [email is configured](#email-optional--password-reset). No email set up, or locked out entirely? Reset it directly from the container, no SMTP required:

```bash
docker compose exec riffbase flask list-members       # find the right email
docker compose exec riffbase flask reset-password you@example.com newpassword123
```

(Using the standalone image instead of Compose? `docker exec -it <container> flask reset-password ...`.)

Every member can also manage their **own** name, instruments, avatar (visible to the whole band), alternative emails, and password/email from their profile page — no admin needed for that.

<a id="email-optional--password-reset"></a>
### Email (optional — password reset)

Set these in the `api` environment to send real reset emails via [Resend](https://resend.com):

| Variable | Purpose |
|---|---|
| `RIFFBASE_RESEND_API_KEY` | Your Resend API key. Unset = reset requests are accepted but no email sends (use the CLI reset above instead). |
| `RIFFBASE_RESEND_FROM` | Sender, e.g. `Your Band <hello@yourdomain.com>`. Defaults to a riffbase.org address. |

### External SSO / reverse-proxy authentication

Already have Authelia, Authentik, oauth2-proxy, Tailscale Serve, or Cloudflare Access in front of Riffbase? Point these at whatever header your proxy injects with the authenticated user's email — Riffbase trusts it as-is, so only put Riffbase behind a proxy that guarantees the header can't be set by the client directly:

| Variable | Default | Purpose |
|---|---|---|
| `RIFFBASE_TRUSTED_AUTH_HEADER` | `Cf-Access-Authenticated-User-Email` | Header carrying the authenticated email. |
| `RIFFBASE_TRUSTED_AUTH_NAME_HEADER` | `Cf-Access-Authenticated-User-Name` | Optional: display name header. |
| `RIFFBASE_TRUSTED_AUTH_ID_HEADER` | `Cf-Access-Authenticated-User-Id` | Optional: stable user id header. |

The first person to show up this way (or through native setup) becomes admin automatically; anyone after that starts as a regular member. Usually paired with `RIFFBASE_NATIVE_AUTH_ENABLED=0` to hide the native login form entirely, but native login can stay on alongside SSO too — whichever the visitor completes first wins.

---

## Documentation

| Resource | Contents |
|---|---|
| [docs/DOCKER.md](docs/DOCKER.md) | Self-hosted Docker Compose — branding, rebuild, backup, restore. |
| [docs/desktop-windows.md](docs/desktop-windows.md) | Windows installer — data path, backup, updates, running from source. |
| [docs/RUNBOOK.md](docs/RUNBOOK.md) | Operations — health checks, SQLite backup and restore. |
| [docs/STACK.md](docs/STACK.md) | Frontend stack summary. |
| [docs/PRIVACY.md](docs/PRIVACY.md) | Self-hosted privacy policy — where your data lives. |
| [docs/saas/TERMS.md](docs/saas/TERMS.md) / [saas/PRIVACY.md](docs/saas/PRIVACY.md) | Hosted service legal drafts (managed offering, not self-host). |

---

## License

**Source-available** under [PolyForm Noncommercial License 1.0.0](LICENSE). You may study, self-host, and modify for non-commercial use.

## Community

| | |
|---|---|
| Security | [SECURITY.md](SECURITY.md) |
| Contributing | [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) |
| Code of conduct | [docs/CODE_OF_CONDUCT.md](docs/CODE_OF_CONDUCT.md) |
