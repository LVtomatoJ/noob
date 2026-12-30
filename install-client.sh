#!/usr/bin/env bash
# Installs the Noob client app, or updates it (Linux / macOS):
#   curl -fsSL https://raw.githubusercontent.com/LVtomatoJ/noob/main/install-client.sh | bash
# NOOB_CLIENT_CHANNEL   "nightly" for the newest version instead of the stable one: … | NOOB_CLIENT_CHANNEL=nightly bash
# NOOP_CLIENT_BASE_URL  where the release assets are (default: the latest GitHub release of that channel)
# NOOB_CLIENT_APPS_DIR  macOS Applications directory (default: /Applications or ~/Applications)
set -euo pipefail

RELEASE=latest/download
[ "${NOOB_CLIENT_CHANNEL:-}" != nightly ] || RELEASE=download/latest-nightly
BASE="${NOOP_CLIENT_BASE_URL:-https://github.com/LVtomatoJ/noob/releases/$RELEASE}"

fail() { printf "Noob: %s\n" "$*" >&2; exit 1; }
sha256() { if command -v sha256sum > /dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }

case "$(uname -s)" in
  Darwin)
    [ "$(sw_vers -productVersion | cut -d. -f1)" -ge 14 ] || fail "the macOS client needs macOS 14 or later"
    # Under Rosetta uname says x86_64 even on Apple silicon.
    if [ "$(sysctl -n hw.optional.arm64 2> /dev/null || true)" = 1 ] || [ "$(uname -m)" = arm64 ]; then
      ASSET=noop-macos-arm64.zip
    elif [ "$(uname -m)" = x86_64 ]; then
      ASSET=noop-macos-x86_64.zip
    else fail "the macOS client needs Apple silicon or Intel"
    fi ;;
  Linux)
    [ "$(uname -m)" = x86_64 ] || fail "the Linux client needs x86_64"
    ASSET=noop-linux-x86_64.tar.gz ;;
  *) fail "use install-client.ps1 on Windows" ;;
esac

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
echo "Downloading $ASSET"
curl -fsSL "$BASE/$ASSET" -o "$WORK/$ASSET"
curl -fsSL "$BASE/sha256sums" -o "$WORK/sha256sums"
# GitHub serves release downloads case-insensitively, and the manifest may spell the name either way
# (the 2026-11 lowercase rename shipped before a release carried the new names): match case-insensitively.
EXPECTED="$(awk -v asset="$ASSET" 'tolower($2) == tolower(asset) || tolower($2) == "*" tolower(asset) { print $1 }' "$WORK/sha256sums")"
[ -n "$EXPECTED" ] && [ "$EXPECTED" = "$(sha256 "$WORK/$ASSET")" ] || fail "the checksum of $ASSET does not match"

if [ "$(uname -s)" = Darwin ]; then
  ours() {
    [ -d "$1" ] && [ ! -L "$1" ] && [ ! -L "$1/Contents" ] && [ ! -L "$1/Contents/Info.plist" ] &&
      [ "$(plutil -extract CFBundleIdentifier raw -o - "$1/Contents/Info.plist" 2>/dev/null)" = dev.noop.app ]
  }
  installed() { ours "$1/Noob.app" || ours "$1/Noop.app"; }
  APPS="${NOOB_CLIENT_APPS_DIR:-/Applications}"
  if [ -z "${NOOB_CLIENT_APPS_DIR:-}" ] && ! installed "$APPS" && { installed "$HOME/Applications" || [ ! -w "$APPS" ]; }; then
    APPS="$HOME/Applications"
  fi
  mkdir -p "$APPS"
  TARGET="$APPS/Noob.app"

  # Keep all renames on one volume. If the final rename fails, put the previous bundles back.
  STAGE="$(mktemp -d "$APPS/.noob.XXXXXXXX")"
  APP="$STAGE/unpacked/Noob.app"
  finish_install() {
    if [ -d "$APP" ]; then
      for name in Noob.app Noop.app; do
        [ -d "$STAGE/$name" ] || continue
        [ ! -e "$APPS/$name" ] && [ ! -L "$APPS/$name" ] && mv "$STAGE/$name" "$APPS/$name" ||
          fail "restore $name from $STAGE"
      done
    fi
    rm -rf "$STAGE"
  }
  trap 'finish_install; rm -rf "$WORK"' EXIT
  ditto -x -k "$WORK/$ASSET" "$STAGE/unpacked"
  [ -d "$APP" ] || APP="$STAGE/unpacked/Noop.app"
  ours "$APP" || fail "$ASSET holds no Noob client"
  EXE="$(plutil -extract CFBundleExecutable raw -o - "$APP/Contents/Info.plist")"
  [ -f "$APP/Contents/MacOS/$EXE" ] && [ -x "$APP/Contents/MacOS/$EXE" ] || fail "$ASSET has no executable"
  if [ -e "$TARGET" ] || [ -L "$TARGET" ]; then
    ours "$TARGET" || fail "refusing to replace $TARGET"
    mv "$TARGET" "$STAGE/Noob.app"
  fi
  if ours "$APPS/Noop.app"; then mv "$APPS/Noop.app" "$STAGE/Noop.app"; fi
  mv "$APP" "$TARGET"
  printf "Installed %s\n\nOpen it from Launchpad or Spotlight. If it is running, quit it to use the new version.\n" "$TARGET"
else
  tar -xzf "$WORK/$ASSET" -C "$WORK"
  [ -x "$WORK/Noop/Noop" ] || fail "$ASSET holds no Noop/Noop"
  DATA="${XDG_DATA_HOME:-$HOME/.local/share}"
  DIR="$DATA/noop-client"
  rm -rf "$DIR"
  mkdir -p "$DATA" "$DATA/applications" "$DATA/icons/hicolor/512x512/apps" "$HOME/.local/bin"
  mv "$WORK/Noop" "$DIR"
  ln -sf "$DIR/Noop" "$HOME/.local/bin/noop-client"
  cp "$DIR/dev.noop.app.png" "$DATA/icons/hicolor/512x512/apps/dev.noop.app.png"
  sed "s|^Exec=.*|Exec=$DIR/Noop|" "$DIR/dev.noop.app.desktop" > "$DATA/applications/dev.noop.app.desktop"
  command -v update-desktop-database > /dev/null && update-desktop-database "$DATA/applications" > /dev/null 2>&1 || true
  printf "Installed %s\n\nOpen Noop from your launcher, or run noop-client.\n" "$DIR"
  case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) echo "Add ~/.local/bin to your PATH to use the noop-client command." ;; esac
  MISSING="$(ldd "$DIR/Noop" 2> /dev/null | grep 'not found' || true)"
  if [ -n "$MISSING" ]; then
    printf "\nThe app needs GTK 4.14 or later and glibc 2.39 or later (Ubuntu 24.04 or newer). Missing:\n%s\n" "$MISSING"
    echo "On Debian or Ubuntu: sudo apt install libgtk-4-1"
  fi
  # Videos play through GStreamer: MP4 needs qtdemux (plugins-good), H.264 needs
  # libav, and hub URLs need souphttpsrc. Without them the player shows an error.
  if command -v pacman > /dev/null; then
    GST="$(for p in gst-plugins-good gst-libav; do pacman -Q "$p" > /dev/null 2>&1 || echo "$p"; done)"
    [ -z "$GST" ] || { echo "Installing GStreamer plug-ins for video playback: $GST"; sudo pacman -S --needed --noconfirm $GST || echo "Install them to play videos: sudo pacman -S $GST"; }
  elif command -v apt-get > /dev/null; then
    GST="$(for p in gstreamer1.0-plugins-good gstreamer1.0-libav; do dpkg -s "$p" > /dev/null 2>&1 || echo "$p"; done)"
    [ -z "$GST" ] || { echo "Installing GStreamer plug-ins for video playback: $GST"; sudo apt-get install -y $GST || echo "Install them to play videos: sudo apt install $GST"; }
  fi
fi
