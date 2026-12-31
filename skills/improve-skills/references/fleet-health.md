# Reading the fleet's numbers

The `evolve` routines get a metrics snapshot in the task. Otherwise `noob metrics` prints the last 7 days. Do not pass another
number of days: that overwrites the shared `fleet/metrics.json`.

- `areas` and `decisions` cover the window. `shadow_judge…`, `proposal_batches` and `rejected_task_reasons` count every record that is
  kept, so do not compare the two or read the latter as last week's.
- `areas` counts per automation or project. `success` is done against failed; `blocked` waits for the owner and is not in it.
- `rejected_task_reasons`: only the `owner_batch_…` entries are known choices of the owner. The rest is housekeeping,
  cancelled or unclear.
- `decisions.open` and `oldest_open_days`: unanswered cards are the most common reason work stands still. Check whether the question
  still matters and whether a smaller or clearer one would get an answer. Asking again in the same words does not help.
- `routines_starved` (copies wait for an approval) and `routines_missing_capabilities` (no known machine can run them): automations
  that fire and produce nothing. No failure reports them.
- `code.behind_origin`: this host runs old code, so its failures may be fixed already and its numbers follow old rules. A 0 means
  something only when `origin_fetched_minutes` is small.

## More freedom for the fleet
Autonomy grows one area at a time, the way one trusts a colleague; the global level comes last. You propose with the numbers, the
owner decides. Say what they would grant: from `assisted` on, the judge answers cards that a precedent clearly covers instead of only
noting what it would have said, and work Noob starts by itself no longer waits for approval (follow-ups still do where
`assisted_approve_followups` is true). A level for one area grants both, in that area only.
- One area to `assisted` (`[autonomy.areas]`): `shadow_judge_by_area` shows accuracy of at least 0.9 over 10 or more `scored`
  answers, and the owner took this area's recommendation in at least 80% of its cards. The metrics count only the accepted ones;
  count the area's cards in `decisions/closed`.
- Everything from `onboarding` to `assisted`: `shadow_judge` shows at least 0.9 over 20 or more, and at least 80% of the last 30
  proposed tasks were approved.
- From `assisted` to `autonomous`: 30 days at `assisted` with the owner overruling under 5% of the judge's answers
  (`owner_overrides_of_judge` against `by_judge` plus the overrides).
- Propose the step back as plainly when the numbers fall.

## Experiments and misses
- Take the entries of `memory/experiments.md` whose kill date has come and check the metric they name. Met: mark them kept, with the
  evidence. Not met: open the pull request that removes the thing; merging it follows the policy. A removed experiment is a good result.
- A merged change that was reverted or reopened by the owner belongs in `memory/review-evals.md`, with the check that should have
  caught it. When the same check is missing twice, a test or a lint is the fix, not another sentence in a skill.
