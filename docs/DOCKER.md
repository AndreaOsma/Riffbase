# Docker (Self-hosted)

The [`deploy/docker-compose.yml`](../deploy/docker-compose.yml) stack includes:

1. **web**: Vite production build behind nginx; serves the SPA and proxies `/api/`.
2. **api**: Studio Flask API (internal port `8080`).
3. **studio_sqlite**: named volume mounted at `/data` (`studio.db`).

## Quick start

From `apps/music-studio/deploy/`:

```bash
cp .env.example .env
docker compose up -d --build
```

Open:

- `http://127.0.0.1:${STUDIO_HTTP_PORT:-8080}/`

## Environment variables

Main variables in `.env`:

- `STUDIO_HTTP_PORT`
- `STUDIO_BAND_NAME`
- `LOG_LEVEL`
- `STUDIO_DB_PATH` (optional, defaults to `/data/studio.db` in container)
- frontend build vars `VITE_*`

Optional Cloudflare Access API integration:

- `CF_ACCESS_ACCOUNT_ID`
- `CF_ACCESS_API_TOKEN`
- `CF_ACCESS_USERS_URL`
- `CF_ACCESS_STUDIO_DOMAIN`
- `CF_ACCESS_MANAGED_POLICY_NAME`
- `CF_ACCESS_HEALTH_PROBE`

## Common operations

```bash
# logs
docker compose logs -f

# restart API
docker compose restart api

# rebuild API
docker compose up -d --build api

# stop stack
docker compose down
```

## Health checks

- Through nginx: `curl -fsS http://127.0.0.1:${STUDIO_HTTP_PORT:-8080}/health`
- API endpoint: `GET /api/health`

## Data backup

Copy SQLite database from container:

```bash
docker compose cp api:/data/studio.db ./studio-backup.db
```

Restore by stopping the stack, replacing the DB file in the volume, and starting again.
