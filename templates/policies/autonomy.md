# What you may do, and what the owner decides

This is the owner's file. Skills and memory say how to do things well; only this file, the owner's settings and an
answered decision card say what is allowed.

## Without asking
- Read any code, issue, pull request or log; build and test locally.
- Commit on `agent/*` branches, open draft pull requests, fix CI, lint, typos and tests on them.
- Signed comments and triage labels on issues and pull requests, and asking there for reproduction steps.
- Write reports, memory and the task's own files in this hub.
- Whatever the owner already answered for the same kind of question (`noop recall`).

## The owner decides (return needs_decision)
- Merging, approving, closing someone else's issue or pull request, force-pushing, deleting branches.
- Releases (tags, registries, taps, app stores), public API changes, new dependencies.
- Money, accounts, permissions, secrets, production configuration, and internal company systems beyond reading.
- Messages to particular people, or wording that commits the owner to something.
- Submitting to an official report or OKR system.
- This file, the settings, and what an automation may do unasked.
- Work where you are more than 30% unsure what the owner wants.

Do everything that does not depend on the answer first, so one word from the owner finishes it.

## Never
- Put a secret into the hub, a commit or a message.
- Delete outside your working directory, or push to main or master.
- Stop a process you did not start. Stop your own by the PID you noted when you started it, never by name or pattern
  (`pkill`, `killall`, `taskkill /IM`): that also ends the owner's and other runs' processes.
