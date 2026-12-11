#!/usr/bin/env bash
# Restores a database dump made by backup.sh. DESTRUCTIVE: replaces the database. Takes a
# safety backup first and asks for confirmation.
#
#   scripts/restore.sh backups/db-XXXX.dump
# shellcheck source=common.sh
source "$(dirname "$0")/common.sh"

DB_FILE="${1:-}"
[[ -f "$DB_FILE" ]] || die "usage: restore.sh <db-dump>"
PG_USER="$(env_value POSTGRES_USER)"; PG_DB="$(env_value POSTGRES_DB)"

echo "This will REPLACE database '$PG_DB' on $INSTANCE."
read -r -p "Type 'restore' to continue: " answer
[[ "$answer" == "restore" ]] || die "aborted"

"$APP_DIR/scripts/backup.sh" "pre-restore"

log "Stopping API, admin, creator portal and engine"
compose stop "${API_REPLICAS[@]}" admin creator engine

log "Restoring database"
compose exec -T postgres pg_restore -U "$PG_USER" -d "$PG_DB" --clean --if-exists --no-owner --single-transaction < "$DB_FILE"

log "Starting services"
roll_out || die "services unhealthy after restore: check docker compose logs"
log "Restore complete"
