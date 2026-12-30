#!/usr/bin/env bash
# Makes the Google Play *upload key*, once, and gives it to the "Android release (Play)" workflow:
#   bash apps/mobile/scripts/upload-key.sh
# Google checks this signature on every upload, then signs the app with its own key (Play App
# Signing). The key and its password stay in ~/.jagoron-upload: back that folder up offline, never
# in git. If it is lost, Play support can reset it, which takes days.
# Needs openssl and a logged-in gh CLI.
set -Eeuo pipefail
cd "$(dirname "$0")/.."
dir="$HOME/.jagoron-upload"
key="$dir/upload.p12"
pass="$dir/upload.password"
[[ ! -e "$key" && ! -e "$pass" ]] || { echo "$dir already has a key; not replacing it" >&2; exit 1; }

umask 077
mkdir -p "$dir"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
openssl rand -hex 24 | tr -d '\n' > "$work/pass"
openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 10950 -subj "/CN=Jagoron upload key" \
  -keyout "$work/key.pem" -out "$work/cert.pem" 2>/dev/null
# The alias must be "upload": the workflow asks for it.
openssl pkcs12 -export -name upload -inkey "$work/key.pem" -in "$work/cert.pem" \
  -out "$work/upload.p12" -passout "file:$work/pass"
mv "$work/pass" "$pass"
mv "$work/upload.p12" "$key"

base64 < "$key" | tr -d '\n' | gh secret set ANDROID_UPLOAD_KEYSTORE_BASE64
gh secret set ANDROID_UPLOAD_KEYSTORE_PASSWORD < "$pass"
echo "Done. Back up $dir offline. Certificate fingerprint:"
openssl x509 -in "$work/cert.pem" -noout -fingerprint -sha256
