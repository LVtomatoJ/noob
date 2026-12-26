#!/bin/sh
# Builds the web package the hub and the Worker serve (dist/web/noop; machines download a release's
# instead, see src/webclient.ts, and leave one built here alone), then adds what
# `nsh package` has no place for: the push service worker at the site's root (its scope is the
# whole app), how long browsers keep the fonts and pictures (Cloudflare reads `_headers`), a stable
# icon URL for notifications, and the manifest's colors (the gallery's page).
set -e
# nsh.json is at the repository root, so nsh runs from there.
cd "$(dirname "$0")/.."
NSH="${NSH:-nsh}"
# The package directory is named after nsh.json's display name; the Worker serves dist/web/noop. Installed apps keep the
# name "Noop" until the owner reinstalls them (docs/cutover.md), so the web page gets the product's own name here.
OUT="app/dist/web/noop"
TMP="app/dist/.web-build"
rm -rf "$TMP"
"$NSH" package --target web -o "$TMP" "$@"
rm -rf "$OUT" app/dist/web/.release
mkdir -p app/dist/web
mv "$TMP"/* "$OUT"
rmdir "$TMP"
cp app/web/sw.js app/web/_headers "$OUT/"
cp "$OUT"/icons/192.*.png "$OUT/icons/192.png"
# -i.bak works with both GNU and BSD (macOS) sed
sed -i.bak 's/"background_color": "[^"]*"/"background_color": "#f7f7f4"/; s/"theme_color": "[^"]*"/"theme_color": "#f7f7f4"/' "$OUT/manifest.webmanifest"
sed -i.bak 's/Noop/Noob/g' "$OUT/manifest.webmanifest" "$OUT/index.html"
# the last two are the compressed copies `nsh package` made, with the old name still in them
rm -f "$OUT/manifest.webmanifest.bak" "$OUT/index.html.bak" "$OUT/index.html.br" "$OUT/index.html.gz"
echo "✓ added sw.js, _headers, icons/192.png, manifest colors"
