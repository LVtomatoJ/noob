#!/usr/bin/env bash
# Makes a Nightly release the stable one without building it again: `main` moves forward to its commit, and its
# pre-release becomes the latest release. It shows what it would do; --yes does it. Stopped half way, run it again.
#   bash scripts/promote-release.sh v1.2.3 [--yes]
set -euo pipefail
export GH_REPO="${GH_REPO:-LVtomatoJ/noob}"
fail() { printf 'Not promoted: %s\n' "$*" >&2; exit 1; }
tag="${1:-}" yes="${2:-}"
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ && "$yes" =~ ^(--yes)?$ ]] || { echo "usage: promote-release.sh vX.Y.Z [--yes]" >&2; exit 2; }

git fetch -q origin +refs/heads/main:refs/remotes/origin/main "refs/tags/$tag:refs/tags/$tag" || fail "origin has no $tag, or another one than here"
sha=$(git rev-parse "$tag^{commit}")
git merge-base --is-ancestor origin/main "$sha" || fail "main has commits that $tag lacks. Merge main into nightly and tag a new version there."

state=$(gh release view "$tag" --json isDraft,isPrerelease --jq '"\(.isDraft) \(.isPrerelease)"') || fail "there is no release $tag"
[ "$state" != "true true" ] && [ "$state" != "true false" ] || fail "the release $tag is still a draft"
[ "$state" = "false true" ] || fail "the release $tag is no pre-release (promoted already?)"
listed=$(gh release download "$tag" --pattern sha256sums --output - | sed -E 's/^[0-9a-f]+ [ *]//' | sort) || fail "the release $tag has no sha256sums"
for name in "noop-${tag#v}.nshpkg" noop-web.tar.gz direct-latest.json direct-latest.json.sig; do
  grep -qxF "$name" <<< "$listed" || fail "the sha256sums of $tag do not name $name"
done
missing=$(comm -23 <(printf '%s\n' "$listed") <(gh release view "$tag" --json assets --jq '.assets[].name' | sort))
[ -z "$missing" ] || fail "the release $tag lacks" $missing

runs=$(gh run list --workflow ci.yml --commit "$sha" --json status,conclusion --jq '.[] | if .status == "completed" then .conclusion else .status end') || fail "could not read the CI runs of ${sha:0:7}"
grep -qx success <<< "$runs" || fail "CI has not passed on ${sha:0:7}"
! grep -qvxE 'success|cancelled|skipped' <<< "$runs" || fail "CI on ${sha:0:7} is not green:" $runs

echo "main: $(git rev-parse --short=7 origin/main) → ${sha:0:7} ($(git rev-list --count "origin/main..$sha") commits). Every machine on stable follows."
echo "$tag: pre-release → latest release. Every app on stable follows."
if [ -z "$yes" ]; then echo "Nothing was changed. Add --yes to do it."; exit 0; fi
git push -q origin "$sha:refs/heads/main"
gh release edit "$tag" --prerelease=false --latest
echo "Done. By hand: in App Store Connect make version ${tag#v} with the build of $tag from TestFlight, and submit it for review."
