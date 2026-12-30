# Runs on the server, with the built site as a tar.gz on stdin (see .github/workflows/website.yml).
# Unpacks it beside the current one, then switches in one step, so no visitor sees half a page.
# No single quotes in this file: the workflow passes it inside them.
set -euo pipefail
[[ -d "$SITE_DIR/releases" ]] || { echo "$SITE_DIR is missing: run setup-site.sh for the main domain first" >&2; exit 1; }
new="$SITE_DIR/releases/$RELEASE"
mkdir "$new"
tar -xz -C "$new"
chmod -R u=rwX,go=rX "$new"
touch "$new"
[[ -s "$new/index.html" ]] || { echo "the upload has no index.html" >&2; rm -rf "$new"; exit 1; }
ln -sfn "$new" "$SITE_DIR/next"
mv -T "$SITE_DIR/next" "$SITE_DIR/current"
# Keep the last three by upload time (tar restored the build time), and never drop the current one.
ls -1dt "$SITE_DIR"/releases/* | { grep -vxF "$new" || true; } | tail -n +3 | xargs -r rm -rf --
echo "published $RELEASE"
