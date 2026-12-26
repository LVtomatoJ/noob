# Skills

A skill is a method written down: how to review a pull request, how to write a report, what to look at in a screen. It is a folder with a `SKILL.md`. Before a task runs, Noob gives the run the skills of the fleet; the run opens those that fit. When one is wrong or missing, Noob proposes a better version, and you decide.

## Skill, memory or policy

Three kinds of text steer a run. Keep them apart: each has its own place, its own reader and its own owner.

| | Says | Kept in | Who changes it | What it may not do |
|---|---|---|---|---|
| **Skill** | how to do a kind of work | the skill store | runs propose, the owner approves | allow anything. Gates, approvals and the judge never read it |
| **Memory** | facts, preferences, history | `memory/`, `knowledge/<name>.md` | runs, the chat, the owner | loosen a rule. "Usually approved, so go ahead" is a policy change |
| **Policy** | what may be done without asking | `policies/`, `[gates]`, `[autonomy]`, the owner's answer to a card | only the owner; an unapproved edit made in a run is undone | be long: it is in every prompt, which has room for 18,000 characters of it |

A skill can say *stop and ask before a release*. It cannot make a release allowed, and it cannot stop one either: that takes a gate ([architecture.md](architecture.md#safety)). So a rule that must hold belongs in a gate or a policy, and the skill says how to work within it.

## Write one

```
review-translations/
  SKILL.md
  references/terms.md      opened only when needed
  scripts/check-keys.sh    code always needs the owner's approval
```

```md
---
name: review-translations
description: Use when a change adds or edits translated text, or when someone reports a wrong or missing translation.
---

# Review translations

Goal: a native speaker notices nothing.
Finished: every changed key was read in its screen, and terms match the list.

- Read the key where it is used before judging the words: a short label can be a verb or a noun.
- Product terms are in [references/terms.md](references/terms.md). A term that is missing there goes to the owner once, as one card.
- Leave placeholders such as `{count}` exactly as they are.
```

- **The description decides whether it is used.** It is all a run sees when it chooses. Say when to use the skill, in the words a task would use, and make it different from its neighbours.
- **State the goal and when the work is finished**, then only what a capable agent would get wrong without the text: the trap, the order that matters, the command that works.
- **Write the general rule and its reason.** Ids of the cases that led to it belong in the evidence, not in the text.
- **Move detail into `references/`**, so that a run reads it only when the case needs it.
- **What holds for one project goes into that project's own skill.** It replaces a shared skill of the same name there completely, so copy what should still apply.
- **No keys, no tokens.** The store refuses files that look like they hold one.

### Limits

`noob skill check <folder>` tests a skill against these before you propose it.

| What | Limit |
|---|---|
| Name | 1 to 64 characters of `a-z`, `0-9` and dashes, taken from `name` in the front matter; give the folder the same name |
| Description | 1,024 characters |
| `SKILL.md` | 24,000 bytes |
| Files | 60 per skill, 400,000 bytes each, 1,000,000 bytes together |
| Links | a link to `references/`, `scripts/`, `assets/` or `evals/` must point at a file in the skill |
| Paths | a path cannot be both a file and a folder |

The library holds 300 skills that are not archived, and 40 changes that wait for the owner.

Hidden files and names ending in `~` are left out. Front matter that only describes is free: `name`, `description`, `license`, `metadata`, `compatibility`, `version`. Any other key, such as `allowed-tools`, `hooks` or `model`, can change how a CLI runs the skill, so it needs the owner's approval.

## Commands

```sh
noob skill list [--project <channel>] [--json]   # version, use, and "[v4 proposed]" where a change waits
noob skill show <id> [--version N] [--json]      # text, all versions with their results
noob skill get <id> <folder>                     # an editable copy in <folder>/<name>
noob skill check <folder>                        # is it valid, and what in it needs the owner
noob skill propose <folder> --note "what and why" --evidence T-1234,D-0012 [--project <channel>]
noob skill propose <id> --remove --note "why" --evidence T-1234
noob skill rollback <id> --reason "why"          # take back a learned version
noob skill log                                   # latest changes to the library
```

An id is `<name>` for a shared skill and `<project>/<name>` for a project's own; the project is the slug of its [channel](channels.md). The terminal acts with the machine key, so it can propose but not approve. Publishing or turning down a proposal, writing and editing a skill, going back to any version, archiving and locking are done in the app, under **Skills**; a proposal that waits is on **Today** as well.

## Store and versions

The store is in the owner's Worker (`cloud/src/skills.ts`) and is the only authority. Skills do not travel through the file sync, so a machine cannot change one by editing a file. A fleet without a Worker keeps the same store in `~/.noob/skills/store.sqlite` on the machine, and its local dashboard acts as the owner.

A version never changes once it is stored. The skill points at the version in use; publishing and rolling back only move that pointer, and machines give the new version to the runs they start from about a minute later. A run that has started keeps the version it was given.

| State of a version | Meaning |
|---|---|
| `proposed` | waits for the owner |
| `active` | in use |
| `superseded` | replaced by a later version or a newer proposal |
| `rejected` | turned down; the same content is not accepted as a proposal again, but the owner can let it wait again |
| `rolled_back` | was in use and was taken back; the same content, proposed again, waits for the owner |

Each version also has an origin: `builtin` (shipped with Noob, in the first fill or a later release), `owner` (saved by the owner) or `learned` (came in as a proposal, also after the owner approved it).

An archived skill is no longer given to runs and can be restored. A locked skill takes no change by itself: every proposal waits for the owner, and the version in use is not taken back automatically.

### The shipped ones

`skills/` comes with the code. The primary fills an empty store with it. Later releases never overwrite the library. They propose the skills it lacks, and their new version of a skill whose current version came from a release. Once you or the fleet changed a skill, it is yours.

`skills/` is public. An improvement that would help everyone goes there as a pull request, without names, projects or task ids.

## How a run gets them

1. The machine asks the Worker which versions are current. It sends the revision it knows, so mostly the answer is "unchanged"; it asks at most once a minute.
2. It takes the shared skills and those of the task's projects. A project's own skill wins over a shared one of the same name.
3. It downloads the versions it does not have, checks them against their hashes and puts them into one folder. The folder is checked again before every run and repaired if something edited it.
4. The CLI gets that folder:

| CLI | How | The run sees |
|---|---|---|
| Claude Code | `--plugin-dir` | the skills in its own list, named `noob:<name>` |
| Antigravity | `--add-dir` | the skills in its own list |
| Codex, or a custom `[clis.x] command` | the prompt | names, descriptions and the path of each `SKILL.md` |

Which skills to open is the run's own choice. The prompt says to open the ones that fit, none when none fits, and that a skill never changes what is allowed.

Skills never hold up a task. When the Worker cannot be reached, the machine goes on with the versions it has. When it has never seen a library, or the library is empty, runs use the skills shipped with the code.

The chat and [MCP](mcp.md) clients can list and read skills. [Guest workers](guest-workers.md) and the judge get none.

## Proposals

A proposal needs a note (what changes and why) and evidence (task or decision ids, or a source). A skill has one open proposal at a time; a newer one replaces it. Read the waiting one first and carry over what is still right.

What happens next depends on the learning mode, which the owner sets in the app, under **Skills**:

- **Ask me first** (`review`, the start): every change waits for the owner, who sees the note, the evidence and the difference before publishing it or turning it down.
- **Low risk goes live** (`auto`): harmless changes and harmless new skills go live at once. The rest waits.

"Harmless" is decided by code (`assess`), not by the agent that proposes. These changes always wait:

- removing a skill or one of its files,
- code: any file that is not plain text or data, any executable file, and any change to a text file with a command that a CLI runs when it loads the skill (`` !`…` `` or a ```` ```! ```` block),
- front matter that changes how the skill runs,
- new wording about approvals, gates, permissions, credentials or force-pushes,
- dropping a line that forbids or requires something,
- cutting more than half of the text,
- a project's skill that would take the place of a shared one,
- content that was in use before and was taken back,
- an edit that does not start from the version in use. `noob skill get` notes which one a folder holds in `.version`; without that file, a change to an existing skill waits.

For a new skill all of its text counts as new wording. The points about wording and dropped rules go by a list of words. It is broad on purpose, because a false alarm costs one tap, but a paraphrase can get past it. **Ask me first** shows you every change. It decides what the owner gets to see. It is not what keeps a run within its limits; the gates and the policy do that, whatever a skill says.

## Results, and the way back

A run writes the skills it opened into its task, such as `skills_used: review-pr@3, website/deploy@1`. When the task ends, the store notes for that version whether it was done, failed or blocked. If the owner sends finished work back, it counts as `reopened`. `noob skill show` and the app show these numbers per version. Results are kept for about four months. Runs that used the copy shipped with the code are not counted.

They say that a skill was open when a task went well or badly, not that it was the cause. The review below looks for the cause.

One case is decided by code. A learned version is taken back when it and the version before it each have at least five runs that were done, failed or reopened, and its share of failed or reopened ones is at least 30 percentage points higher. That also happens to a version the owner approved, and the feed says so. A version the owner wrote, and a locked skill, stay.

By hand, a machine can take a learned version back to the one before it (`noob skill rollback`), unless the skill is locked. The owner can go back to any version.

## The learning loop

1. **During work.** A run returns lessons: what a later run needs and cannot find in the code. They go to `memory/experience/<project>.md`, and similar tasks get the lines that fit them. When the owner corrects Noob in the chat, the chat can save that to memory.
2. **Review.** The automation `evolve` looks at the last 7 days every night, `evolve-deep` at the last 30 days once a week. Code puts the cases together (`src/learning.ts`): failed and sent-back tasks, cards where the owner chose something other than recommended, proposed work they turned down, lessons, results per skill version, changes that were refused or taken back.
3. **Change.** With the skill `improve-skills` the run looks for causes and puts each finding where it belongs: a skill proposal, a memory edit, a pull request, or a card when it is about a permission or a setting. A change needs two independent cases or one clear correction by the owner. Most reviews change nothing.
4. **Check.** The results of the new version show whether it helped. The next review compares it with the one before.

You can switch these two automations off like any other. Runs still note lessons and may still propose a change, but nobody looks back over the weeks.
