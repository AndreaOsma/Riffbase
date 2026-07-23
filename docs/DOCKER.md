# Docker (self-hosted)

One image runs the Vite SPA and the Flask API (Gunicorn) on port **8080**.
SQLite lives in the named volume `riffbase_data` at `/data/riffbase.db`.

## Quick run

From `deploy/`:

```bash
cp .env.example .env
# Edit .env if you want a custom port, band name, or Vite branding.

docker compose up -d --build
```

Then open `http://127.0.0.1:8080/` (or the host port set in `RIFFBASE_HTTP_PORT`).

Health:

```bash
curl -fsS http://127.0.0.1:8080/api/health
curl -fsS http://127.0.0.1:8080/health
```

## Image (single Dockerfile)

From the repository root, the default target is **all-in-one**:

```bash
docker build -t riffbase:local .
docker run --rm -p 8080:8080 -v riffbase_data:/data riffbase:local
```

Optional split targets (API-only, or static SPA behind your own reverse proxy):

```bash
docker build --target api -t riffbase-api:local .
docker build --target web -t riffbase-web:local .
# External reverse proxy for /api: default NGINX_CONF is deploy/nginx-static.conf
# Same-origin proxy to a sibling api service: --build-arg NGINX_CONF=deploy/nginx-app.conf
```

## Changing branding after the first build

`VITE_*` values are **baked in at image build time**. After editing `.env`, run:

```bash
docker compose build --no-cache && docker compose up -d
```

The API reads `RIFFBASE_BAND_NAME` and related variables at **runtime**; restart after changing them:

```bash
docker compose up -d
```

## Data backup

```bash
docker compose cp riffbase:/data/riffbase.db ./riffbase-backup.db
```

Restore by stopping the stack, placing the file back into the volume (or replacing via `cp` into a stopped container), then starting again.
