#!/usr/bin/env bash
# Makes every icon file from the drawings in app/logo/ (icon.svg, light.svg, dark.svg). app/tray.svg is drawn by hand.
# Needs rsvg-convert and ImageMagick. Run it after changing a drawing and commit what it writes.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# <size> <corner radius> <file>: the icon with rounded corners on transparent
tile() {
  local end=$(($1 - 1))
  rsvg-convert -w "$1" -h "$1" app/logo/icon.svg -o "$tmp/square.png"
  magick "$tmp/square.png" -alpha set \( -size "$1x$1" xc:none -fill white -draw "roundrectangle 0,0 $end,$end $2,$2" \) \
    -compose DstIn -composite -strip "PNG32:$3"
}

rsvg-convert -w 1024 -h 1024 app/logo/icon.svg -o "$tmp/full.png"
magick "$tmp/full.png" -alpha off -strip PNG24:app/icon.png   # phones and web: a full square, the system rounds it
rsvg-convert -w 256 -h 256 app/logo/icon.svg -o "$tmp/web.png"
magick "$tmp/web.png" -alpha off -strip PNG24:website/public/icon.png
tile 1024 229 app/icon-desktop.png
tile 824 185 "$tmp/mac.png"                                   # Apple's grid: 824 of 1024, centred
magick "$tmp/mac.png" -background none -gravity center -extent 1024x1024 -strip PNG32:app/icon-macos.png
for mode in light dark; do
  rsvg-convert -w 18 -h 18 "app/logo/$mode.svg" -o "app/logo-$mode.png"
  rsvg-convert -w 36 -h 36 "app/logo/$mode.svg" -o "app/logo-$mode@2x.png"
  rsvg-convert -w 54 -h 54 "app/logo/$mode.svg" -o "app/logo-$mode@3x.png"
done
