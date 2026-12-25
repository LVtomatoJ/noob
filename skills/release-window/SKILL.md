---
name: release-window
description: Use when publishing a version, pushing a release tag, deploying, or when several approved PRs of one repo should go live together. Covers one window and one gate per repo, the approval card and checking the live version.
---

# Release window

Goal: users are interrupted once, the owner answers one card, and what runs afterwards is what was tested. A release is finished when the live version has been read back. A merged PR or a green workflow is an earlier, separate fact.

policies/autonomy.md and the owner's answer decide what may be merged, tagged, published or switched on. This skill only says how to prepare and carry out what was approved.

## One window per repo

- Every go-live costs a restart, a reconnect or an update prompt, and its own check. Ship together what is approved now. Do not hold an approved fix for a PR still in review. An urgent fix goes alone.
- Before opening a window, look for one: tasks that name the repo in the hub's tasks/active and tasks/waiting (`noob tasks` leaves waiting ones out), cards in decisions/open, new tags, a release run in progress (`gh run list -R <owner/repo> -L 10`). The owner may already have merged or released by hand.
- When several tasks wait for the same quiet window, the first to wake ships every change the owner has approved, each at the head its own card names. The others read the live version first. If it contains their commit (`git merge-base --is-ancestor <merge-sha> <live-sha>`), they check their own change and finish.
- Where each push to the default branch deploys, merging four PRs one by one is four go-lives. Land them as one integration PR, and put that PR on the card. After a merge commit GitHub shows the siblings as merged too. After a squash they stay open.

## One gate for sibling PRs

A full gate per PR tests trees that never ship. Test the combined tree once, in your own worktree:

```sh
git fetch origin && git switch --detach origin/main
git merge --no-edit <head-a> && git merge --no-edit <head-b>   # then run the full gate
git rev-parse 'HEAD^{tree}'
```

After the merges, fetch and compare with `git rev-parse 'origin/main^{tree}'`. The same hash means the gate result still holds, squashed or not. A different hash means something else came in: find it and run the gate again. If nobody approved it for this release, tell the owner instead of shipping it along.

- Siblings that touch the same lines conflict only after the first merge, and resolving that moves a head the owner has approved. Resolve it before asking.
- Build on CI or a build machine. A compile on the production host starves the service it is about to replace, and a local toolchain newer than the one CI pins may build something else.

## The card

One card covers the whole path, and this one task merges, tags, publishes and checks. The owner's approval survives a wait. It ends with the task, with a second card and with `delegated`, and a follow-up never inherits it. How to word a card is in the decision-card skill.

- On the card: PR links with head commits, what users will notice, version, targets, time, gate result, what is untested, and the way back. For a store or package registry say plainly that there is none.
- Set `owner_approval_required: true` for a tag, publish or go-live. Only a question that contains "merge" or 「合并」 is held for the owner by itself. The judge may answer other cards, and its answer unlocks nothing.
- By default no gate stops `git push origin v1.2.3` or a deploy command. Where a tag starts the release, pushing it is the publish and needs the same approval.
- The answer covers the heads on the card. Pin them: `gh pr merge <n> -R <owner/repo> --squash --match-head-commit <sha>`. In repos the owner opened to agent merges, `noob pr merge <url>` pins by itself.

## Order

- Long waits (CI, a quiet hour) come before the first merge. Once every PR linked in the task text or in `waiting_on` is merged, Noob wakes the task one time, and closes it as done if it waits again, with the tag or the live check still open. So from the merge on, stay in the run and look at the workflow every few minutes: a run without output for 20 minutes is stopped.
- If the workflow outlasts the run, park on it once. That one wake can come within half an hour, before the workflow is done. If the task text already has the note that the PRs merged while it waited, the wake is used up: give the read-only live check to a follow-up, which PRs merged before its creation do not close. A tag or publish still open at that point needs a new card.
- Hardest to undo goes last: draft, artifacts, check of the artifacts, then the pointer users follow (update manifest, `latest` tag, tap formula, store rollout). A formula needs the checksum of the published file, so it cannot travel with the version bump.
- Rehearse a one-off production step (migration, backfill) on a copy before asking, and put its duration on the card.
- Push one tag by name. `git push --tags` sends every local tag, also those fetched from an upstream, and each may start a release.
- Stores and registries take a version or build number once, and withdrawing it does not free it. If what you uploaded is broken, go to the next number.
- Where the app or the workflow shows release notes, write them before the tag. Take them from `git log --first-parent <last-tag>..origin/main` and keep what a user can notice.

## Interrupted runs and waits

- A step that timed out may have succeeded. Ask the target before repeating it: `git ls-remote --tags origin v1.2.3`, `gh release view v1.2.3 -R <owner/repo>`, `npm view <pkg>@1.2.3 version`, the store's build list.
- For long local packaging, log to a file in the scratch folder and create the success marker last, with `mv`. Half a package then never reads as done.
- `wait_check` for a workflow: `test "$(gh run view <id> -R <owner/repo> --json status -q .status)" = completed`. For a quiet hour: `test "$(date +%s)" -ge <epoch>` with kind `event` and `wait_until`.

## Finished when

- The live thing itself reports the new version: version endpoint, installed package, registry or store page. Take three samples over a few minutes. The first can come from the old process, a cache, or one replica of several.
- One real path per shipped change works. A 200 from a health check proves only that the process started.
- Error rate, latency and restarts look like before the switch. If not, take the way back the card approved, then diagnose. If the card approved none, save the evidence and ask.
- Each shipped PR has a signed comment with the version it went out in, and the summary says what is live and what is unverified.
