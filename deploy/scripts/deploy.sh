#!/usr/bin/env bash
# Deploys one release (a git SHA built by the Release workflow).
#
#   scripts/deploy.sh <sha> [--seed]
#
# Called by .github/workflows/deploy.yml over SSH, with a short-lived GHCR token on stdin (used
# for this pull only, never written to disk). Can also be run by hand on the server if the images
# are already pulled:  scripts/deploy.sh <sha> < /dev/null
# The first deploy of an instance always runs the seed (the first staff owner).
# shellcheck source=common.sh
source "$(dirname "$0")/common.sh"

TAG="${1:-}"; SEED="${2:-}"
[[ "$TAG" =~ ^[0-9a-f]{40}$ ]] || die "usage: deploy.sh <40-char git sha> [--seed]"

exec 9>"$APP_DIR/.deploy.lock"
flock -n 9 || die "another deploy is running"

PREVIOUS="$(current_release)"
[[ -z "$PREVIOUS" ]] && SEED="--seed"
log "Deploying $TAG to $INSTANCE (current: ${PREVIOUS:-none})"

# 1. Pull, with a throwaway Docker config so the registry token never persists.
if [[ ! -t 0 ]] && TOKEN="$(cat)" && [[ -n "$TOKEN" ]]; then
  DOCKER_CONFIG="$(mktemp -d)"; export DOCKER_CONFIG
  trap 'rm -rf "$DOCKER_CONFIG"' EXIT
  echo "$TOKEN" | docker login ghcr.io -u "${GHCR_USER:-deploy}" --password-stdin >/dev/null
  unset TOKEN
fi
# Tags are immutable git SHAs, so an image already on the server is the right one.
for name in "${IMAGES[@]}"; do
  image="$REGISTRY/$name:$TAG"
  docker image inspect "$image" >/dev/null 2>&1 || docker pull -q "$image"
done

# 2. Data services first, then the Prefect server (its own database inside this Postgres).
compose up -d --wait postgres pgbouncer redis
ensure_prefect_database
compose up -d --wait --wait-timeout 180 prefect

# 3. Snapshot before touching the schema (skipped on the very first deploy: nothing to lose).
if [[ -n "$PREVIOUS" ]]; then
  log "Pre-deploy backup"
  "$APP_DIR/scripts/backup.sh" "pre-${TAG:0:7}"
fi

# 4. Migrations (forward-only; write them backward-compatible: the previous release keeps
#    running on the new schema until the roll-out finishes, and during a rollback).
docker tag "$REGISTRY/migrate:$TAG" "examprep/migrate:$INSTANCE"
log "Running prisma migrate deploy"
compose run --rm -T migrate
docker tag "$REGISTRY/api:$TAG" "examprep/api:$INSTANCE"
if [[ "$SEED" == "--seed" ]]; then
  log "Seeding (first staff owner)"
  compose run --rm -T --no-deps api-a node dist/seed.js
fi

# 5. Roll out (API replicas one at a time, admin, engine); put the previous release back if
#    anything fails.
if activate_release "$TAG"; then
  echo "$TAG" > "$APP_DIR/.release"
  echo "$(date '+%F %T') $TAG" >> "$APP_DIR/releases.log"
  log "Deployed $TAG: healthy"
else
  log "New release failed its health check"
  compose logs --tail 80 api-a api-b realtime worker admin browser engine || true
  if [[ -n "$PREVIOUS" ]]; then
    log "Rolling back to $PREVIOUS"
    activate_release "$PREVIOUS" && log "Rolled back to $PREVIOUS"
  fi
  die "deploy of $TAG failed"
fi

# 6. Keep the last 3 releases' images for rollback; drop older ones of THIS project only.
#    Both instances share the image repository, so keep what either of them still needs.
# (`if`, not `[[ ]] &&`: a missing file must not end the loop with a failure under set -e.)
KEEP="$(for f in "$APP_DIR/releases.log" /srv/examprep*/releases.log; do
  if [[ -r "$f" ]]; then tail -n 3 "$f"; fi
done | awk '{print $3}')"
[[ -n "$KEEP" ]] || die "refusing to prune images: no release history found"
for name in "${IMAGES[@]}"; do
  docker images "$REGISTRY/$name" --format '{{.Tag}}' | while read -r t; do
    grep -qx "$t" <<<"$KEEP" || docker rmi "$REGISTRY/$name:$t" >/dev/null 2>&1 || true
  done
done
docker image prune -f --filter "label=com.precizontech.project=examprep" >/dev/null
