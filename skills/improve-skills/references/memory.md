# Editing memory

## How memory reaches a run
- The first 3,000 characters of `owner.md` and the first 2,500 of `focus.md` stand in every prompt. Everything else in `memory/`
  (what stands later in those two included) and `knowledge/`, and the owner's past answers, is found by shared words: a run gets
  the few entries that fit its task, each cut at 500 characters, plus a list of the files with their first heading.
  `noob recall "<words>"` shows what a task would find; use it to test an entry you wrote.
- The judge has no tools and one window of 16,000 characters: `focus.md`, `owner.md` and `principles.md`, then other files as far as
  they fit. Keep those three together below that. What it needs to answer a card in the owner's place stands in `principles.md`,
  the standing rules at the top.
- So write one fact per list item, complete in itself, with a date and a source, in the language tasks are written in, and with the
  exact names and error texts a later task will contain. A correct entry that shares no words with the task is never seen.

## What not to edit
- `experience/`, `lessons.md` and `judge-feedback.md`. Machines append to them and sync joins their lines, so a line you
  delete or reword comes back. Outgrown experience files move their oldest lines to `archive/` by themselves. To overrule a wrong
  lesson, write the right rule in a curated file and say what it replaces.
- `tasks/`, `decisions/` and `journal/`. They are the evidence.

## Curating
- Several lessons that say the same become one rule: how the owner decides in `principles.md`, what they like in `taste.md`, a
  project fact in `projects.md` or `knowledge/`, a method in a skill.
- An entry that no decision or task has confirmed for 60 days moves to the archive. Exceptions: approvals, hard limits and what the
  owner told you to do always. Age does not end those, only a later word from the owner does.
- An entry about code or a tool holds only until that changes. In a review of 30 days, compare such entries with the version in
  use, those on what changed most first. A file or function that still exists proves nothing: read what it does now. Rewrite what
  is wrong and move the old wording to the archive; where only a path moved, correct the path.
- When two entries disagree, the owner's newer statement wins.
- Work the owner declined shows what is unwanted now. Record it with its scope and date. One "no" is not a standing ban, and one
  "yes" covers only what it named.
- If `focus.md` does not match what the owner did in the last 14 days, the next-actions skill has the focus check.
- Add one line per changed rule to `evolution/CHANGELOG.md`: an id `E-<date>-<n>`, the file, why, the evidence. Name the ids in your
  summary, so the owner can answer "revert E-…". Skill changes have their own log (`noob skill log`) and need no line here.

## Compacting a file that is too large
Over 20,000 characters a file in `memory/` gets a compaction task. Aim for 70% of that without losing a rule that is still in force.
1. First copy every file you will edit to `reports/<task id>/before/`. The hub is not a git repository.
2. Merge entries that say the same. Keep the latest wording with its date, all sources and the count. Drop repeated quotes,
   sign-offs and restated examples, not the rule.
3. Move an entry that a later one overrules, or that no longer applies (finished one-off work, a fixed bug, a renamed thing), word
   for word to `memory/archive/<file name>-<date>.md`, under a line that names what replaced it.
4. Never move or soften an approval (merge, release, money, accounts, public API, messages in the owner's name), a hard limit, or
   an instruction of the owner that nothing later replaces.
5. Save `diff -u` of before and after to `reports/<task id>/memory-compact.diff`, attach it, and give the size of each file before
   and after in the summary.
