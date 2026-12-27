#!/usr/bin/env bash
# Makes the signing key of over-the-air updates for one channel, once:
#   apps/mobile/scripts/ota-keys.sh preview
#   apps/mobile/scripts/ota-keys.sh production
# The certificate goes in the repository (certs/, built into the app). The private key goes to
# GitHub as a secret, and stays in ~/.jagoron-ota/<channel>: back that folder up offline. Whoever
# has the key can sign code for students' phones; if it is lost, updates need a new Play release.
set -euo pipefail
channel=${1:-}
[[ "$channel" == preview || "$channel" == production ]] || { echo "usage: $0 preview|production" >&2; exit 2; }
cd "$(dirname "$0")/.."
cert="certs/ota-$channel.pem"
keys="$HOME/.jagoron-ota/$channel"
[[ ! -e "$cert" && ! -e "$keys" ]] || { echo "$cert or $keys exists already; not replacing it" >&2; exit 1; }

umask 077
mkdir -p "$(dirname "$keys")" certs
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
node_modules/.bin/expo-updates codesigning:generate --key-output-directory "$work/keys" \
  --certificate-output-directory "$work/cert" --certificate-validity-duration-years 30 \
  --certificate-common-name "Jagoron updates ($channel)"
mv "$work/keys" "$keys"
install -m 644 "$work/cert/certificate.pem" "$cert"

secret="OTA_$(tr '[:lower:]' '[:upper:]' <<<"$channel")_PRIVATE_KEY"
gh secret set "$secret" < "$keys/private-key.pem"
echo "Done. Commit apps/mobile/$cert, and back up $keys (offline, never in git)."
