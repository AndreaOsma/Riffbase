# riffbase

Workspace for bands and musicians: songs, **sheet music** (MusicXML + Guitar Pro via AlphaTab), **TAB**, recordings, calendar, setlists, and rehearsal tools (metronome, section loops, teleprompter lyrics, stage mode).

Sheet music renders with [OpenSheetMusicDisplay](https://opensheetmusicdisplay.github.io/) for MusicXML and [AlphaTab](https://alphatab.net/) for Guitar Pro files (notation + TAB simultaneously). Reference audio uses [WaveSurfer.js](https://wavesurfer-js.org/).

UI available in **English** and **Spanish**.

---

## Quick start (Docker)

Pre-built image: [andreaosma/riffbase](https://hub.docker.com/r/andreaosma/riffbase) on Docker Hub.

```bash
docker pull andreaosma/riffbase:latest
docker run --rm -p 8080:8080 -v riffbase_data:/data andreaosma/riffbase:latest
```

Or build from source with Compose:

```bash
git clone <repo-url>
cd riffbase/deploy

cp .env.example .env
# Edit .env only if you want a custom port or band name.
# Defaults: port 8080, band name "Band", English UI, native login enabled.

docker compose up -d --build
```

Open `http://localhost:8080/`. On first load, a **setup screen** asks you to create the admin account (email + password, min 8 characters). That's it.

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

See [docs/DOCKER.md](docs/DOCKER.md) for branding rebuilds, health checks, and restore.

---

## Local development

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

**iOS (optional):** the `ios/` project is not in the repo. After `npm run build`, generate it locally with `npx cap sync ios` (see [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md)).

---

## Features

- **Songs** — title, type (original/cover), key, BPM, lyrics by section, recordings, images.
- **Sheet music** — MusicXML editor and viewer (OSMD). Guitar Pro files (.gp–.gp7) upload and render with notation + TAB via AlphaTab.
- **Setlists** — ordered song lists, transition notes, PDF export (tracklist + lyrics), stage mode.
- **Rehearsal** — metronome, section loops, teleprompter lyrics, score cursor sync.
- **Calendar & sessions** — events, rehearsal sessions, photos.
- **Members** — roles (admin / manager / member / viewer), instruments, native login or Cloudflare Access.
- **Albums & relations** — group songs, link external resources.

---

## Authentication

By default, native login (email + password) is enabled. On a fresh install, the first request hits the setup screen to create the initial admin account.

To disable native login (Cloudflare Access only deployments): set `RIFFBASE_NATIVE_AUTH_ENABLED=0` in the `api` environment.

---

## Documentation

| Resource | Contents |
|---|---|
| [docs/DOCKER.md](docs/DOCKER.md) | Self-hosted Docker Compose — branding, rebuild, backup, restore. |
| [docs/RUNBOOK.md](docs/RUNBOOK.md) | Operations — health checks, SQLite backup and restore. |
| [docs/STACK.md](docs/STACK.md) | Frontend stack summary. |
| [docs/saas/LICENSE-STRATEGY.md](docs/saas/LICENSE-STRATEGY.md) | Open-core / source-available licensing. |
| [docs/saas/TERMS.md](docs/saas/TERMS.md) / [PRIVACY.md](docs/saas/PRIVACY.md) | Hosted service legal drafts. |

---

## License

**Source-available** under [PolyForm Noncommercial License 1.0.0](LICENSE). You may study, self-host, and modify for non-commercial use. Managed hosting and Organization features are a separate commercial offering — see [docs/saas/LICENSE-STRATEGY.md](docs/saas/LICENSE-STRATEGY.md).

## Community

| | |
|---|---|
| Security | [SECURITY.md](SECURITY.md) |
| Contributing | [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) |
| Code of conduct | [docs/CODE_OF_CONDUCT.md](docs/CODE_OF_CONDUCT.md) |
