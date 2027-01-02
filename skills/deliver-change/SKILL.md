---
name: deliver-change
description: Use when implementing a bug fix, feature or refactor in a repository and taking it to a pull request, or continuing a change that is already open as one.
---

# Deliver a change

Goal: one pull request that solves the task and that the owner can judge without opening the diff.
Finished: the PR is open, the check that proves the change has run on its last commit with the output in the body, CI (if
the repository has any) is green, and every unverified part is named. Merging is a separate step that the policy decides.
A repository your prompt lists for `noob push` takes no PR; there the same evidence goes into the summary.

## Is someone on it already
- Other agents, other machines and the owner's own sessions share one GitHub account:
  `gh pr list -R <owner/repo> --state all --search "<keywords>"`. Fetch too: reported bugs are often already fixed on the
  default branch.
- If the source of your task is `followup:<task>` and that task is still open, the same change gets no second PR. Push to
  the parent's branch or report the needed change in your summary. Parent and followup have opened two PRs with the same
  commit.

## Workspace
- Work on a branch `agent/<task-id>-<slug>`; the policy's freedom to commit covers `agent/*`.
- Many tasks name no repo and so have no worktree. Add one from the owner's clone; that shares its objects and changes
  no file in it: `git -C <clone> fetch origin`, then
  `git -C <clone> worktree add --detach ~/.noob/work/<repo>-<task-id> origin/HEAD`.
- Keep the task id in every folder name. Noob keeps such folders while the task is open and clears them within days of
  its end, uncommitted edits included. Commit and push what matters.
- Split work over sub-agents only when the parts touch different files. Write the shared contract (types, wire format,
  who owns which file) before they start, and divide the CPU budget from your prompt between them.

## Check it
- Local tests, CI, merge, release and a real device are five separate facts. Report each as it is.
- Before calling a failure flaky or unrelated, run the same test on the untouched base, same machine, more than once.
- Commit before you revert your fix to watch the test fail. A broad `git checkout .` has wiped finished work.
- A missing or locked desktop is no reason to skip a UI check. The browser-check skill covers pages and app windows on a
  machine without a screen.
- Back a speed claim with before and after on one machine. Build first, then `noob bench -- <cmd>`: it pauses the other
  agents on that host, for 20 minutes at most unless you pass `--max <minutes>`. If it says the measurement is not
  isolated, say so next to the numbers.
- A platform you do not have is a followup with `requires` (for example `os:macos`, `ios`, `android`, `os:windows`) and its
  own definition of done.

## When a second look pays
A reviewer that gets only the diff and the intent catches wrong assumptions you can no longer see. It is worth one pass
for data loss, authentication, concurrency, migrations, money, formats shared by several clients, release and update
code, or code you could not run. It is waste for typos, docs, mechanical renames and behaviour a test already pins down.
If the policy in your prompt asks for a review, that settles it.

## The pull request
- Open it as a draft: that is what the policy leaves to you. GitHub and `noob pr merge` refuse to merge a draft, so name
  `gh pr ready` on the merge card. One answer then covers both.
- Body: what changes for the user, then **Testing** (what ran, output, media), **Risk** (what could break and how
  widely) and **How to revert**. Under Risk name any change to CI workflows, updaters, signing, release scripts,
  permissions or secrets: a small diff there can break every installation.
- Keep the `Agent:` commit trailer and the signature line. They are the only thing that tells fleet PRs from the
  owner's own work on the same account, and later sweeps depend on it.
- In a public or upstream repository, everything is public the moment you push: branch name, commits, logs, fixtures,
  screenshots. Keep internal hosts, project names and paths out, and send one problem per PR.
- A new user-visible feature that is not a bug fix ships as an experiment. State a keep metric (the number or owner
  signal that proves it) and a kill date, 14 days out by default, and add its line to `memory/experiments.md`. When a
  look or interaction is disputed, show 2-3 working prototypes side by side instead of polishing one.

## CI and the end
- Park on CI instead of sitting through it: `waiting`, `wait_kind` "ci", and the `gh pr checks … --json bucket` line from
  the long-wait skill as `wait_check`. That skill has the traps too.
- Green means that the tests are in the list and passed. While they are held for approval, one labeller that passed makes
  `gh pr checks` exit 0; `noob pr merge` refuses such a PR. The github-ops skill shows how to tell.
- If you depend on an unmerged PR, build on its branch and say so.
- Once the PR is merged, return `done` with any unverified part named, without followups for extra checks. Go on only with
  work the task itself asks for; Noob closes a task that waits again on a merged PR without a `wait_check`.
- If merging is next, open the decision-card skill. Where your prompt lists the repository for `noob pr merge <url>`, the
  merge itself needs no card, but the command refuses a draft; the policy decides who marks it ready.
