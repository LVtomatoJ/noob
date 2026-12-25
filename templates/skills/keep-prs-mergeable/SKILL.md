---
name: keep-prs-mergeable
description: Use when open pull requests of the owner or the fleet have conflicts, red, stuck or missing CI, or unanswered review comments, or when a routine asks to sweep them.
---

# Keep open pull requests mergeable

Goal: every open PR from the owner's account can be merged when the owner wants it, and the owner is not asked about
mechanical repairs. Finished: each PR is clean and green, or waits on something you can name in one line.

If your task carries the "Read-only routine" note, change nothing. Return one followup per PR that needs work: PR link,
head commit, cause, what done looks like, and `repo`, which gives the repair its own worktree. A result creates at most
eight followups; take the most urgent and name the other PRs in the summary. The repair sections are for runs that may push.

## Find what needs work
One query replaces a call per PR:

```sh
gh api graphql -f query='{search(query:"is:pr is:open archived:false author:@me",type:ISSUE,first:50){issueCount nodes{
  ... on PullRequest{url isDraft baseRefName headRefName headRefOid headRepository{nameWithOwner}
  mergeable mergeStateStatus reviewDecision reviewThreads(first:50){nodes{isResolved}}
  commits(last:1){nodes{commit{committedDate messageBody statusCheckRollup{state}}}}}}}}'
```

- The account is shared, so this also returns PRs the owner made by hand. Fleet PRs carry the `Agent:` commit trailer
  and the signature in the body. The policy frees `agent/*` branches and decides about any other. Leave a PR the owner made
  alone within an hour of its last commit in any case: they are probably still pushing.
- Search the hub's `tasks/` (`active`, `waiting`, `blocked`, `inbox`, `proposed`) for the PR link. A task that owns the PR
  wakes by itself, and without this check every sweep files the same followup again.

## Read the state correctly
- `mergeable: UNKNOWN`: GitHub has not computed it yet, and asking starts it. Read again after a few seconds.
- `CONFLICTING` (state `DIRTY`): `pull_request` workflows do not run while there is a conflict, so missing or stale
  checks are its result. Fix the conflict and leave CI alone.
- `BLOCKED`: the base is protected and a review, a check or a resolved thread is missing. A draft often reports it only for
  being a draft, so judge fleet PRs by `mergeable` and the checks. `BEHIND`: merge the base in once, when the PR is about to
  be merged; following every base commit only restarts CI.
- Checks green or absent, but the tests are not among them: the runs may be held for "Approve and run". One labeller that
  passed turns the summary green. `gh run list -R <owner/repo> -c <head commit> --json name,status,conclusion` shows
  held runs as `action_required` or `waiting`. They never start by themselves; the owner has to approve them on GitHub.
  A sweep names the PR in its summary and goes on. Only a task that exists for this one PR waits (`wait_kind` "human").

## Conflicts
- Work detached and push by name, because the branch may be checked out elsewhere:
  `git worktree add --detach <path> origin/<head branch>`, later `git push origin HEAD:<head branch>`. The branch lives in
  `headRepository`, which is not the PR's repository when the PR comes from a fork.
- Merge the base into the branch: `git fetch origin`, `git merge origin/<base>`. Do not rebase. That needs a force-push,
  which the policy reserves for the owner, and it detaches review comments from their lines.
- Read why each side changed the lines: `git log --left-right --oneline origin/<base>...HEAD -- <file>`. Taking one
  side of a whole file silently drops the newest fix on the base.
- Files that merged without a conflict can be wrong too: one side renamed or moved what the other still calls. The
  repository's real build and tests are the check, not the absence of markers.
- Regenerate lockfiles, snapshots and other generated files from the base's version with their tool. When both sides took
  the same next number (version, migration, id), the branch moves to the next free one.
- After the lower PR of a stack is squash-merged, the upper one shows the same changes as conflicts: take the base's
  version of those parts.
- Push normally and list the files you resolved in one short signed comment: reviewers have not seen those lines.
- A product or design choice goes back as `needs_decision`, with both versions in one sentence each and a recommendation.

## Red CI
- Look at the base first: `gh run list -R <owner/repo> -b <base> -L 5`. If the same job is red there, repair it once with
  its own PR to the base, not in every branch.
- A rerun tests the same commit again and does not pick up a base that was repaired since; merging the base in does. Use
  `gh run rerun <run-id> -R <owner/repo> --failed` for a lost runner or a network error. If it fails the same way twice,
  treat it as real.
- Do not raise a limit, skip a test or loosen a check to get to green. If the check itself is wrong, say so in the PR.

## Review comments
- Objections also sit in plain PR comments, which neither `reviewDecision` nor the query above shows.
- Fix the ones with one obvious answer and reply in the thread with the commit; otherwise the reviewer has to read the
  whole diff again. The github-ops skill has the call. A different design or a larger scope is a decision, not a repair.

## Quiet runs
When a sweep has nothing to report, write "no changes" in the summary: Noob then keeps it in the journal and out of the chat.
The filter is crude. In a routine's `done` result without followups or attachments, any such phrase ("no change needed on the
rest", 「没有改动」) hides the whole summary. Leave it out when you repaired something or found a PR that waits for the owner.
