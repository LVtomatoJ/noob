# Noob architecture

## Architecture

```
  app (NSH: web / macOS / Windows / Linux / phone) ── HTTPS ──┐
                                                              ▼
            Owner's Cloudflare Worker + Durable Object (SQLite)
            files + history · skills · chat feed · inbox · status · media
            sign-in (emailed code + authenticator) · Web Push · MCP
                ▲                                  ▲
                │ outbound HTTPS + WebSocket       │ outbound HTTPS
       primary (macOS / Linux, always on)   workers (macOS, Linux, Windows)
       automations, planner, chat, judge    claim tasks when online
       and tasks
                └──────────── each run: ───────────┘
              Claude Code, Codex or Antigravity + the task's skills
```

- Machines never accept inbound connections; they call the Worker.
- Shared state is a set of files: tasks, decisions, memory, policies, projects, settings. Each machine keeps a local mirror (`DATA`) so runs read and write plain Markdown; `src/sync.ts` syncs it with the Worker (`cloud/src/files.ts`).
- Commits are compare-and-swap per path (`base_version`). A 409 means another host won; task claims rely on this, so exactly one host claims a task.
- The Worker keeps `history` for 90 days, at most 20k rows and 30 versions per path, and always the latest version of a path. Past 500 MB of storage only the latest version stays, and none for `reports/`. Journals, logs, heartbeats, `memory/experience/`, `memory/lessons.md` and `memory/judge-feedback.md` have no history. In the app, **Knowledge** shows the kept versions of a file and puts one back (`/api/files/history`, `/revert`, with an owner session); the command line does not.
- Skills are not part of this sync. They have a store of their own in the same Durable Object, with their own versions ([skills.md](skills.md)).
- The primary mirrors chat events to the Worker and takes the owner's messages, settings and MCP writes from its inbox (`src/cloud.ts`). A hibernating WebSocket (`/api/host/stream`) says that something arrived; the primary then fetches the items (`GET /api/host/inbox`). It polls, once a minute, only while the socket is down.
- Other machines post their results straight to the Worker. The primary reads them into its own feed only when somebody is about to look (`cloudFeedSync` in `src/cloud.ts`): before a chat turn, and before the chat or Ideas looks up a task or the feed, at most once in ten seconds. There is no timer, so an idle fleet asks nothing, and a read writes no row.
- The primary queues messages by conversation (`src/chat-queue.ts`). An earlier turn in the same chat finishes first. Other chats and inbox delivery can continue. The chat model requests tools in its reply. The primary runs them locally using the same implementation as the MCP server (`cloud/src/tools.ts`). Each batch runs up to three reads at once and returns the results in order. The model can ask for more when a lookup depends on earlier results. Writes run after the final reply under the existing approval rules. Only a project or an automation you ask for in the chat is made just before it, so that the reply can say whether it worked and when the automation runs next (a project that comes with its first task is opened with that task). Of an automation the chat sets the name, instructions, time and project, nothing else. Task questions stay read-only.
- Chat and planning share the ordered models under `[router]`. Automatic reviews have their own `[judge]` order. Model IDs are qualified with the runner, for example `codex:gpt-6-luna`. A per-chat choice goes first. If a model fails partway through, the next one gets the completed turns as context.
- Each daemon discovers the first usable account's models for each installed runner in the background (`src/model-discovery.ts`). Claude Code reports models during initialization, Codex exposes `model/list`, and Antigravity has `agy models`. No user turn is sent. A successful list replaces that runner's presets for six hours. The daemon checks for account changes on its existing tick and retries failed listings with backoff. The primary publishes its list with status and settings. Each executing machine resolves a requested effort against its own snapshot.
- The catalog adds no Worker timer. Starting three daemons together can cost up to three shared-account reads with no data writes. An unchanged listing adds zero Worker requests per day, including when nobody is watching. A changed primary listing uses the existing status push and updates the settings and status snapshots in place. The existing host timestamp limit still applies.
- The picker groups Antigravity variants by model. It keeps each advertised ID so old selections still work. Chat carries `model` and optional `effort`. A handoff has independent `run_model` and `run_effort` fields. A Worker advertises `hub.effort` when it forwards both. The app hides the control for older Workers. The selected effort affects generation and session reuse. Tool access still follows the existing policy.
- The primary keeps up to four idle conversations for five minutes (`src/chat-sessions.ts`). Claude and Antigravity keep the CLI open for up to 12 messages or 96,000 characters of input and output. Each can also prepare one unused process without sending any user input. Codex runs an ephemeral, read-only command each time and replays a shorter history from memory, up to four messages or 32,000 characters. These are limits on keeping a conversation for the next message. They never interrupt an answer.
- On a follow-up, the primary sends the new message, changed context and new feed records. It checks file metadata for tasks the model looked up, so it can flag stale details without fetching them again. The model decides which tools to call. A different account, model, permission scope or conversation gets a fresh context. A write attempt ends reuse. The full prompt stays available if a process exits or a model fails over.
- The live channel `/api/stream?v=2&chat=1` includes short-lived `$chat` frames with the message ID, stage, optional round, model, lookup category and task count. The next model round shows the successful lookups it is reviewing. These fields travel on existing frames and leave no rows in the feed. Tool arguments, results and draft responses stay off this channel. Older clients can ignore the new fields.
- To investigate a slow reply, read `brain.jsonl` in the primary's Noob home. Compare `transport_ms` with `before_ms` (queue and preparation) and `first_reply_ms` (start of processing to the posted reply). Their sum is `end_to_end_ms`. The model round times in `model_ms` include any fallback attempts. `first_output_ms` marks the first output signal a runner emitted, which can arrive before an answer is ready. For a chat turn, `continuity` shows how it started. `fresh` means full context, `process` means a live CLI and `history` means a replay from memory. The log includes the start of each owner message and stays on the primary.

## Machine capacity

In Machines → Assign tasks the fleet limit is automatic or a fixed 1–32 tasks per machine. In automatic mode each machine takes the smaller of its CPU and memory estimates, rounded down to a minimum of 1 task. The defaults are 3 cores and 6 GB per task. These estimates do not reserve memory. CPU, memory and disk pressure can still reduce intake under either mode.

The shared `host.max_parallel` is a number or `null` for automatic. An entry in `fleet.host_parallel` is a number, `"auto"`, 0 to pause, or `null` to resume following the fleet. An explicit `[host] max_parallel` in `config.local.toml` wins on its machine. A pause leaves running work and the primary's coordination in place. Settings → Advanced settings edits shared resource thresholds, timeouts, retries and idle behavior. Changes apply as machines pick up the settings through the usual sync.

The picker checks the peer's reported free slots before yielding to a higher priority. It subtracts any additional tasks already claimed since that heartbeat. Older peers without a free count use their resource readings. An owner pin or required capability still constrains placement.

The machine reports the limit source and reason for throttling in its existing lazy heartbeat. For three machines this adds zero scheduled requests and zero extra rows written per day, including when nobody is watching. The app calculates previews from the last readings. One save reuses the existing owner settings request and inbox delivery.

## One agent, and its skills

Every task is run by the same agent, Noob. What differs between tasks is what the run is given:

- **Skills**: the shared ones and those of the task's projects. The run opens the ones that fit ([skills.md](skills.md)).
- **Project**: goal, repositories and notes of the projects the task belongs to ([channels.md](channels.md)).
- **What is known**: the lines of `memory/`, `knowledge/`, earlier lessons and past answers that match the task (`src/recall.ts`), plus the beginning of `memory/owner.md` and `memory/focus.md`.
- **Policy**: the files in `policies/`. They say what a run may do; nothing else in the prompt can. A prompt holds 18,000 characters of them (`POLICY_BUDGET`). What does not fit is cut from the other files before `autonomy.md`, and the prompt names the files that lost text, so keep them short.

`src/runner.ts` builds this prompt, runs the CLI headless and reads the result: `done`, `needs_decision`, `waiting`, `delegated` or `failed`. A task with a repository runs in its own git worktree, never in the owner's checkout; any other task runs in the data folder.

The run decides how much process the work needs. It starts a sub-agent for independent pieces that can run side by side, or for a review by a reader who has not seen its reasoning. What it cannot do itself (another machine, later, a separate result) it returns as a followup task. There is no hand-over through a chain of agents.

**Which CLI runs a task**, first match wins (`allowedClis` in `src/core.ts`):

1. the CLI pinned on the task (`noob add --cli`),
2. the owner's list for its automation or project, `[clis.areas]`; `general` there covers all other work. This list also limits which CLI may take over when an account runs out,
3. the planner's suggestion for this task,
4. `[clis] preference`, otherwise Claude Code, Codex, Antigravity.

A model chosen when handing over work moves its runner to the front of the allowed list. A one-off retry pins a runner for that attempt. Each runner uses the first model set for that retry, task, automation, project, or `general`, then its own CLI configuration. A custom launch command controls its own model. Clearing an override restores inheritance. The model recorded on a finished run is historical.

The model and its effort come from the same scope. A project that changes the model starts with that model's defaults. `[clis.efforts]` follows the area and runner keys of `[clis.models]`. Chat and review settings use the full runner-qualified ID in `[router.efforts]` and `[judge.efforts]`. When a runner no longer supports a saved level, Noob keeps the model and omits the unsupported override.

**Which machine** depends on `requires` (such as `os:macos`), a pinned `host`, and on what the machine has free. `prefer` is a wish: another machine may take the task.

## Safety

What a run may do is decided by code and by the owner, never by a skill or by memory.

- **Hard gates** (`src/gates.ts`) are deny rules for the CLI, not model judgment: `--disallowedTools` for Claude Code, `permissions.deny` for Antigravity. They cover merge, approve, release, publish, force-push, pushing to main, repo/secret admin, killing processes by name and GitHub REST loops. An owner's answer to a card unlocks merge, approve, release, publish, repository settings, push and the REST loops for that task only, until it ends. Repo deletion, secrets, `rm -rf /` or `~`, `pkill`/`killall` and `[gates] extra` stay blocked.
- **Codex and a custom `[clis.x] command` get no deny rules.** Codex runs in its `workspace-write` sandbox with network access, and the policy in the prompt is what holds it back from a merge or a release. Leave Codex out of the list of an automation or project where that is not enough.
- **Two exceptions the owner sets**: `noob pr merge` merges a green pull request of a repository listed in `[gates] agent_merge`, and `noob push` pushes to one listed in `[gates] direct_push`.
- **The owner's rules are guarded** (`src/guard.ts`). When `config.toml`, `settings.json`, a file in `policies/`, or `[autonomy]`, `[gates]`, `[judge]`, `[clis]`, `[[routine]]`, `[slack]`, `[discord]`, `[learn] history` and `antigravity`, or the machine's name in this machine's `config.local.toml` changes while a run is working on that machine, the change is undone before anything syncs, a copy stays in `HOME_DIR/held/`, and the owner gets the difference. It stands when a task running there has an answered card of the owner behind it that names the file, by itself or by its full path; the owner is then told what changed under which card. It also stands when the owner gave one of those tasks directly and only automations changed; a followup, or the Slack watch, does not count as that. A file that cannot be read is never accepted. Every `noob` command makes this check before it reads the settings. Edits in the app, with `noob edit`, or by hand while nothing runs, are the owner's.
- **Autonomy** (`src/autonomy.ts`, `src/work.ts`): `[autonomy] level`, and `[autonomy.areas]` for one automation or project.

  | Level | Work Noob starts by itself | Cards |
  |---|---|---|
  | `onboarding` (default) | waits for approval, except read-only automations, `auto_routines`, `workflow-coach` and its own housekeeping | the owner answers; the judge only records what it would have said |
  | `assisted`, `autonomous` | starts (`assisted_approve_followups` makes followups wait under `assisted`) | the judge may answer |

  At every level merge cards, Slack replies and cards marked `owner_approval_required` wait for the owner. The judge (`src/decisions.ts`) goes by policies, memory and the owner's past answers. It is not given skills.
- **A card left unanswered** for 12 hours can be taken back with `noob withdraw <D-id> "<why>"`, also by a run. Its own task goes back to the queue, checks the work again and sends a new card, so one piece of work never has two cards to say yes to. When an answer and the withdrawal cross, the first to reach the hub counts.
- **Signature**: anything posted outside Noob ends with Noob's signature, and its commits carry the trailer `Agent: noob`.
- **Failures** are retried; tooling problems go to the medic; the owner is told only about failures of work they asked for or marked urgent, in one plain sentence.
- **The machine key is the root of trust.** Every full machine holds it, and the Worker cannot tell the daemon from another process that uses it. It cannot answer cards, change settings or publish skills through the Worker, but it can write the files those end up in. The primary's own port (`[server]`, 8787) has no other credential, so there the key acts as the owner. The checks above stop mistakes and ordinary learning, not a program that sets out to abuse that key. A machine you do not trust that far joins as a [guest](guest-workers.md).

Installations from before skills had agents with roles. `noob migrate` shows what it would change and `noob migrate --apply`, on the primary, does it: per-role CLI lists and autonomy become settings of the automations those roles ran, and policies that described methods move to `memory/archive/policies/`. Tasks, decisions, the journal and the old `agents/` folder stay.

## Layout

| Path | What |
|---|---|
| `src/cli.ts` | CLI entry and the daemon loop (`pull → routines → replies → judge → run tasks → push`) |
| `src/core.ts` | config, local paths (`HOME_DIR`), tasks, claims, journal, `locked()` |
| `src/sync.ts` | file sync with the Worker (CAS commit, pull, merge of append-only files) |
| `src/integrity.ts` | torn-write protection: spots zero-filled files, durable writes, restores memory files, daily memory snapshots |
| `src/runner.ts` | prompt building, running Claude Code / Codex / Antigravity, reading the result |
| `src/skills.ts` | skills on this machine: catalogue, download, the folder a run gets, use, `noob skill …`, offering the shipped ones |
| `src/work.ts` | the owner's settings per automation or project: which CLIs, how much autonomy |
| `src/guard.ts` | undoes unapproved changes to the owner's rules |
| `src/recall.ts` | finds the lines of memory, knowledge, lessons and past answers that fit a task |
| `src/learning.ts`, `src/metrics.ts` | what the review runs read: failed, sent-back and turned-down work, skill use, and numbers per area |
| `src/rules.ts` | `rules.md` for CLIs the owner runs by hand; asks for compaction of memory files that grew too long |
| `src/decisions.ts`, `src/autonomy.ts` | the judge, proposals, graduated autonomy |
| `src/gates.ts`, `src/merge.ts`, `src/github.ts` | hard gates, `noob pr merge` and `noob push`, GitHub quota etiquette |
| `src/schedule.ts`, `src/builtin-routines.ts` | when an automation is due; the ones that come with the code |
| `src/channels.ts` | projects (`channels/<slug>.md`) |
| `src/workspaces.ts` | a git worktree for each task that has a repository |
| `src/waits.ts`, `src/supervisor.ts`, `src/stall.ts` | waiting tasks, and chasing the ones that got stuck |
| `src/accounts.ts` | multiple AI accounts, quota cooldown, remote login links |
| `src/resources.ts`, `src/bench.ts` | resource governor and disk cleanup; exclusive use of a machine for a measurement |
| `src/brain.ts`, `src/briefing.ts` | the chat; the list of conclusions worth reading |
| `src/notify.ts`, `src/server.ts`, `src/cloud.ts` | events, local API, Worker bridge and deploy |
| `src/slack.ts`, `src/discord.ts`, `src/guest.ts` | [Slack](slack.md) and Discord watches, [guest workers](guest-workers.md) |
| `src/secrets.ts`, `src/security.ts` | shared keys on this machine, `noob security` |
| `src/visual.ts` | headless GUI sessions for runs that must see an app |
| `src/medic.ts` | AI self-repair for install/update/daemon failures |
| `src/sessions.ts` | learning the owner from local Claude/Codex/Antigravity history (redacted, never uploaded raw; each machine asks at its install, `[learn] history` in `config.local.toml` for Claude Code and Codex, and `[learn] antigravity`, off unless it says `true`, for what was typed to Antigravity; `[learn] strip` cuts what other tools write into a session as the user) |
| `src/setup.ts` | init, join, install as a service, self-update with rollback |
| `src/release-channel.ts` | stable or Nightly: which branch the machines follow, and that none goes back |
| `src/migrate.ts` | `noob migrate`: from roles to skills |
| `src/env.ts` | `NOOP_*` environment variables fill `NOOB_*` and the other way round |
| `cloud/src/index.ts` | the Worker's routes, sign-in and feed |
| `cloud/src/files.ts`, `cloud/src/skills.ts` | file sync and history; the skill store |
| `cloud/src/tools.ts`, `cloud/src/mcp.ts` | tools shared by the chat and the [MCP server](mcp.md) |
| `cloud/src/budget.ts` | the daily Cloudflare budget and what is dropped when it runs short |
| `app/App.tsx`, `app/shell.tsx` | the NSH client: sign-in and window; the places, the pages open in them, keys and notifications |
| `app/pages/` | the places and pages: today, projects, automations, skills, knowledge, machines, chat; handing over a job, search |
| `app/desk.ts`, `app/parts.tsx`, `app/ui/` | what a page is given, the pieces pages share, the component layer ([`DESIGN.md`](../DESIGN.md)) |
| `watch/` | the watchOS companion: decisions, tasks, dictation, and the WidgetKit complication ([watch.md](watch.md)) |
| `templates/` | default config, policies and memory seeded into a new install, and the shipped skills |
| `presets/routines.toml` | optional automations to copy |

Machines download the web client from the latest release (`src/webclient.ts`); `app/build-web.sh` builds it locally.

### Files on one machine

`HOME_DIR` is `$NOOB_HOME`, else an existing `~/.noop` or `~/.agent-hub`, else `~/.noob`. Nothing in it is synced except `data/`.

| In `HOME_DIR` | What |
|---|---|
| `noop.toml` | Worker URL and machine key (readable only by you). The owner's rules are not read from it: `[autonomy]`, `[gates]`, `[judge]`, `[clis]`, `[[routine]]`, `[discord]`, and of `[slack]` only the tokens |
| `data/` | the mirror (`DATA`). In it `config.local.toml`, `logs/` and `locks/` stay on this machine; `logs/runs/` has the full log of each run |
| `sync.json`, `sync-base/` | sync state, and the last synced content of each file |
| `skills/` | catalogue, downloaded versions and the folders runs read. Without a Worker also the store itself, `store.sqlite` |
| `work/` | worktrees of tasks (`[resources] workspace_dir` moves it) |
| `accounts/` | extra AI accounts |
| `memory-snapshots/<day>/` | one copy of the memory files per day, newest 14 kept |
| `rules-seen/`, `held/` | the rules as the owner last left them; changes the guard undid. Both sit beside the sync state |
| `migrated/<time>/` | files `noob migrate` replaced |
| `rules.md` | policies and memory in one file, for CLIs the owner runs by hand |

With a Worker, everything in `skills/` can be deleted; it is downloaded again.

## Worker API

Auth: `Authorization: Bearer` with the machine key or an owner session from sign-in. Every route also takes it as `?token=`; use that only for WebSocket and image URLs, which cannot send headers. In the table, *owner* needs an owner session, *machine* needs the machine key, and *both* takes either.

| Route | Who | Purpose |
|---|---|---|
| `POST /api/auth/start`, `/verify`, `/logout` | public | sign-in with an emailed code and the authenticator |
| `GET /api/feed`, `WS /api/stream?v=2` | both | chat timeline and live status, with optional progress via `&chat=1` and the talks of Ideas via `&ideas=1` |
| `POST /api/messages` | owner | a message, or the answer to a card |
| `GET /api/status`, `/api/settings` | both | dashboard, UI-adjustable settings |
| `PUT /api/settings` | owner | change them |
| `GET /api/usage` | both | today's requests, rows and storage against the budget |
| `GET /api/tasks`, `/api/tasks/get` | both | task list and one task |
| `POST /api/tasks/cancel`, `/retry`, `/restore`, `/api/routines/run` | owner | cancel a task, run a failed one again, take a cancel back, start an automation now |
| `GET /api/search` | owner | words in the messages and reports |
| `GET /api/ideas`, `/api/ideas/get` | both | the talks of Ideas ([ideas.md](ideas.md)) |
| `POST /api/ideas` | both | the owner's changes to a talk, or the primary's |
| `GET /api/channels`, `/api/channels/feed` | both | projects and their digest |
| `POST /api/channels` | owner | open, edit, archive a project |
| `POST /api/uploads`, `/api/media`, `GET /media/<id>` | both | images sent with a message, screenshots and recordings |
| `/api/push/vapid` | both | Web Push key |
| `/api/push/answer` | owner | answer from a notification |
| `/api/push/subscribe`, `/unsubscribe`, `/test` | owner | Web Push for a device |
| `POST /api/push/phone` | owner | this iPhone takes pushes from Apple ([ios-push.md](ios-push.md)) |
| `GET /api/files/list`, `/read`, `/search` | both | read policies, memory, knowledge, closed decisions, reports |
| `POST /api/files/write` | owner | edit a Markdown file in `policies/`, `memory/` or `knowledge/` |
| `/api/files/history`, `/revert` | owner | audit and undo |
| `/api/files/changes`, `/commit` | machine | file sync |
| `GET /api/skills`, `/get`, `/log`, `POST /api/skills/fetch` | both | catalogue, one skill, changes, file contents |
| `POST /api/skills/propose`, `/seed`, `/rollback` | both | offer a change, fill an empty store, take a version back; a machine can roll back only a learned version |
| `POST /api/skills/save`, `/publish`, `/reject`, `/reopen`, `/archive`, `/restore`, `/lock`, `/mode` | owner | decide about skills |
| `POST /api/events`, `PUT /api/host/state`, `GET /api/host/inbox` | both | the primary's bridge: events and status up, the owner's messages down |
| `WS /api/host/stream` | machine | tells the primary that its inbox has something, and how many clients are watching |
| `POST /api/host/join` | owner | a new machine gets the key |
| `/api/host/2fa*`, `/login-code`, `/revoke-sessions`, `/export`, `/import` | machine | authenticator setup, sign-in without email, sign everyone out, move to another Worker |
| `POST /api/fleet/update`, `/api/fleet/auth`, `/api/slack/check`, `/api/briefing/feedback` | owner | requests the primary carries out |
| `GET /api/allow-ips`, `/api/secrets`, `/api/mcp-oauth` | both | allowed addresses, names of shared keys, remote MCP servers signed in to |
| `PUT /api/allow-ips`, `/api/secrets`, `POST /api/secrets/reveal`, `/api/mcp-oauth/start`, `DELETE /api/mcp-oauth` | owner | change them; only keys of AI accounts can be shown again |
| `GET /api/secrets/values`, `POST /api/host/allow-ips` | machine | the values for runs; how applying the address list went |
| `/api/guests*`, `/api/guest/*` | see [guest-workers.md](guest-workers.md) | guest machines |
| `/mcp`, `/oauth/*`, `/.well-known/*` | see [mcp.md](mcp.md) | Claude and ChatGPT as clients |
| `GET /api/updates/direct/*`, `/api/updates/nightly/*` | public | where installed apps look for an update; redirects to the latest GitHub release, or to the newest version for the Nightly channel |

Everything fits the Cloudflare Free plan with room for the owner's other projects: no polling where the Worker can push, and no history for logs. Once a day passes 70 % of what the plan allows (`SHED`), the Worker drops routine notices and puts off journals and heartbeats. The owner's messages, tasks and cards go on, and so do notices about a task and Noob's answers to the owner.

On the Workers Paid plan, set `plan = "paid"` under `[cloud]` in `config.toml`. From its next deploy the Worker measures against that plan, and shortens the files' history only past 5 GB instead of 500 MB. In both cases `policies/`, `memory/`, `knowledge/`, `config.toml` and `settings.json` keep their last ten versions.
