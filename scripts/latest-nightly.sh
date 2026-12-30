#!/usr/bin/env bash
# Puts the files of the newest release, stable or pre-release, on the pre-release `latest-nightly`: Nightly apps, web
# clients and installers read them there. Only its files change: its tag stays where it was made. It takes the newest
# release there is, so runs that overlap or come out of order end the same, and it can be run again at any time.
set -euo pipefail
export GH_REPO="${GH_REPO:-LVtomatoJ/noob}"
ROLLING=latest-nightly
newest() { sort -V | tail -n 1; }

tag=$(gh release list --exclude-drafts --limit 100 --json tagName --jq '.[].tagName' | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | newest)
# The title is written last, so it names the version whose files are all there.
title=$(gh release view "$ROLLING" --json name --jq .name 2> /dev/null) || {
  gh release create "$ROLLING" --prerelease --title Nightly --notes "The files of the newest version of Noob, for the Nightly channel. The versions themselves are in the list of releases."
  title=Nightly
}
held="${title#Nightly }"
if [[ "$held" = v* && "$(printf '%s\n' "$held" "$tag" | newest)" = "$held" ]]; then
  echo "$ROLLING has $held, the newest release is $tag: nothing to do"
  exit 0
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
gh release download "$tag" --dir "$work"
cd "$work"
sha256sum --check --quiet sha256sums
# The manifest last: no app may read of a file that is not there yet.
shopt -s extglob
gh release upload "$ROLLING" !(direct-latest.*) --clobber
gh release upload "$ROLLING" direct-latest.json.sig direct-latest.json --clobber
gh release view "$ROLLING" --json assets --jq '.assets[].name' | while read -r name; do
  [ -e "$name" ] || gh release delete-asset "$ROLLING" "$name" --yes < /dev/null
done
gh release edit "$ROLLING" --title "Nightly $tag"
echo "$ROLLING: $held → $tag"
