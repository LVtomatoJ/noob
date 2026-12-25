#!/usr/bin/env bash
# The icon packages accept any nsh-core from 0.7 up, so Cargo gives them the newest one. Once that is newer than the NSH in
# use, the app holds two copies of nsh-core and does not compile (since 0.11.0, 2026-12-23). This ties them to NSH's own.
# Run it before `nsh package`, `nsh test` or `nsh publish` on a machine with an empty or older ~/.nsh.
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(nsh --version | awk '{ print $2 }')
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 0   # a nightly brings its own nsh-core
nsh check > /dev/null 2>&1 || true                     # installs the packages; fails here when the versions are apart
for f in "${NSH_HOME:-$HOME/.nsh}"/nshms/nsh-icon*/*/Cargo.toml; do
  sed -i.bak "s/^version = \">\{0,1\}=[^\"]*\"\$/version = \"=$version\"/" "$f"   # -i.bak: GNU and BSD sed
  rm -f "$f.bak"
  grep -q "^version = \"=$version\"\$" "$f" || { echo "::error::$f names no nsh-core version to pin"; exit 1; }
done
echo "✓ the icon packages use nsh-core $version"
