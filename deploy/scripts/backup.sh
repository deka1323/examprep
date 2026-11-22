#!/usr/bin/env bash
# Logical database backup into backups/, verified, with retention and an off-site copy.
# (Continuous WAL archiving for point-in-time recovery is added with WAL-G; this dump is the
# independent second line of defence and what pre-deploy snapshots use.)
#
#   scripts/backup.sh [label]      # label defaults to "daily"; run nightly by cron
# shellcheck source=common.sh
source "$(dirname "$0")/common.sh"

LABEL="${1:-daily}"
STAMP="$(date '+%Y%m%d-%H%M%S')"
DIR="$APP_DIR/backups"
RETENTION="$(env_value BACKUP_RETENTION_DAYS || true)"; RETENTION="${RETENTION:-14}"
REMOTE="$(env_value RCLONE_REMOTE || true)"
PG_USER="$(env_value POSTGRES_USER)"; PG_DB="$(env_value POSTGRES_DB)"
umask 077
mkdir -p "$DIR"

DB_FILE="$DIR/db-$STAMP-$LABEL.dump"
log "Dumping database -> $(basename "$DB_FILE")"
compose exec -T postgres pg_dump -U "$PG_USER" -d "$PG_DB" -Fc > "$DB_FILE"
# Fail loudly on a truncated or corrupt dump rather than discovering it at restore time.
compose exec -T postgres pg_restore --list < "$DB_FILE" >/dev/null || die "dump failed verification"

if [[ -n "$REMOTE" ]]; then
  log "Copying off-site -> $REMOTE"
  rclone copy "$DB_FILE" "$REMOTE/"
else
  log "WARNING: RCLONE_REMOTE is not set; this backup exists only on this server"
fi

find "$DIR" -maxdepth 1 -type f -name 'db-*.dump' -mtime +"$RETENTION" -delete
log "Backup done ($(du -sh "$DB_FILE" | cut -f1))"
