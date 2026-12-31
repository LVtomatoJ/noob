---
name: improve-skills
description: Use when a task asks to learn from the last days or weeks of work, to review how skills and memory did, to fix a skill that is wrong, missing, unused or overlapping, or to correct or compact memory files.
---

# Improve skills

Goal: the next task of this kind needs fewer attempts, fewer corrections by the owner and less to read.
Finished: every finding you act on is a proposal, a memory edit, a pull request or a card, and earlier changes are judged.
Most reviews end with one change or none. If you changed and proposed nothing, say "no changes" (「无变化」). In a routine that
phrase, or "nothing new" or 「没有新…」, anywhere in the summary keeps it from the owner: never write it beside a proposal.

## Read the evidence
- An evolve task carries the records of its 7 or 30 days: failed tasks and those the owner sent back, cards where they chose
  otherwise, proposed work they turned down, lessons, results per skill version, skill changes refused or undone. For any
  other task look in `tasks/failed`, `decisions/closed` and `noob skill show`.
- Lines are cut and lists capped ("… 12 more"). Open the task file behind anything you want to act on; the note of each run names
  the skills it opened. Full logs are in `logs/runs/` on the machine that ran it, nowhere else.
- `9×` before a failure is one thing failing nine times: one case. `3×` before a lesson is three runs noting it; the ids show
  whether they were different tasks.
- "Chose otherwise" compares option letters. Agreement in other words shows up there, and so does 「忽略」: the owner skipped the
  card, which says nothing about the question.
- Lost logins, limits, network and full disks say nothing about a method. Neither does a failure that today's skill version or
  today's code no longer has, and much of last week is already fixed.
- Results exist only for runs that opened a skill. "Not opened" can mean that its description names the wrong triggers. Look for
  two tasks it should have served before you propose to remove it.

## Where a finding belongs
| Finding | Goes to |
|---|---|
| A repeatable method, a trap, a command that works | skill |
| A dated fact, a preference the owner confirmed, a question they always answer the same way | `memory/`; facts about one project or tool to `knowledge/<name>.md` |
| What may be done without asking, an approval, a limit, a setting | the owner. Return `needs_decision` with the exact diff; an edit made in a run without their answer is undone |
| A rule that a test, a lint or the program itself can enforce | pull request to that repository; for Noob's own code, to the Noob repository, into its branch `nightly` if there is one |
| A chore the owner keeps doing by hand | a card that offers one automation, ready to switch on |

A skill or a memory entry never loosens a permission. "Usually approved, so go ahead" is a policy change in disguise.

## When a change is justified
- Two independent cases (different tasks, not two reports of one event), or one explicit correction by the owner. For
  something that happened once, the lesson of that run is enough.
- Prefer, in this order: remove the line that misled, correct it, merge two skills that overlap, add a line, add a skill. Every
  run reads all descriptions, and two similar ones make it pick the wrong one or none.
- A lesson that several tasks noted (`3×`) does not need a fourth note: its cause is still there. Look first for the change in
  code, test setup or a script that makes it unnecessary, and drop the workaround from curated memory once that change is in use.
- A new skill needs work that recurs, a mistake a capable agent makes without the text, and no neighbour that could take it.
- The description decides whether a run opens the skill. Say when to use it in the first 150 characters: with many skills on a
  machine the CLI cuts the rest.
- Write the general rule and its reason. Ids of cases belong in the evidence, not in the text. What holds for one project goes to
  its own skill (`--project <channel>`), which replaces a shared one of the same name there completely.
- A shipped skill you change belongs to this fleet from then on, and later Noob releases stop updating it. If the fix would help
  everyone, send it to `skills/` in the Noob repository instead. That one is public: no names, projects or ids.

Before proposing, put the new text beside the request of a case that motivated it and see what follows at the point where the run
went wrong. Do the same with a case the old text handled well. If the first outcome does not change, the text was not the cause. If
the second gets worse, the change is too broad. A reader without your reasoning judges this better; for a corrected fact it is waste.

## Propose
```sh
noob skill list                          # "[v4 proposed]": a change already waits for the owner
noob skill show <id>                     # text, note and results of every version; --json adds the latest tasks and the log
noob skill get <id> <folder>             # writes an editable copy to <folder>/<name>; check it with: noob skill check <folder>/<name>
noob skill propose <folder>/<name> --note "what changes and why" --evidence <task id>,<decision id> [--headline "the change in one short sentence"]
noob skill propose <id> --remove --note "why" --evidence <task id>
```
- One change per proposal, so the owner can take one and leave another, with `--headline` summing it up in one short sentence. But a skill holds only one open proposal, and yours
  replaces the waiting one. Read that first (`noob skill show <id> --version 4`) and carry over what is still right.
- Edits in the skill folder a run was given do not last; it is restored before the next run.
- Write in the language of the owner's messages and of the skill you change. Only the shipped ones in the Noob repository stay English.
- The owner approves proposals. If they let harmless wording go live by itself, removals, code, dropped prohibitions, big cuts and
  wording about approvals or credentials still wait. So do an edit that does not start from a fresh `noob skill get`, a project's
  skill that replaces a shared one, and text that was taken back before. Do not reword to get past that filter; it exists to
  show them the change.
- The store refuses text the owner already turned down. Come back only with new evidence and a different change.

## Judge earlier changes
Compare each learned version with the one before it in `noob skill show`. Below five finished runs on either side there is no verdict.
Noob itself takes a learned version back only when 30 points more of its runs failed or were sent back. Smaller losses, more
corrections or longer runs are yours to notice: `noob skill rollback <id> --reason "…"` returns to the version before. It works on
learned versions only; for any other, propose the change. Propose to remove an unused skill when its kind of work no longer happens;
one for rare work, such as an outage or a release, is not dead because it was quiet.

Read [references/memory.md](references/memory.md) before you edit, merge or archive anything in `memory/`, and
[references/fleet-health.md](references/fleet-health.md) when the review covers the fleet's numbers, autonomy or experiments.
