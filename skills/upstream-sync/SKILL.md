---
name: upstream-sync
description: Use when bringing upstream changes into a fork that carries its own, by merging everything or by picking single fixes, or when a fork lost something after a sync. Covers what to keep, leaving out unwanted commits, checking the result and how the PR must land.
---

# Upstream sync

Goal: the fork gains what it needs from upstream and loses nothing of its own. In a merge that is everything except what the owner chose to leave out. A merge without conflicts does not prove it. Git drops fork code silently where upstream rewrote or removed what surrounded it.

## Start from fixed commits and the keep list

```sh
git fetch origin
git fetch --no-tags <upstream-url> <branch> && UP=$(git rev-parse FETCH_HEAD)
BASE=$(git merge-base origin/main "$UP")
git log --oneline origin/main.."$UP"               # what comes in
git log --oneline --no-merges "$UP"..origin/main   # what the fork added
```

- Write down both hashes. Upstream moves while you work, every check below compares against them, and `UP` and `BASE` are gone in the next shell call.
- No incoming commits: finish with "nothing new upstream" or 「上游没有新提交」. These phrases keep a routine's quiet round in the journal, "no new upstream commits" does not.
- A sync PR is still open: continue on its branch instead of opening a second one.
- The keep list lives in the fork's agent guide (AGENTS.md or its equivalent). Each line names one change of the fork and the test or grep that proves it is there. If there is none, write it from the log above and add it in this PR.
- Read the incoming log for three things first: commits that revert or remove something on the keep list, changes to release, deploy or update paths, and new migrations or defaults.

## Merge

- Merge, never rebase. A rebase needs a force-push and replays every old conflict.
- Far behind: merge in steps, up to a tag or up to the commit before a big conflict. A red test then points at one step.
- Leaving out an upstream commit, so that it does not return with the next sync:

  ```sh
  git merge --no-edit <commit>^      # first everything before it
  git merge -s ours <commit> -m "Merge upstream <commit> without its change"
  git merge --no-edit "$UP"          # then the rest
  ```

  Keep the first line. `-s ours` also throws away every earlier commit that is not merged yet, without a word. Put the reason in the commit message.
- In a conflict, read the intent of both commits. Take upstream's structure and put the fork's behaviour back on top. The other way round makes each later sync harder. If upstream took the fork's fix in its own form, use theirs and drop the line from the keep list.

## Pick instead of merging

When the two trees have grown apart (upstream moved its folders, or the fork replaced a whole part), a merge costs more than it brings. Then take single commits. Follow the fork's guide if it already chose.

- The merge base stops moving, so it no longer says what is new. Keep the last upstream commit you looked at in the fork's knowledge file and start from there: `git log --oneline --no-merges <last>..$UP`.
- Take a commit that repairs something the fork has too: a crash, lost data, a security hole, wrong behaviour in a part that is in use. Find the fault in the fork's own code first, a title proves nothing. Features, renames and rewrites stay out unless the owner asks for one.
- `git cherry-pick -x <commit>`, oldest first. The `-x` line is the only trace back to upstream. Git follows a moved file by itself, except where the old path still exists on both sides (an entry file upstream left as a stub). For those, abort and strip the new folder from the paths:

  ```sh
  git show <commit> -- backend/src backend/test | git apply -3 -p2   # -p2 drops "a/backend/"
  ```

  It stops at a file the fork does not have: name only the others.
- Bring the commit's test along, under the fork's names. It must fail without the fix.
- Many conflicts in a small fix mean the fork's code differs there. Write the fix by hand and name the upstream commit in the message.
- Before you finish, move the last commit you looked at, also when nothing was worth taking, and list what you left out in one line each. The keep list applies as in a merge. Such a PR may be squashed.

## What arrives without a conflict

- A feature upstream removed takes its tests with it. A green suite then says nothing about that feature. Run its own check from the keep list.
- Upstream's domains, update addresses, package ids, signing identities and deploy targets, back inside rewritten files. `git grep` for them.
- Workflows, which run in the fork with the fork's secrets: `git diff origin/main HEAD -- .github/workflows`.
- Migrations with a number the fork already used. Databases have run the fork's one, so its number and content stay as they are. How upstream's is fitted in depends on the migration tool. Note the result in the keep list, the next sync meets it again.
- Tags. An upstream release tag pushed to the fork can start the fork's own release. Fetch with `--no-tags` and never use `git push --tags`.

## Check

Go through the keep list line by line and keep the output. Then list the files where the fork's difference is gone:

```sh
comm -23 <(git diff --name-only "$BASE" origin/main | sort) <(git diff --name-only "$UP" HEAD | sort)
```

Each file printed is now identical to upstream's. Either upstream accepted that change, or you just lost it. Know which. A file that lost only a part is not printed: that is what the keep list is for.

Run the fork's full gate on the merged tree: only there do the fork's callers of something upstream renamed break. Name the platforms it did not cover. A fresh reviewer pays off on conflicts resolved by hand (`git show --remerge-diff <merge>`). On upstream's own reviewed commits it is waste.

## Land

- Name the fork and the branch it takes new work on (`nightly` where there is one, as in Noob's own repository, else `main`): `gh pr create -R <fork> --base <base> --head <branch>`. Without `-R`, in a clone that has an `upstream` remote, gh may pick the parent repository, and the PR appears there in public.
- Land with a merge commit. A squash drops the link to upstream, so the next sync meets all the same conflicts again. Write it into the first option of the card, because GitHub offers whatever button was used last. After the approval: `gh pr merge <n> -R <fork> --merge --match-head-commit <sha>`. In a repo open to agent merges: `noob pr merge <url> --method merge`, which squashes without that flag.
- The card says what users gain, what was left out and why, which conflicts were decided by hand, what is untested, and what the next deploy has to do (migrations, new settings).
- Releasing the result is a separate decision (skill release-window). The fork's version follows its own last release, not upstream's tag.

## Finished when

- After a merge, `git fetch origin && git merge-base --is-ancestor "$UP" origin/main` succeeds. A squashed or rebased landing fails here.
- Every line of the keep list has been shown to hold, and the list is up to date.
- `git ls-remote --tags origin` shows no upstream tag.
