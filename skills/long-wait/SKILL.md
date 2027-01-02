---
name: long-wait
description: Use when CI, a deploy, a review, a release, a long job or a person stands between now and done, or when a task resumes after such a wait. How to park with a wait_check that wakes you, and how to pick up again.
---

# Long wait

Goal: nothing sits idle, the task wakes soon after the event, and the run that wakes knows what is left.

That run is a new session, maybe on another machine. It gets the task text and, for each earlier run, one note with the status, your `summary` and `waiting_on`. The transcript stays on this machine, in logs/runs/ of the hub.

## Before you park

- Finish every part that does not depend on the event: docs, other platforms, tests, the next PR. A platform you lack is no reason to wait: write the change and let CI check it, or return a followup with `requires`.
- An unmerged PR is not a wait. Build on its branch or merge it locally, and name the dependency in your PR.
- Push your branch. The worktree stays on this machine.
- Put into `summary` what is done (branch, PR, run id), what is left, and what to do for each way the wait can end. If that takes more than three sentences, write it to a file under reports/<task-id>/ in the hub, which reaches every machine, and name the file.
- Then, as the last step, run the `wait_check` yourself and see it say "not yet". Its exit code at parking is the baseline and only a different code wakes you. If the event has already happened, the code never changes: carry on instead.

## A wait_check that works

One line, run with `bash -c` in the home directory, output thrown away. It does not have your run's variables, so use absolute paths and `-R <owner/repo>`. It may run dozens of times: read only. Keep it under 20 seconds: a slower one gets its baseline only later, and an event in between is lost.

```sh
gh pr checks <n> -R <owner/repo> --json bucket -q 'any(.bucket == "fail") or all(.bucket != "pending")' | grep -q true
gh run view <id> -R <owner/repo> --json status -q .status | grep -q completed
gh pr view <n> -R <owner/repo> --json state -q .state | grep -qE 'MERGED|CLOSED'
gh release view <tag> -R <owner/repo>
curl -fsS -m 10 <version-url> | grep -q <commit>
test -f /abs/path/job.exit              # written when a background job ends
test "$(date +%s)" -ge <epoch>
```

- Failure has to change the code too. A check that only notices success sleeps through a red build. The first line above wakes at the first red check or when all are settled. If a check that is red already does not matter, keep only the `all(…)` part.
- An error has to look like "not yet", or a network blip wakes you. The `grep` forms do that. Plain `gh pr checks` does not: it exits 8 while pending, but 1 for a red check, for "no checks reported" just after a push, and for every API error.
- Wait for something to appear, never for something to disappear. The primary machine also runs checks that another host parked. There the pid is dead and the lock file absent, so `kill -0 <pid>` or `test ! -e <lock>` wakes you at once, every time.
- Checks made only of `test`, `grep`, `cat`, `stat`, `date` and the like are looked at about every 20 seconds, all others after 5, 10, 20, then every 40 minutes. One `gh` or `curl` makes the whole line slow.

## The other fields

- `waiting_on`: what you wait for, with its link. The owner sees it, and the run that wakes is told to check exactly this.
- `wait_kind`: set it every time. Otherwise it is guessed from words in `waiting_on`, and "manual" or "approval" turns a machine wait into one without a timer.
  - `human`: a person has to act (merge, publish, log in). No timer at all. It wakes when the check changes, when the owner writes on the task, or when the PR is merged. Add a check wherever the act is visible. Only in work the owner asked for do they get a message about it, elsewhere it is a silent line: if their click matters soon, raise a card.
  - `ci`: machines, for hours. With a check the clock is only a fallback after two hours. Without one it wakes after `wait_minutes` (5-120, default 15), and each wake is a full run that may find nothing.
  - `event`: days (a stable release, someone else's merge) or a fixed hour. Falls back daily, or at `wait_until`, an ISO date from an hour to 30 days ahead.
- The seventh timer wake in a row blocks the task and tells the owner it is stuck. That comes after about two hours for `ci` without a check, after a week for `event` without a date.
- When the owner has to choose, return `needs_decision` instead (decision-card): a wait has no buttons. For your own followups return `delegated`.

## Pull requests

- CI held for "Approve and run" never starts by itself. `gh run list` shows `waiting` or `action_required`, and `gh pr checks` shows nothing. Use kind `human` and say in `waiting_on` that the owner has to approve the run, with the PR link.
- Noob watches the full PR links in the task text and in `waiting_on`. Within half an hour after all are merged it wakes the task once to finish, and closes it as done if it waits again with neither a `wait_check` nor `wait_kind: human`. So after the merge of the PR a task exists for, return `done` and name what is unverified. No further wait and no followups for extra screenshots or device checks; wait again only for work of the task that is still running, with a check.
- A go-live that continues after the merge meets the same rule: that one wake can cut a wait there short. Stay in the run, or wait again with a `wait_check`. PRs merged before a task was created do not close it.
- A PR that is only background goes into `waiting_on` as `owner/repo#12`, not as a link. Only links are watched.
- The owner's approval survives a wait. It ends with the task, a new card or `delegated`, so do the approved step here, not in a followup.

## When you wake

- Check the event first, then what already exists: branch, PR, comments, uploads. A step can have succeeded although its run was cut off, so ask the target before repeating it.
- Do not return followups again that an earlier run returned. Look in tasks/ for `source: followup:<this task>`. Noob recognises only open ones with a `requires` tag.
- Still not ready: return `waiting` with the same `waiting_on` and the same `summary`. A new summary is posted to the owner as progress, an identical one stays quiet.
- Woken twice with nothing changed: doubt the wait. Can the check change at all, is the job still alive, is there another way to the goal?

## More detail

- [Background jobs](references/background-jobs.md): read it before starting work that takes longer than this run.
- [Wake rules](references/wake-rules.md): read it when a task woke for no reason, or never woke.
