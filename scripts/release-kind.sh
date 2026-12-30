#!/usr/bin/env bash
# What the tag of a commit (default HEAD) becomes: "stable" when `main` has the commit, else "nightly", a pre-release.
set -euo pipefail
git fetch -q origin +refs/heads/main:refs/remotes/origin/main
code=0
git merge-base --is-ancestor "${1:-HEAD}" origin/main || code=$?
case "$code" in
  0) echo stable ;;
  1) echo nightly ;;
  *) exit "$code" ;; # git could not tell, which is no answer
esac
