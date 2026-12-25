---
name: next-actions
description: Use when the fleet is idle and a menu is wanted, when the owner asks what to do next, or for the weekly check of memory/focus.md. How to find candidates worth starting now, offer them and act on the pick.
---

# Next actions

Goal: the owner picks from a short list of things that can start this minute. When nothing qualifies, no list is the right result: one more card nobody answers hides the ones that matter.

## Candidates

Every candidate rests on something you can link. Look at:

- goals in memory/focus.md and memory/projects.md that have not moved
- tasks/failed, tasks/blocked and long parked tasks/waiting: what would get them going again
- the owner's repositories: red default branch, stale pull requests, issues several people report
- chores the owner did by hand again and again and an automation could take over
- at most one ambitious idea that would change how the owner works

Then let each one earn its place:

- Check its state now. Notes age: the issue may be closed, the PR merged, or a task for it already in tasks/proposed, inbox, active, waiting or blocked.
- It needs new evidence, or a prepared result that changes the choice. "Still open" is neither.
- Read the last few menus: `grep -l '^kind: menu' decisions/closed/*.md` in the hub, and tasks/rejected. What the owner passed over comes back only with a new fact. A menu closed as "superseded" was never answered, so its items were not declined.
- A question that is already an open card does not go in again.

## The menu of an idle task

If the task's source is `idle`, the app shows the options as a checklist and several can be ticked.

- One to seven options, the strongest first, ranked by the current focus. Each on one line: `1. <what will be true afterwards> — <effort>, <why now>`.
- The form `1.` matters. With `1:` or `1)` the checkboxes are missing. Do not end an option with one word in brackets, the app cuts it off.
- Write the outcome the owner will notice: "Checkout works on iPhone again — 1 h, 3 reports since Monday", not "Refactor the cart module". Who or what will do it is of no interest.
- `recommendation` may be several numbers: `"1,3"`.
- While `[autonomy] level` is `onboarding`, prefer small things that can be checked quickly. They are how trust starts.
- If the evidence shows the focus has moved, "update the focus" is a good option.
- Nothing qualifies: return `done` with one sentence, without question, options or followups. Each empty run in a row lengthens the pause before the next one, so an honest "nothing new" costs little.

If the owner asks in the chat, the answer is the ranked list itself with your recommendation. A card outside an idle task has letters and takes one pick, see decision-card.

## After the pick

Return `done` with one followup per picked number and nothing else. Followups of a picked menu count as the owner's own request and skip approval, so an extra one would be work nobody agreed to. Each body has the goal, what done means and how to check it, the links and what you already know: the next run starts cold.

Put what was offered twice and not picked into `lessons`, in one line with the reason if the owner gave one. Later menus find it there.

## The weekly focus check

memory/focus.md is what every run reads first to rank its work. Only about its first 2,500 characters reach the prompt, so keep it below that, the most important first.

- Compare it with the last 14 days of what the owner did: tasks with source `owner@…` or origin `owner`, answered cards, their own commits and merges. What the automations did says nothing about the owner's focus.
- Correct directly what the evidence settles: finished, released, closed, or paused in the owner's own words. Give each change a date and a link, and delete finished items instead of striking them out. If the task tells you to ask first, ask first.
- Ask only about priorities: two goals that compete, or an item without movement that nobody called off. List keep, drop and add with the evidence in the summary, and make the options whole packages ("A: apply all of it — …").
- Nothing to change: set the date it was last confirmed and say "no changes" or 「无变化」. In a routine that phrase keeps the run out of the owner's channel.

## Finished when

Each option can start without another question, or there is no menu and the summary says why in one sentence.
