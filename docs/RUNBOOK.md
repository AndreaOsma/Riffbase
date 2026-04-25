# Music Studio Runbook

## Day-to-day

- Deploy the stack using your usual deployment workflow for this app.
- Check API health: `curl -fsS https://studio.example.com/api/health` (replace host).
- If you use automated DB backups, run your documented restore verification periodically.

## SQLite backups

- Production DB path: set in your deployment (e.g. `STUDIO_DB_PATH`); typical layout: `/srv/studio/data/studio/studio.db`.
- Backup script and retention: configure on the server (cron + rotation policy you define).
- Backup directory: e.g. `/srv/studio/data/studio/backups`.

## Manual restore (outline)

1. Stop writes (maintenance mode or stop the API container/service).
2. Pick a valid backup file from your backup directory.
3. Copy it over the live DB file (same path as `STUDIO_DB_PATH`).
4. Fix ownership/permissions for the user your container runs as.
5. Start the stack again.
6. Validate with `/api/health`.

## Common issues

- Health endpoint down: inspect API logs and container status.
- Backups failing: run the backup script by hand, check disk space and paths.
- HTTP 429: expected under heavy traffic; review rate limits and client behaviour.
