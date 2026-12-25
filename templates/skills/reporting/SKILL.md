---
name: reporting
description: Use when writing a daily or weekly report, or when someone asks what got done in a period. Which sources to read, which numbers exist already, what belongs in the text and how it reaches the owner.
---

# Reporting

Goal: in half a minute the owner knows what needs them, what changed for their goals, and what is slipping.

A report has to earn being read. On a day without anything worth telling, write none and say "nothing new" or 「无变化」: a routine with that phrase goes to the journal only. If reports are plainly not read, offer once to make them weekly or switch the automation off.

## Period

- It runs from the end of the previous report to now. "Today" loses the evening, and a skipped day loses everything.
- Times in task and card files are UTC. The journal uses the local day and clock of the machine that wrote the line. The owner may live in a third zone, see memory/owner.md. Compare in UTC, and write the period with its zone at the top.

## Sources

- tasks/done and tasks/failed by `finished`. The result is in the last `## Run` section. Most of it is automations that found nothing: skip those.
- decisions/closed by `answered`, all of decisions/open, and tasks/waiting and tasks/blocked for what is stuck.
- GitHub for what was really merged: `gh search prs --author=@me --merged-at '>=YYYY-MM-DD'`. The account is shared: commits by Noop carry an `Agent:` trailer, the others are the owner's own work. They know that already, so mention it only if the report is for somebody else.
- journal/ for events that belong to no task (hosts, updates, limits). It is a log. Do not retell it.

The counting is done. A built-in automation writes reports/usage/<date>.md every Monday, `noop usage` makes the same table now, and `noop metrics` prints success rates and decisions of the last 7 days as JSON. It also writes them to the shared fleet/metrics.json, so do not pass another number of days. Link the table if someone wants numbers. How many tasks ran or how long is not a result.

## The text

The format in memory/projects.md wins if there is one. Otherwise in this order:

1. Needs you: open cards and blocked work, with how long they have waited.
2. Results, grouped by the goals in memory/focus.md. One line per outcome in the words of someone who uses the product, with a link. Five tasks that led to one outcome are one line.
3. Slipping: what is stuck, since when, on what. Failures stand here plainly.
4. Next: only what is really planned.

- Merged, released and live are three facts. Write the furthest one you checked.
- Look again at everything still moving when you write. A journal line from the morning is often out of date by the evening.
- Leave out task ids, internal names, and "worked on" or "continued with" lines without an outcome.
- A weekly report is not seven daily ones in a row. Regroup by goal, and hold it against what last week's report announced: done, moved or dropped.

## Delivery

- Files: reports/daily/YYYY-MM-DD.md and reports/weekly/YYYY-MM-DD.md in the hub. A second run for the same period replaces the file.
- Attach the file by its absolute path and make the summary stand on its own in five lines at most.
- Noop posts the summary of a routine to the team channel without a push. If the automation asks for a notification, send it once with `noop notify "<text>"` and keep the summary to one line, or the owner reads everything twice.
- Submitting it anywhere official (goals or OKR system, a company's weekly report) or sending it to people is the owner's decision under policies/autonomy.md. Return `needs_decision` with the full draft attached and say exactly where it would go.

## Finished when

Every line has a source you looked at in this run, and a reader who skips the file still knows the most important thing from the summary.
