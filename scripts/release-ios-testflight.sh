#!/usr/bin/env bash
# Sign this fork's unsigned iPhone package and upload it to TestFlight. The `testflight` job of release.yml runs it, on a
# macOS runner, after prepare-client-release.py --channel testflight:
#
#   scripts/release-ios-testflight.sh <unsigned.ipa>
#
# IOS_CERT_P12 and IOS_PROFILE (base64), IOS_CERT_PASSWORD: the Apple Distribution identity and App Store profile.
# APP_STORE_KEY (the .p8 text), NSH_APP_STORE_KEY_ID, NSH_APP_STORE_ISSUER_ID, NSH_APP_STORE_APP_ID: the upload.
set -euo pipefail

ipa="${1:?usage: release-ios-testflight.sh <unsigned.ipa>}"
: "${IOS_CERT_P12:?}" "${IOS_CERT_PASSWORD:?}" "${IOS_PROFILE:?}" "${APP_STORE_KEY:?}"
: "${NSH_APP_STORE_KEY_ID:?}" "${NSH_APP_STORE_ISSUER_ID:?}" "${NSH_APP_STORE_APP_ID:?}"
repo=$(cd "$(dirname "$0")/.." && pwd)
bundle=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["id"])' "$repo/nsh.json")

# Only this user can enter a mktemp directory. No umask: it would reach the files added to the app.
work=$(mktemp -d)
keychain="$work/sign.keychain-db"
trap 'security delete-keychain "$keychain" > /dev/null 2>&1 || true; rm -rf "$work"' EXIT

plist() { /usr/libexec/PlistBuddy -c "Print :$1" "$2"; }

unzip -q "$ipa" -d "$work/ipa"
app=$(echo "$work"/ipa/Payload/*.app)
[ "$(plist CFBundleIdentifier "$app/Info.plist")" = "$bundle" ] || { echo "the package is not $bundle" >&2; exit 1; }

# The entitlements come from the profile, with the keychain group narrowed to this app.
base64 --decode <<< "$IOS_PROFILE" > "$app/embedded.mobileprovision"
security cms -D -i "$app/embedded.mobileprovision" > "$work/profile.plist"
team=$(plist TeamIdentifier:0 "$work/profile.plist")
[ "$(plist Entitlements:application-identifier "$work/profile.plist")" = "$team.$bundle" ] || { echo "the profile is not for $bundle" >&2; exit 1; }
echo "profile expires $(plist ExpirationDate "$work/profile.plist")"
# Only a profile made after Push Notifications was switched on for the app allows them (docs/ios-push.md). Without it the
# app is signed as before and says that push is not set up.
push=$(plist Entitlements:aps-environment "$work/profile.plist" 2> /dev/null) || push=""
echo "push notifications: ${push:-not in this profile}"
cat > "$work/entitlements.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>application-identifier</key><string>$team.$bundle</string>
  ${push:+<key>aps-environment</key><string>$push</string>}
  <key>com.apple.developer.team-identifier</key><string>$team</string>
  <key>beta-reports-active</key><true/>
  <key>get-task-allow</key><false/>
  <key>keychain-access-groups</key><array><string>$team.$bundle</string></array>
</dict>
</plist>
EOF

base64 --decode <<< "$IOS_CERT_P12" > "$work/cert.p12"
password=$(openssl rand -hex 16)
security create-keychain -p "$password" "$keychain"
security set-keychain-settings -t 3600 "$keychain"
security unlock-keychain -p "$password" "$keychain"
security import "$work/cert.p12" -k "$keychain" -P "$IOS_CERT_PASSWORD" -T /usr/bin/codesign > /dev/null
security set-key-partition-list -S apple-tool:,apple: -s -k "$password" "$keychain" > /dev/null
# codesign finds the certificate's Apple intermediate through the search list.
security list-keychains -d user -s "$keychain" $(security list-keychains -d user | tr -d '"')
identity=$(security find-identity -v -p codesigning "$keychain" | awk '/Apple Distribution/ && !n++ { print $2 }')
[ -n "$identity" ] || { echo "no valid Apple Distribution identity in IOS_CERT_P12" >&2; exit 1; }

# The watch companion, when its two profiles are in the testflight environment. Without them the iPhone app ships alone.
watch="$app/Watch/NoobWatch.app"
widget="$watch/PlugIns/NoobWatchWidget.appex"
if [ -d "$watch" ] && [ -n "${IOS_WATCH_PROFILE:-}" ] && [ -n "${IOS_WATCH_WIDGET_PROFILE:-}" ]; then
  sign_watch() {
    local bundle="$1" profile="$2" id="$3"
    base64 --decode <<< "$profile" > "$bundle/embedded.mobileprovision"
    security cms -D -i "$bundle/embedded.mobileprovision" > "$work/watch.plist"
    [ "$(plist Entitlements:application-identifier "$work/watch.plist")" = "$team.$id" ] || { echo "the profile is not for $id" >&2; exit 1; }
    cat > "$work/watch-entitlements.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>application-identifier</key><string>$team.$id</string>
  <key>com.apple.developer.team-identifier</key><string>$team</string>
  <key>beta-reports-active</key><true/>
  <key>get-task-allow</key><false/>
  <key>com.apple.security.application-groups</key>
  <array><string>group.com.lvtomatoj.noop</string></array>
</dict>
</plist>
EOF
    codesign -f -s "$identity" --keychain "$keychain" --entitlements "$work/watch-entitlements.plist" --generate-entitlement-der "$bundle"
  }
  [ -d "$widget" ] && sign_watch "$widget" "$IOS_WATCH_WIDGET_PROFILE" com.lvtomatoj.noop.watchkitapp.widget
  sign_watch "$watch" "$IOS_WATCH_PROFILE" com.lvtomatoj.noop.watchkitapp
else
  rm -rf "$app/Watch"
  echo "watch: skipped"
fi

# What the app embeds first, then the app. The watch app is signed already: once more without its entitlements would take
# the App Group from the widget.
find "$app" -mindepth 1 -path "$app/Watch" -prune -o \( -name '*.framework' -o -name '*.dylib' -o -name '*.appex' \) -print0 |
  xargs -0 -I{} codesign -f -s "$identity" --keychain "$keychain" {}
codesign -f -s "$identity" --keychain "$keychain" --entitlements "$work/entitlements.plist" --generate-entitlement-der "$app"
codesign --verify --strict "$app"
if [ -d "$watch" ]; then
  for bundle in "$watch" "$widget"; do
    codesign --verify --strict "$bundle"
    codesign -d --entitlements - --xml "$bundle" 2> /dev/null | grep group.com.lvtomatoj.noop > /dev/null || { echo "$bundle lost its App Group" >&2; exit 1; }
  done
  echo "watch: signed"
fi
unreadable=$(find "$app" ! -perm -444)
[ -z "$unreadable" ] || { printf 'not readable by everyone:\n%s\n' "$unreadable" >&2; exit 1; }
bash "$repo/scripts/check-ios-sdk.sh" "$app/$(plist CFBundleExecutable "$app/Info.plist")"

(cd "$work/ipa" && zip -qry "$work/noop.ipa" Payload)
printf '%s\n' "$APP_STORE_KEY" > "$work/key.p8"
NSH_APP_STORE_PRIVATE_KEY="$work/key.p8" nsh publish ios --entry "$repo" --testflight-only --timeout 40 "$work/noop.ipa"
