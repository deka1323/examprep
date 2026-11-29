#!/usr/bin/env bash
# Creates the signing key for sideloaded preview APKs (once) and stores it as GitHub repository
# secrets for the "Android APK" workflow. With it, every new APK installs over the previous one
# and keeps the student's data. Not the Play Store upload key.
#
#   bash apps/mobile/scripts/preview-key.sh
#
# The key and its password stay in ~/.examprep-keys (back them up; losing them only means
# testers reinstall once). Needs openssl and a logged-in gh CLI.
set -Eeuo pipefail

DIR="$HOME/.examprep-keys"
KEY="$DIR/examprep-preview.p12"
PASS="$DIR/examprep-preview.password"
mkdir -p "$DIR" && chmod 700 "$DIR"

if [[ ! -f "$KEY" ]]; then
  openssl rand -hex 24 | tr -d '\n' > "$PASS" && chmod 600 "$PASS"
  WORK=$(mktemp -d)
  openssl req -x509 -newkey rsa:2048 -nodes -days 10950 -subj "/CN=Examprep preview builds" \
    -keyout "$WORK/key.pem" -out "$WORK/cert.pem" 2>/dev/null
  openssl pkcs12 -export -name examprep -inkey "$WORK/key.pem" -in "$WORK/cert.pem" \
    -out "$KEY" -passout "file:$PASS"
  rm -rf "$WORK"
  chmod 600 "$KEY"
  echo "Created $KEY"
else
  echo "Using existing $KEY"
fi

base64 < "$KEY" | tr -d '\n' | gh secret set ANDROID_PREVIEW_KEYSTORE_BASE64
gh secret set ANDROID_PREVIEW_KEYSTORE_PASSWORD < "$PASS"
echo "Secrets set. The next Android APK build is signed with the preview key."
