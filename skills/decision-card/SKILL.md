---
name: decision-card
description: Use when you are about to return needs_decision, or a merge, release, purchase or choice needs the owner's word. How to write a card they answer on a phone in one read, and that you can act on without asking again.
---

# Decision card

Goal: the owner reads one card in under a minute, taps once, and you finish the task without coming back.

policies/autonomy.md says what has to be asked. This is about asking well. Every card also costs the others: when cards pile up, all of them stay unanswered.

## Is it a card

- Look for an answer first: `noob recall "<words of the question>"`, then decisions/open in the hub. What the owner has decided is not asked again. Follow it and say so in the summary. One yes to a merge, a release or a payment is no precedent for the next.
- An ordinary detail is not a card. Assume what is reasonable and state it in the summary.
- "Should I start?", a status report and an open question are not cards either.
- Do everything first that does not need the answer: branch pushed, gate run, open points checked, message drafted word for word, command ready. The test: after "A" you can finish in this task without a second card.

## Who answers, and what an answer unlocks

- A judge model reads the card before the owner does. It applies the owner's earlier answers and may answer or send the card back. It has no tools: it sees the question, summary and options, not what a link or an attachment says.
- Cards with the word "merge" ("merging" does not count) or 「合并」 in the question stay for the owner. For any other action only the owner may approve (publish, tag, approving a review, switching a running service, production config, permissions, secrets, money) set `owner_approval_required: true`. Without it the judge may answer, and its answer unlocks nothing: you come back with an "A" and a denied command.
- Leave the flag out for scope, design, wording and priorities. There the judge saves the owner a card.
- The owner's answer unlocks the gated commands for this task, waits included. It is gone when the task ends, returns `delegated` or raises another card, and a followup never inherits it. So put all gated steps of one path on one card and carry them out here.
- The answer covers what the card says, nothing more. Name the exact object: head commit, version, target, and for a setting or a policy the file (`config.toml`, `settings.json`, `policies/autonomy.md`): a change to one the card does not name is undone. If it changes afterwards, the answer no longer fits.

## The fields

- `question`: under 30 characters, with the object in it: "Merge owner/repo#12?", not "Approve?". It is the headline, and a later run that looks for a precedent finds only this and the option they chose. A routine that raises the same standing question again keeps the wording: that refreshes its open card instead of adding one.
- `summary`: what it changes for the people who use it, what is verified and what is not, what is at stake. Two or three sentences with full links. Leave out the history, how you got there, internal names, and why you are asking.
- `options`: two to four, the recommended one first, each as `A: <name> — <exactly what happens, and its consequence>`. The name is what a button shows: at most 8 Chinese characters or 16 letters, and it says how this option differs from the others. Many answer from the name alone, so what cannot be undone is in the name: "Delete for good", not "Clean up".
  - The capital letter with a colon makes the button. Numbers or small letters give no button on this kind of card.
  - Never write ` | ` inside an option. It is the separator, and the option falls into two.
  - Only one letter counts. If a combination makes sense, it is an option of its own.
  - You resume with the letter and the text of that option, so write it as the instruction you will follow: "A: Merge and publish — merge at abc1234 and publish 1.4.0; users get it today, a published version cannot be taken back".
  - Say what cannot be undone, and what waiting costs if "not now" is a real choice. No invented option to fill the list.
- `recommendation`: the bare letter. If you cannot recommend one, a fact is still missing: find it first.
- `attachments`: absolute paths of what has to be seen. For anything visual, screenshots before and after at phone size, or a recording. For a long comparison a `.md` file. The primary machine sends the card, and a file it does not find at that same path is dropped without a word. From another machine only a file in the hub (reports/<task-id>/, below 1.5 MB) has a chance, so never let the choice depend on one.

One task has one open card. A second `needs_decision` of the same task replaces the first.

## Example

```json
{
  "status": "needs_decision",
  "question": "Merge owner/repo#12?",
  "summary": "https://github.com/owner/repo/pull/12 stops the double charge when a payment is retried. About 40 orders a week are affected. Tests and a replay of last week's retries pass; not tried against the live provider.",
  "options": [
    "A: Merge now — merge at abc1234, it deploys by itself; fixed today, a revert takes 5 minutes",
    "B: Sandbox first — try it in the provider's sandbox, then merge; one day later, about 6 more double charges"
  ],
  "recommendation": "A",
  "attachments": ["/abs/path/replay.md"]
}
```

## Finished when

A reader who knows nothing of this task can pick a letter from the card alone, and each letter leads to a finished task.
