# Wake rules

What the daemon does with a parked task. In its front matter under tasks/waiting you find `wait_kind`, `wake_at`,
`wait_check`, `wait_check_base` (the exit code at parking, then the command), `parked_at` and `wakes`.

## Who looks, and when

- The host that parked the task runs its check. The primary runs it too, unless the command needs macOS or Windows
  tools or paths the primary does not have.
- Exit code 127 from a host that did not park the task is ignored: the command is missing there.
- A check that takes longer than 60 seconds is killed and gives no answer in that round. That is not a change. At parking
  the limit is 20 seconds: after that the first round sets the baseline, and an event before it is missed.
- The baseline belongs to the exact command. A task parked with a new command gets a new baseline.
- Line breaks become spaces when the task is saved, so a script of several lines falls apart. Join commands with `;` or
  `&&`.

## What wakes a task

| Kind | Check changes | Clock |
|---|---|---|
| `human` | yes | never |
| `ci` with a check | yes | two hours after parking |
| `ci` without a check | – | `wait_minutes`, 5-120, default 15 |
| `event` | yes | `wait_until` if it is between one hour and 30 days ahead, else 24 hours |

- `ci` with a `waiting_on` that speaks of a release or an upstream merge, and of no workflow or CI, is treated as `event`.
- Every kind wakes when the owner writes on the task, and once when all linked PRs of the task are merged. A PR
  closed without a merge wakes nothing by itself. If all of them were settled before the task was created, they do not
  count. In a task with a repo, `#12` in the title counts as a link.
- If GitHub holds the PR's checks for approval, Noop turns the wait into `human` and puts the request into `waiting_on` and
  the journal. The owner gets no message.
- Copies of one routine that wait on the same `waiting_on` do not all wake, only the newest does.

## What ends the waiting

- The counter `wakes` grows with every clock wake and starts again at 0 when the check changes. At the seventh the task
  is blocked and the owner is told once.
- A check that changes for a wrong reason therefore never runs into that limit: the task can wake, park and wake for
  hours. If you find `wakes` at 0 and the same `waiting_on` in several run notes, repair the check first.
- A task parked behind a decision card resumes with the answer, not with a check.

## Never woke

1. Run the check by hand on the host that parked the task and compare with `wait_check_base`. Equal although the event
   has happened: the event came before parking, or the check cannot see it.
2. Kind `human` without a check: only the owner's message or a merge ends it.
3. The host that parked it is offline, and only that host can see the file the check looks at.
