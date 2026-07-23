# Riffbase Runbook

## Day-to-day

- Deploy the stack using your usual automation (e.g. Ansible / Compose target for this app).
- Check API health: `curl -fsS https://riffbase.example.com/api/health` (replace host).
- If you use automated DB backups, run your documented restore verification periodically.

## SQLite backups

- Production DB path: set in your deployment via `RIFFBASE_DB_PATH` (Compose default: `/data/riffbase.db`).
- Backup directory: e.g. `/srv/riffbase/data/backups` or a host path you mount into the API container.

### Docker Compose

```bash
# One-shot copy out of the volume
docker compose cp riffbase:/data/riffbase.db ./riffbase-backup.db

# Or copy inside the data volume (create /data/backups first if needed)
docker compose exec api cp /data/riffbase.db /data/backups/studio-$(date +%F).db
```

If you use the included helper:

```bash
./deploy/scripts/backup-band-db.sh /data/riffbase.db ./backups
```

Optional env for that script: `BACKUP_DIR` (default `./backups`), `RETENTION_DAYS` (default `14`).

Schedule with cron on the host. For SaaS fleet / multi-band, back up **each instance** separately (each has its own SQLite). A control-plane instance (`SAAS_CONTROL_PLANE=1`) needs its own backup routine as well.

## Manual restore (outline)

1. Stop writes (maintenance mode or stop the API container/service).
2. Pick a valid backup file from your backup directory.
3. Copy it over the live DB file (same path as `RIFFBASE_DB_PATH`).
4. Fix ownership/permissions for the user your container runs as.
5. Start the stack again.
6. Validate with `/api/health`.

## Common issues

- Health endpoint down: inspect API logs and container status.
- Backups failing: run the backup script by hand, check disk space and paths.
- HTTP 429: expected under heavy traffic; review rate limits and client behaviour.
