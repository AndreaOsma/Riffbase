# SaaS backup helper — run per band instance (cron/systemd).
# Backs up SQLite DB and optional upload metadata.
set -euo pipefail

DB_PATH="${RIFFBASE_DB_PATH:-/data/riffbase.db}"
BACKUP_DIR="${RIFFBASE_BACKUP_DIR:-/data/backups}"
RETAIN_DAYS="${RIFFBASE_BACKUP_RETAIN_DAYS:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BAND_KEY="${RIFFBASE_BAND_KEY:-band}"

mkdir -p "$BACKUP_DIR"
DEST="${BACKUP_DIR}/${BAND_KEY}-${STAMP}.db"

if [[ ! -f "$DB_PATH" ]]; then
  echo "Database not found: $DB_PATH" >&2
  exit 1
fi

sqlite3 "$DB_PATH" ".backup '${DEST}'"
echo "Backup written: $DEST"

find "$BACKUP_DIR" -name "${BAND_KEY}-*.db" -mtime +"$RETAIN_DAYS" -delete 2>/dev/null || true
