#!/usr/bin/env bash
# Daily database housekeeping, run by cron before the backup:
#   - creates the next months' attempt_answers partitions (normally done by the workers too;
#     this keeps them in place even if the workers are down).
# shellcheck source=common.sh
source "$(dirname "$0")/common.sh"

PG_USER="$(env_value POSTGRES_USER)"; PG_DB="$(env_value POSTGRES_DB)"
log "Ensuring attempt_answers partitions"
compose exec -T postgres psql -U "$PG_USER" -d "$PG_DB" -v ON_ERROR_STOP=1 -qAt \
  -c "SELECT ensure_attempt_answer_partitions(3);" >/dev/null
log "Maintenance done"
