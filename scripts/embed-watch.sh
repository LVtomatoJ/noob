#!/usr/bin/env bash
# Builds the watchOS companion and puts it in an iPhone .app (Noob.app/Watch/NoobWatch.app).
#   scripts/embed-watch.sh <Noob.app> [watchos|watchsimulator]
# VERSION and BUILD, when set, become the watch app's version, matching the iPhone package.
set -euo pipefail
app="${1:?usage: embed-watch.sh <Noob.app> [sdk]}"
sdk="${2:-watchos}"
repo=$(cd "$(dirname "$0")/.." && pwd)
watch="$repo/watch"
version="${VERSION:-1.0.1}"
build="${BUILD:-1}"

# The committed project is enough to build. xcodegen refreshes it when a developer has the tool.
if command -v xcodegen > /dev/null; then
  (cd "$watch" && xcodegen generate --spec project.yml > /dev/null)
fi
[ -d "$watch/NoobWatch.xcodeproj" ] || { echo "watch/NoobWatch.xcodeproj is missing" >&2; exit 1; }

derived="$repo/.nsh/watch-derived"
mkdir -p "$derived"
dest='generic/platform=watchOS'
[ "$sdk" != watchsimulator ] || dest='generic/platform=watchOS Simulator'
if ! xcodebuild -project "$watch/NoobWatch.xcodeproj" -scheme NoobWatch -configuration Release \
  -sdk "$sdk" -destination "$dest" \
  -derivedDataPath "$derived" \
  MARKETING_VERSION="$version" CURRENT_PROJECT_VERSION="$build" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO \
  build > "$derived/build.log" 2>&1; then
  grep -E '(error|fatal error):' "$derived/build.log" >&2 || tail -40 "$derived/build.log" >&2
  exit 1
fi

product="$derived/Build/Products/Release-${sdk}/NoobWatch.app"
[ -d "$product" ] || { echo "watch build produced no $product" >&2; exit 1; }
mkdir -p "$app/Watch"
rm -rf "$app/Watch/NoobWatch.app"
cp -R "$product" "$app/Watch/NoobWatch.app"
echo "embedded Watch/NoobWatch.app ($sdk $version $build)"
