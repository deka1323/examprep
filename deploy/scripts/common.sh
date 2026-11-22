# shellcheck shell=bash
# Shared helpers for deploy/rollback/backup/restore/maintenance. Sourced, not executed.
set -Eeuo pipefail

APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
# Compose project name = directory name (see docker-compose.yml); volumes are <project>_<name>.
PROJECT="$(basename "$APP_DIR")"
REGISTRY="${REGISTRY:-ghcr.io/deka1323/examprep}"
# Every image one release consists of (ghcr.io/deka1323/examprep/<name>:<sha>).
IMAGES=(api migrate)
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

# Polls a replica's /ready through its loopback port (what Nginx sees).
wait_for_ready() {
  local port="$1" tries="${2:-30}"
  for ((i = 1; i <= tries; i++)); do
    if curl -fsS --max-time 3 "http://127.0.0.1:${port}/ready" >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  return 1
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

# Recreates the API replicas one by one; each must pass /ready before the next is touched.
roll_out() {
  local replica
  for replica in "${API_REPLICAS[@]}"; do
    log "Restarting $replica"
    compose up -d --no-deps --wait --wait-timeout 120 "$replica" || return 1
    wait_for_ready "$(replica_port "$replica")" 30 || return 1
  done
}

activate_release() {
  tag_release "$1"
  roll_out
}
