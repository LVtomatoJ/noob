---
name: learn-owner
description: Use when a task hands over a digest of the owner's own messages to AI tools, or asks to learn the owner's taste, decisions, corrections or facts from past sessions and answers and to record them in memory.
---

# Learn the owner

Goal: the next time an agent or the judge faces this kind of choice, it picks what the owner would have picked, without asking.
Finished: every lasting pattern in the digest is merged into memory, and the summary names the top 5 new or strengthened
insights. If nothing lasting is in it, change nothing and say "no changes" (「无变化」). In a routine that phrase, or "nothing
new", anywhere in the summary keeps it from the owner, so leave it out when you changed something.

## The digest
- The task names the file. It lies on this machine only and is the only copy: the sessions in it are already marked as
  read. Read it to the end, in parts. It can hold 400,000 characters, and the last project counts as much as the first.
- It stays here. Never copy the file or raw text into the hub, which syncs to the cloud. Write rules in your own words, with
  at most a short phrase of the owner's. Nothing that looks like a secret or a private person's data goes into memory;
  the automatic redaction misses some.
- `[time tool]` and `hub-chat` lines are the owner. `↳ (after AI said: …)` below one is what the AI had said, cut short:
  context, not the owner's view.
- `hub-decision` lines hold the question, the options, the recommendation and the owner's answer, sometimes with what the
  judge would have said or was overruled on. The answer 「忽略」 means the owner skipped the card: no opinion.
- `hub-rejected` is proposed work that did not start. Noob retires copies itself too; look the title up in
  `tasks/rejected/`: `approval: rejected:…` is the owner's no, `superseded:…` is not.
- Not the owner's view: pasted logs and articles, other people's forwarded comments, automatic prompts that slipped through.
- A resumed or copied session repeats its old messages with their old times. Count occasions, not lines.
- An answer in other words is not an override. Compare the meaning with the recommended option.
- "Use X for this one" is a one-time instruction, and a yes covers only what it named. The owner's wording ("always", "from
  now on", "again") or a second occasion makes a rule.

## What to take from it, and where it goes
The owner correcting an AI ("不对", "不要", "太慢", "wrong", "revert", "I already said") is the most valuable signal. Record
what the AI did, why it was wrong and what the owner wanted instead.

| What it shows | Goes to |
|---|---|
| Taste as concrete rules with an example each: interface and visuals, code (what to delete, naming, API shape), product calls, quality bar, what gets rejected and why, the words used when unhappy | `memory/taste.md` |
| How the owner decides: what gets approved or declined, trade-offs picked again and again, appetite for risk, when to ask and when not | `memory/principles.md` |
| A clear shift in what the owner works on now, with its date | `memory/focus.md` |
| Corrected facts: repositories, release rhythm, tools, who does what | `memory/projects.md`, `memory/release-cadence.md`, `memory/owner.md` |
| How a kind of work should be done: what the owner checks in a pull request, how a release is announced, build and test habits. Also advice in a skill that the owner corrected | `noob skill propose` for the skill that covers it, with the sessions as evidence; the improve-skills skill says how |
| A habit that holds in one project only | that project's own skill (`--project <channel>`), or its entry in `memory/projects.md`. Not `lessons`: those are only appended to, so the next digest could not merge or correct them |

From the decision lines also derive, per kind of question, how often the owner took the recommendation, overruled the judge
or turned a proposal down, and put the rule into `memory/principles.md`. The judge has no tools: it cannot open a skill or search
memory, so a rule it needs must stand there.

## How to write it down
- Date every entry. One in `memory/principles.md` is the rule, how many occasions support it, the latest date and the source
  (`session:<project>/<date>`, or the decision id).
- Merge first: raise the count and the date of an existing entry instead of adding a similar one. When the owner now says
  the opposite, the newer statement replaces the older one, which moves word for word to `memory/archive/`.
- Prefer patterns seen at least twice. Mark a single observation "(weak)"; a second occasion removes the mark; after 60 days
  without one the entry goes.
- One rule per list item, complete in itself, under 500 characters, in the words and the language later tasks will use. Most
  runs see an entry only when it shares two words with their task, and see it alone.
- `memory/owner.md` and `memory/focus.md` stand at the top of every prompt, cut at about 3,000 and 2,500 characters. Keep them
  short, the essential first.
- Keep every file under 200 lines and 20,000 characters, and focus, owner and principles together under 16,000: the judge reads
  no further.
- Leave `memory/lessons.md`, `memory/judge-feedback.md` and `memory/experience/` alone. Machines append to them and sync
  joins the lines, so a rewritten line comes back.

## What it never does
Memory records what the owner prefers; it does not grant anything. "The owner always says yes to this" is evidence, not
permission. Name in the summary, with the numbers, the kinds of work that look ready for more freedom. Changing a policy, an
autonomy level or the configuration stays the owner's decision.
