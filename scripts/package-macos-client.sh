#!/usr/bin/env bash
# Package the signed bundle and keep the filenames installed clients request from the Worker.
set -euo pipefail
out=$1
zip=$2
arch=$3
platform=$arch
if [ "$arch" = arm64 ]; then platform=aarch64; fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

ditto -c -k --keepParent "$out/Noob.app" "$zip"
ditto -x -k "$zip" "$work/download"
app="$work/download/Noob.app"
plist="$app/Contents/Info.plist"
[ "$(plutil -extract CFBundleIdentifier raw -o - "$plist")" = dev.noop.app ]
[ "$(plutil -extract CFBundleName raw -o - "$plist")" = Noob ]
[ "$(plutil -extract CFBundleDisplayName raw -o - "$plist")" = Noob ]
executable=$(plutil -extract CFBundleExecutable raw -o - "$plist")
find "$app/Contents/MacOS" -type f -exec file {} +
lipo "$app/Contents/MacOS/$executable" -verify_arch "$arch"
codesign --verify --deep --strict --verbose=4 "$app"
# Without the first the crate refuses every call; without the second a hardened app hears nothing. nsh-extra's `speech` brings
# the entitlement, and nothing else would tell if it stopped.
plutil -extract NSMicrophoneUsageDescription raw -o - "$plist"
codesign -d --entitlements - --xml "$app" | python3 -c 'import plistlib, sys; sys.exit(plistlib.loads(sys.stdin.buffer.read()).get("com.apple.security.device.audio-input") is not True)'

# A full update also installs Noob.app. The update manifest is generated later from these exact bytes.
version=$(plutil -extract CFBundleShortVersionString raw -o - "$plist")
archive="$(dirname "$zip")/noop-$version-macos-$platform.tar.gz"
mv "$out/Noob-$version-macos-$platform.tar.gz" "$archive"
tar -xzf "$archive" -C "$work"
cmp "$plist" "$work/Noob.app/Contents/Info.plist"
codesign --verify --deep --strict "$work/Noob.app"

# On the Intel CI runner, also exercise a fresh install and the upgrade of an old application path.
if [ "$(uname -m)" = "$arch" ]; then
  python3 scripts/check-macos-websocket.py "$app"
  mkdir "$work/release"
  cp "$zip" "$work/release/"
  (cd "$work/release" && shasum -a 256 noop-*.zip > sha256sums)
  export NOOP_CLIENT_BASE_URL="file://$work/release"
  export NOOB_CLIENT_APPS_DIR="$work/Installed Apps"
  bash install-client.sh
  codesign --verify --deep --strict "$NOOB_CLIENT_APPS_DIR/Noob.app"
  mv "$NOOB_CLIENT_APPS_DIR/Noob.app" "$NOOB_CLIENT_APPS_DIR/Noop.app"
  bash install-client.sh
  [ ! -e "$NOOB_CLIENT_APPS_DIR/Noop.app" ]
  codesign --verify --deep --strict "$NOOB_CLIENT_APPS_DIR/Noob.app"
fi
