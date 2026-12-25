---
name: github-ops
description: Use when git or gh work is not routine, such as batched GitHub queries, low quota, a denied gh or git command, worktrees, fork pull requests, inline review comments, or CI that never starts.
---

# GitHub and git operations

Goal: get the GitHub answer or change you need without spending the owner's quota, touching anyone else's working copy,
or acting past the policy.

## The quota is shared
- Every machine and the owner use one account: 5,000 REST calls and 5,000 GraphQL points an hour, and 30 searches a
  minute. Below 1,000 left Noop holds back GitHub-heavy tasks. Your prompt shows what is left; `gh api rate_limit` is free.
- `gh api` on `repos/`, `users/`, `orgs/` and `search/` paths, and `--paginate`, is off limits, single calls included: a
  gate cannot tell one call from a loop. Not every agent CLI blocks it, but the rule is about the quota, so another
  spelling or `curl` breaks it just the same.
- What to use instead:
  - one PR: `gh pr view <n> -R <owner/repo> --json <fields>`; all of a repository: `gh pr list` with the same flags
  - code, history and files: git itself. Fetching costs no API quota: `git show origin/<branch>:<path>`,
    `git clone --filter=blob:none` for a large repository.
  - several PRs at once, review threads with their resolved state, inline comments: one GraphQL call. Working queries are
    in [references/graphql.md](references/graphql.md); read it before you write your own.
  - CI: `gh run list -R <owner/repo> -c <commit>`, `gh run view <run-id> --log-failed`
  - notifications: `gh api notifications`, once per triage run
- Lists stop early without saying so: `gh pr list` at 30, `gh run list` at 20. Set `-L`.
- `gh search` reads an index that lags, and so does `gh pr list` with `--search`, `--author` or `--label`. For what was just
  opened or closed use the plain list or `gh pr view`.
- An empty reply, an EOF or half a JSON document means "unknown", not "none". Read it once more before you act on it,
  and keep stderr out of the JSON you parse.

## When a command is denied
- Blocked in code until the owner decides: merging, approving, creating releases, publishing packages, editing a
  repository, force-pushing, pushing to `main` or `master`. The policy's list is longer, and a command that runs is not
  thereby allowed. Prepare everything up to that point and put the exact action, repository and commit in the card
  (decision-card skill). An answer covers what the card named, even if more now works technically.
- `gh secret`, `gh repo delete` and whatever the owner added to the blocked list stay denied after an approval too. Ask the
  owner to do that step themselves instead of asking for a go-ahead you cannot use.
- A denial is an answer, not an obstacle. Do not look for a spelling that passes.
- `noop pr merge <url>` merges green PRs in repositories the owner listed; `--dry-run` tells you whether it would and
  why not. It trusts the checks GitHub reports, so see first that the tests are among them (next section). It squashes
  unless you pass `--method merge`, which a PR that syncs a fork needs (upstream-sync skill).
- When you carry out an approved merge, add `--match-head-commit <sha>` so that a later push is not merged unseen.
- Pushing a tag often starts a release, so the policy's release rule covers it. Do not push tags in bulk.

## CI that never starts
`gh pr checks` exits 0 when all passed, 8 while pending, and 1 both for a failure and for "no checks reported". No tests
some minutes after a push has one of these causes:
- The PR has a merge conflict; `pull_request` workflows then do not run at all.
- The runs are held for "Approve and run", common for first-time contributors and protected environments. Held runs can be
  missing from `gh pr checks`, which then exits 0 because a labeller passed, so check that the tests themselves are listed.
  `gh run list -R <owner/repo> -c <head commit> --json name,status,conclusion` shows them as `action_required` or
  `waiting`. Approving runs someone's code on the repository's runners, so it is the owner's click. A task that exists for
  this PR returns `waiting` with `wait_kind` "human" and the PR link.
- Path filters exclude the change, or a workflow pushed the commit with its own token, which triggers nothing.

## Worktrees
- All worktrees of a clone share branches, config, hooks and the stash. `git stash pop` can take another task's changes;
  use a temporary commit on your branch instead.
- "already used by worktree" means someone is working on that branch. Do not force it; take the commit instead:
  `git worktree add --detach <path> <sha>`.
- `git fetch` in one worktree moves `origin/*` in all of them. Note the base commit when a comparison depends on it.
- A new worktree has no ignored files: no dependencies, no `.env`, no build cache. Run the setup again. A symlink to the
  owner's `node_modules` or `target` lets your build change theirs.

## Forks
- In a clone of a fork, `gh` may address the upstream repository. Pass `-R` every time, above all to create or comment.
- Read a fork's PR with `git fetch origin pull/<n>/head`. `gh pr checkout` can set the branch to push to the contributor.
- `pull_request` CI on a fork's PR has no secrets and a read-only token. A step that needs them fails there through no
  fault of the change.
- `maintainerCanModify` says a push to the contributor's branch would work, not that it is welcome. Suggest changes in
  the review instead.
