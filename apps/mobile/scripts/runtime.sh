#!/usr/bin/env bash
# Prints the app's runtime version: a fingerprint of everything outside JavaScript (native
# modules, permissions, icons, the Expo version). The build and the update workflows both run
# this, with the same environment and before prebuild; an update only reaches builds with the
# same value.
set -euo pipefail
cd "$(dirname "$0")/.."
unset OTA_RUNTIME_VERSION
# Not `pnpm exec`: it can print an install check before the answer.
hash=$(node_modules/.bin/fingerprint fingerprint:generate --platform android 2>/dev/null | jq -r .hash)
[[ "$hash" =~ ^[0-9a-f]{40}$ ]] || { echo "could not work out the runtime version" >&2; exit 1; }
echo "$hash"
