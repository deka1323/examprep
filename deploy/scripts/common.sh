# shellcheck shell=bash
# Shared helpers for deploy/rollback/backup/restore/maintenance. Sourced, not executed.
set -Eeuo pipefail

APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
# Compose project name = directory name (see docker-compose.yml); volumes are <project>_<name>.
PROJECT="$(basename "$APP_DIR")"
REGISTRY="${REGISTRY:-ghcr.io/deka1323/examprep}"
# Every image one release consists of (ghcr.io/deka1323/examprep/<name>:<sha>).
IMAGES=(api migrate admin creator engine browser)
# API replicas, restarted one at a time so one always serves (no downtime).
API_REPLICAS=(api-a api-b)
cd "$APP_DIR"

log() { echo "[$(date '+%F %T')] $*"; }
die() { log "ERROR: $*" >&2; exit 1; }
compose() { docker compose -p "$PROJECT" -f "$APP_DIR/docker-compose.yml" "$@"; }

# Reads one KEY from .env without sourcing the whole file into the shell.
env_value() { grep -E "^$1=" "$APP_DIR/.env" | tail -n1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }

[[ -f "$APP_DIR/.env" ]] || die "$APP_DIR/.env missing: copy deploy/env.production.example and fill it in"
INSTANCE="$(env_value INSTANCE || true)"
INSTANCE="${INSTANCE:-live}"

# Loopback port of an API replica (what Nginx proxies to).
replica_port() {
  case "$1" in
    api-a) env_value API_A_PORT ;;
    api-b) env_value API_B_PORT ;;
    *) die "unknown replica $1" ;;
  esac
}

# Polls a URL on this host until it answers 2xx (what Nginx sees).
wait_for_url() {
  local url="$1" tries="${2:-30}"
  for ((i = 1; i <= tries; i++)); do
    if curl -fsS --max-time 3 "$url" >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  return 1
}

wait_for_ready() { wait_for_url "http://127.0.0.1:$1/ready" "${2:-30}"; }

# A service without an HTTP endpoint (the engine) counts as up once it has stayed running,
# without restarting, for a few checks in a row.
wait_running() {
  local service="$1" id restarts
  id="$(compose ps -q "$service")"
  [[ -n "$id" ]] || return 1
  restarts="$(docker inspect -f '{{.RestartCount}}' "$id")"
  for ((i = 1; i <= 5; i++)); do
    sleep 3
    [[ "$(docker inspect -f '{{.State.Status}}' "$id")" == "running" ]] || return 1
    [[ "$(docker inspect -f '{{.RestartCount}}' "$id")" == "$restarts" ]] || return 1
  done
}

# Creates the Prefect server's own database in the instance's Postgres, once.
ensure_prefect_database() {
  local user db
  user="$(env_value POSTGRES_USER)"; db="$(env_value POSTGRES_DB)"
  if ! compose exec -T postgres psql -U "$user" -d "$db" -tAc \
      "SELECT 1 FROM pg_database WHERE datname = 'prefect'" | grep -q 1; then
    log "Creating the prefect database"
    compose exec -T postgres psql -U "$user" -d "$db" -qc "CREATE DATABASE prefect"
  fi
}

current_release() { cat "$APP_DIR/.release" 2>/dev/null || true; }

# Points the stable per-instance tags (examprep/<name>:<INSTANCE>) at a release on this server.
tag_release() {
  local sha="$1" name
  for name in "${IMAGES[@]}"; do
    docker image inspect "$REGISTRY/$name:$sha" >/dev/null 2>&1 || die "image $REGISTRY/$name:$sha is not on this server"
    docker tag "$REGISTRY/$name:$sha" "examprep/$name:$INSTANCE"
  done
}

# Rolls the release out: API replicas one by one (each must pass /ready before the next is
# touched, so one always serves), then the admin panel and creator portal, then the content engine.
roll_out() {
  local replica
  for replica in "${API_REPLICAS[@]}"; do
    log "Restarting $replica"
    compose up -d --no-deps --wait --wait-timeout 120 "$replica" || return 1
    wait_for_ready "$(replica_port "$replica")" 30 || return 1
  done
  log "Restarting realtime"
  compose up -d --no-deps --wait --wait-timeout 120 realtime || return 1
  wait_for_url "http://127.0.0.1:$(env_value REALTIME_PORT)/health" 30 || return 1
  log "Restarting worker"
  compose up -d --no-deps worker || return 1
  wait_running worker || return 1
  log "Restarting admin"
  compose up -d --no-deps --wait --wait-timeout 120 admin || return 1
  wait_for_url "http://127.0.0.1:$(env_value ADMIN_PORT)/sign-in" 30 || return 1
  log "Restarting creator portal"
  compose up -d --no-deps --wait --wait-timeout 120 creator || return 1
  wait_for_url "http://127.0.0.1:$(env_value CREATOR_PORT)/sign-in" 30 || return 1
  log "Restarting browser"
  compose up -d --no-deps --wait --wait-timeout 120 browser || return 1
  log "Restarting engine"
  compose up -d --no-deps engine || return 1
  wait_running engine || return 1
}

activate_release() {
  tag_release "$1"
  roll_out
}
