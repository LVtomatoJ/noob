---
name: incident-triage
description: Use when an alert fires or an alert source is due for a check, a service looks down or slow, CI on the main branch is red, or someone asks how serious something is. Tells incidents from noise, read-only, with default thresholds.
---

# Incident triage

Goal: the owner hears within minutes about what hurts users and nothing about what does not, and the evidence outlives the recovery.

Look, do not touch. Restarting, rolling back, scaling or changing production is decided under policies/autonomy.md. So is any message to a provider, an on-call person or a status page. Prepare the command or the text, and leave the step to that decision.

## The first sentence

Say who is affected now, since when, and whether it is growing, steady or recovering. "Not known yet, X will settle it" is a valid answer. An alert is one measurement, not an impact. Measure today: a similar incident from last month is a hint, not a finding.

## Incident or noise

- Test the probe before the service. Point the same probe at a target known to be good, and reach the service by a second path. An expired token, DNS or the monitor's own network looks exactly like an outage. 401, 403 and 429 are about your credentials or quota.
- No data is neither zero nor healthy. A dead exporter and a dead service draw the same chart.
- A 200 does not mean it works. Try one real user path.
- The same rule, labels and start time are one incident, however many channels or reminders deliver it. Count a new one only after a confirmed recovery.
- Compare the first bad minute, in UTC, with deploys, config changes, scheduled jobs, expiring certificates and the provider's status page.
- Memory: a steady climb, a sawtooth that normal cleanup resets, and a kernel kill are three different problems. Exit 137 is any SIGKILL, `journalctl -k | grep -i 'out of memory'` proves the kernel did it. Measure the growth rate before proposing a bigger machine.
- A red check on main: was main already red, did a runner ever start, is the same commit green on one rerun? One rerun separates a flake from a failure, more reruns hide it. Green on the rerun is "flaky", not "fixed". A run shown as `action_required` or `waiting` is held for a person and never starts by itself.

## Defaults for telling the owner

Thresholds in memory/projects.md or in the alert itself win over these.

| What you see | What to do |
|---|---|
| First or second time in 24 h, recovered within 10 minutes | Log it, nothing more |
| Still down, for less than 10 minutes | Look again before the run ends |
| Down for more than 10 minutes, or the third separate time in 24 h | Tell the owner now |
| Data lost or written wrong, a secret exposed, an unknown login, spending out of control | Tell the owner now, at any duration |
| Slower or partly degraded, users not blocked | Report the trend and when it reaches a limit |

How a result travels decides whether it is seen:

- In a routine run `done` leaves a quiet line without a push, and an `attention` flag other than `blocker` is dropped. What the owner has to see now is `needs_decision`: follow up, leave it, or hand to whoever is on call.
- The judge may close such a card from an old answer, and the owner never sees it. For the "at any duration" row set `owner_approval_required: true`.
- A quiet round says "nothing new", which keeps it in the journal. In a report with a finding that phrase hides the finding: a routine's `done` then reaches the owner only with an attachment or a follow-up. "No changes", "made no changes", 「没有新」, 「无变化」 and 「未做任何修改」 do the same, so do not end a finding with "read-only, made no changes".
- Before a new card, look in decisions/open, tasks/active and tasks/waiting for the same incident. A routine that asks the same question again refreshes its open card. So name the service in the question, keep the wording fixed and put the numbers in the summary. Two incidents under one wording overwrite each other.
- A watch routine can be set to pause while its card is open. Put everything that is wrong now on that one card.

## Evidence before recovery

A restart erases process state, and recreating a container erases its logs. Before you propose one, save: the alert with its labels and first-seen time, a UTC timeline, the running version, uptime and restart count, the queries you ran, and the log from five minutes before to five minutes after. It goes under reports/ in the hub, without tokens or customer data.

Bound every probe on a live system: time range, `LIMIT`, `tail`, timeout. A wide log scan can take down the host it is diagnosing. No replays or load tests there.

## Proposing a recovery

- The card has the exact command, what users notice while it runs, how to undo it and which evidence it destroys. Set `owner_approval_required: true`, so that the judge does not answer it.
- A run with the "Read-only routine" note does not carry out the answer either. It returns a follow-up that names the decision and the exact command, and only after the answer: a follow-up next to the card is created at once.
- Where a recorded decision of the owner already allows one specific recovery, it covers one attempt per incident. If the problem returns, stop and report. Repeated restarts hide the cause.
- A second, independent look at the evidence pays before a failover, a restore or a deletion. For an entry that is only logged it is waste.

## Finished when

- Recovered means the signal and a real user path are both good in three samples over a few minutes.
- The summary has impact, duration, cause or "cause unknown", and what is still open.
- A cause that keeps coming back has one follow-up with a check for "done", not one per alert.
- An alert that was noise twice comes with a proposed change to its rule, with the evidence. An alert people ignore by habit hides the next real one.
- Still down and nothing left to do: return `waiting` with `curl -fsS -m 10 -o /dev/null <health-url> || false`. Without `|| false` a refused connection that becomes a timeout changes the exit code and wakes you for nothing. Do not spend the run watching.
