#!/usr/bin/env bash
# Emergency rollback of the services to an earlier release that is still on this server.
#
#   scripts/rollback.sh            # previous release from releases.log
#   scripts/rollback.sh <sha>      # specific release
#
# Database migrations are NOT reverted. Prefer re-running the Deploy workflow with the old SHA
# when GitHub is reachable; use this when it isn't or when speed matters.
# shellcheck source=common.sh
source "$(dirname "$0")/common.sh"

exec 9>"$APP_DIR/.deploy.lock"
flock -n 9 || die "a deploy is running"

CURRENT="$(current_release)"
TARGET="${1:-$(awk '{print $3}' "$APP_DIR/releases.log" 2>/dev/null | grep -vx "$CURRENT" | tail -n1)}"
[[ -n "$TARGET" ]] || die "no earlier release found: pass a sha"
log "Rolling back: ${CURRENT:-none} -> $TARGET"
activate_release "$TARGET" || die "release $TARGET is not healthy either: check docker compose logs"
echo "$TARGET" > "$APP_DIR/.release"
echo "$(date '+%F %T') $TARGET (rollback)" >> "$APP_DIR/releases.log"
log "Now serving $TARGET"
