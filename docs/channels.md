# Projects (channels)

A project is a topic of work with a goal, such as "Website" or "App translations". The app calls it a project; files, code
and the API call it a channel. It is not a repository: it can have several, or none, and a task belongs to zero to three
projects.

## The file

One file per project, `channels/<slug>.md`, synced to every machine:

```md
---
name: Website
goal: The public website is correct, fast and up to date
status: active
created: 2026-01-05T09:00:00Z
repos: example/website, example/docs
---
Deploys from main. The staging address is in the README.
```

The text below the front matter is the project's notes. An optional line `due: 2026-03-01` gives it a due date,
which runs see beside the goal. You edit name, goal, due date, notes and repositories in the app, and archive or restore a
project there. The slug comes from the name once and never changes, so links and tasks stay valid.

## How work gets into a project

- You write inside the project: the chat answers there, and the tasks it makes from that conversation belong to the
  project.
- An automation names it (`project = "<slug>"`).
- Otherwise the chat chooses by the goals; the planner does for a task nobody filed; and a run names the projects its result
  is about. So a goal should say in one sentence what belongs there. Only you open a project: on the Projects page,
  or by telling the chat ("open a project for X and do Y in it"), which files that work there. The planner, runs and
  automations open none: when none fits, the task has none.
- An automation that names a project reports to that project and the main chat, whatever else its run looked at. One
  without a project goes where its result says, never where the planner guesses.
- A followup goes to the project the run names for it, else to its task's when that has just one. What an automation finds
  is filed by its own text first, and with the automation only when no project fits. The standing Slack task
  ([slack.md](slack.md)) never gets one, since it carries whatever messages arrived.

An archived project keeps its history but is not offered for new work.

## What it gives a run

- **Goal, repositories and notes** are in the prompt of every task of the project; of the other projects a run sees only
  the names. Notes are cut after 3,000 characters: keep what every run needs there, and longer facts in
  `knowledge/<slug>.md`.
- **Skills** of the project. A project's own skill wins over a shared one of the same name.
  `noob skill propose <folder> --project <slug> --note … --evidence …` offers one.
- **Lessons**: what runs learned goes to `memory/experience/<slug>.md` (of the first project when a task has several).
  Recall ranks these lines and the project's `knowledge/` file higher for its tasks.

## Its own runners and autonomy

```toml
[clis.areas]
website = ["codex", "claude"]   # who may run its tasks, in this order

[autonomy.areas]
website = "assisted"            # onboarding | assisted | autonomous
```

Nobody outside the list runs its tasks, except where a task or its automation pins a CLI (`noob add --cli`).

With `onboarding`, work Noob starts by itself waits for your approval, except read-only automations, and you answer the cards. With the other two it
starts, and the judge may answer cards; never a merge card, a Slack reply or a card that asks for the owner's approval.

The app writes the same keys to `settings.json`, which wins over `config.toml`. When the automation that started a task has
its own setting, that one counts; then the task's projects, in their order; then `clis.areas.general` and
`autonomy.level`, which cover everything else. A run can file its task under another project, but that does not raise its
autonomy: only the projects the task had before count there, for its followups too. It can lower it: where you are
stricter with the project it names, by that project's own level or by `autonomy.level` where it has none, that one counts.
The same holds when the planner files a follow-up: it then waits for your approval.

## In the app

**Projects** lists them, the busiest first. A project has:

- **Activity**: what was said inside it, plus the results and cards of its tasks and automations, which also stay in the
  main chat. The newest 200 messages load first, earlier ones on request, up to 5,000. The
  Worker never tidies away what was said inside a project; an app connected to a machine directly sees its last seven days.
- **Tasks**: open ones first, with what waits for your approval, then the history. A phone shows them above the
  conversation, on the same page.
- **About**: goal, due date, repositories, notes, who runs its tasks and how freely, its knowledge files, skills and
  automations. You archive and restore it here.

Unread counts use one record per message on each device, shared by the main chat, projects and task pages: a message read
in one place is read everywhere on that device. In a window, a right click on **Chat** in the sidebar offers **Mark all as
read**.

## Traffic budget

There is no channel poller. The pushed status makes a client fetch the channel snapshot again only when tasks, decisions or
project files changed; a heartbeat that only reports activity does not. Changes within 150 ms are one request, and a stale
response is discarded. With three owner clients and 120 tasks a day (the fleet day of `test/budget.test.ts`) that is at
most 723 snapshot requests, and none while no client is open. A client that has a project open also fetches its messages
or its tasks again when they change. Projects and the projects of a task travel in the normal file sync,
with no writes of their own.

The Worker answers from one line per task and card (`listLines` in `cloud/src/mcp.ts`), so a project's list is complete
however many tasks the fleet has ended. It holds the lines in memory and saves them, 400 to a row, each time more than 200
files have changed: with 10,000 tasks that is about 100 rows written a save, a few hundred a day. A Worker that wakes up reads
those rows and the files changed since, instead of up to 2,000 whole files per folder. When a save is refused, because the
day's writes are used up, the lists are still answered.

What was said in a project is read by its index, newest first and only as far as the page asks. The results of its tasks are
among the 5,000 newest events of the fleet, which are all that is kept of those.
