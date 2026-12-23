#!/usr/bin/env bash
# Inspect the actual linked runtime, not Info.plist or the packaging machine's SDK.
set -euo pipefail

# SDK 27 unless IOS_SDK_MIN says otherwise: this fork's runner has 26, the first with Liquid Glass.
min=${IOS_SDK_MIN:-27}
build=$(xcrun vtool -show-build "${1:?usage: check-ios-sdk.sh <iOS executable>}")
printf '%s\n' "$build"
printf '%s\n' "$build" | awk -v min="$min" '
  $1 == "platform" { platform = $2 }
  $1 == "sdk" {
    count++
    if (platform != "IOS" || $2 + 0 < min) invalid = 1
  }
  END {
    if (!count || invalid) {
      print "Expected an iOS device binary linked with SDK " min " or newer; rebuild the native runtime." > "/dev/stderr"
      exit 1
    }
  }
'
