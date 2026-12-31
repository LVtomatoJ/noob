<img width="88" height="88" alt="" src="app/icon-desktop.png" />

# Noob

An AI agent that does the work on your own machines and asks you for the decisions.

[Install](#install) · [App Store](https://apps.apple.com/app/id6851003689) · [Desktop app](#desktop) · [How it works](docs/architecture.md) · [Contributing](CONTRIBUTING.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="website/public/shots/window-en-dark.webp" />
  <img width="100%" alt="Noob in a wide window: the places on the left, then Today with what is running and what waits for you, and the question that is open beside it" src="website/public/screenshot.png" />
</picture>

Noob is a background service on one or more of your computers, plus a small server in your own Cloudflare account. It runs the AI command-line tools you already have (Claude Code, Codex, Antigravity). You tell it what you need from a browser, a phone or the desktop app, and it comes back with a result or a question.

- **One agent does every task.** It plans, does the work and checks it. It calls in a second agent only for an independent review or for parts that can run side by side. Work that must not have your rights goes to a [guest worker](docs/guest-workers.md).
- **Skills say how.** A skill is a folder with a `SKILL.md`: how to review a pull request, write a report, judge a screen. The agent picks the ones that fit the task. Seventeen come with Noob, and you can add your own, for all work or for one project. More in [docs/skills.md](docs/skills.md).
- **Skills improve.** Noob learns from failed work and from your corrections, and proposes a new version with its evidence. You publish it or turn it down, or let low-risk changes go live by themselves. Every version is kept, and a learned one that clearly does worse than the one before is taken back automatically.
- **You decide what matters.** A merge, a release or a choice only you can make arrives as a card with options, a recommendation and what it is based on. Answer it in one tap.
- **Automations** start work by themselves, at a set time or when something happens: a daily report, a look at open pull requests, a weekly check.
- **Every machine helps.** Machines take tasks when they are online and are never waited for, unless only one of them can do the job.

It serves one person: you, the owner. There is no shared service and no account to create.

## What you need

- A macOS or Linux machine that is always on. It becomes the *primary*: it plans the work and starts the automations.
- On every machine: git (and unzip, if bun is not installed yet), and at least one of `claude`, `codex` or `agy`, installed and signed in. For work on GitHub also `gh`.
- A Cloudflare account. The free plan is enough.
- An authenticator app on your phone. Every sign-in needs it.

## Install

### 1. The primary

```bash
curl -fsSL https://raw.githubusercontent.com/LVtomatoJ/noob/main/install.sh | bash -s -- --primary
```

This installs Noob in `~/.noob`, deploys a Worker to your Cloudflare account and starts the background service. It asks which language Noob should write to you in, and whether it may learn your preferences from your Claude Code and Codex conversations on this machine. If you have used Antigravity there, it asks about that separately. Say no, or install without a terminal, and it leaves them alone. If you are not signed in to Cloudflare on that machine, it says so and goes on without the Worker: the next step deploys it.

On macOS, install from a terminal in your logged-in desktop session. Noob starts at login and prevents idle sleep while it runs. Keep that Mac logged in and awake: sleep, logout or a closed lid pauses the work until it is back.

### 2. Your settings

Run `noob edit` on the primary. It opens `~/.noob/data/config.toml` in your editor, checks what you saved and applies it:

- `[owner]`: your name and your GitHub name. `language = "en"` is there if you chose English; without that line Noob writes to you in Simplified Chinese.
- `[email]`: where sign-in codes go. You can leave it for later.

Then deploy the Worker with them:

```bash
bunx wrangler login    # only if you are not signed in to Cloudflare here yet
noob cloud deploy      # prints your Noob address, such as https://noop.<you>.workers.dev
noob restart --force   # the service starts using it
```

### 3. Sign-in

```bash
noob 2fa setup   # scan the code it shows, or type the key, into your authenticator app
```

Nobody can sign in before this. Then open your Noob address, enter your email address, the code sent to it and the six digits from the authenticator. Until `[email]` is set up, `noob login` on the primary shows the code instead.

### 4. More machines

```bash
# macOS or Linux
curl -fsSL https://raw.githubusercontent.com/LVtomatoJ/noob/main/install.sh | bash
```

```powershell
# Windows
irm https://raw.githubusercontent.com/LVtomatoJ/noob/main/install.ps1 | iex
```

It asks for your Noob address, signs you in once, and asks whether Noob may learn from your conversations on that machine. For a machine you share with other people, use a [guest worker](docs/guest-workers.md) instead: it sees only the tasks you give it.

### Or deploy the Worker from the Cloudflare dashboard

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/LVtomatoJ/noob/tree/main/deploy/cloudflare)

Use this when you cannot sign in to Cloudflare from the primary's terminal. The button asks for two values: `HUB_TOKEN`, a long random string such as the output of `openssl rand -hex 32`, and `HUB_OWNER_EMAIL`, the only address that can sign in. Then connect the primary, and go on with step 3:

```bash
curl -fsSL https://raw.githubusercontent.com/LVtomatoJ/noob/main/install.sh | bash -s -- --primary https://noop.<you>.workers.dev --token <HUB_TOKEN>
```

Email codes, language and updates work differently for such a Worker: see [deploy/cloudflare](deploy/cloudflare/README.md).

## Apps

Your Noob address works in any browser, and that is the way on Android: add it to the home screen and turn on notifications there. A notification opens the question it is about, and some browsers let you answer on the notification itself.

### iPhone and iPad

**[Noob on the App Store](https://apps.apple.com/app/id6851003689)** is free and needs iOS 15 or later. It is there in every country but mainland China. It shows notifications while it is open. For notifications at any time, also add your Noob address to the home screen in Safari and turn them on there.

**[Public test (TestFlight)](https://testflight.apple.com/join/Mkv2UKZP)** is for those who want new things early.

The Apple Watch app (watchOS 11 or later) comes only with the public test for now. It shows what waits for you, and you answer in one press. You can look at tasks, retry a failed one and dictate something to do, and a complication shows the numbers.

### Desktop

The desktop app is optional. The Mac installer places **Noob.app** in Applications. It can upgrade an existing Noop.app without changing the app ID or the folder that holds your sign-in. Windows and Linux still use the earlier name, **Noop**.

```bash
# macOS 14+ on Apple silicon or Intel, or x86_64 Linux with GTK 4.14+ and glibc 2.39+ (Ubuntu 24.04 or newer)
curl -fsSL https://raw.githubusercontent.com/LVtomatoJ/noob/main/install-client.sh | bash
```

```powershell
# Windows (x86_64)
irm https://raw.githubusercontent.com/LVtomatoJ/noob/main/install-client.ps1 | iex
```

After that it downloads new versions itself and offers a restart. The [release archives](https://github.com/LVtomatoJ/noob/releases/latest) keep their `noop-*` filenames for existing download links. On a Mac, a code-only update leaves the installed filename alone. Install the full app update or run the installer again to get the new name. The macOS app is not notarized, so macOS stops a copy downloaded with a browser until you allow it in System Settings › Privacy & Security.

### Stable and Nightly

Noob has two update channels. Stable is the default. Nightly gets new work first and is less tested. **Settings › Version** switches all your machines, their server and the desktop apps at once. Going back to stable never installs an older version: Noob waits until stable has caught up. On iPhone and iPad, stable is the App Store and Nightly is the public test.

To look around first, install any of these apps and choose **Try the demo** on its sign-in screen. It runs on your device with made-up data.

## Use

Say what you need, in your own words. Noob makes it a task, works on it and reports back.

| Today | A question | Ideas | A skill change |
|:-:|:-:|:-:|:-:|
| <picture><source media="(prefers-color-scheme: dark)" srcset="website/public/shots/today-en-dark.webp" /><img width="180" alt="Today on a phone: four things wait, and the first can be answered right there" src="website/public/shots/today-en-light.webp" /></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="website/public/shots/card-en-dark.webp" /><img width="180" alt="A question on a phone: merge the fix or not, with the test runs before and after it and the answers" src="website/public/shots/card-en-light.webp" /></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="website/public/shots/ideas-en-dark.webp" /><img width="180" alt="A talk in Ideas on a phone that ended in a plan with four steps and a button to hand it over" src="website/public/shots/ideas-en-light.webp" /></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="website/public/shots/skill-en-dark.webp" /><img width="180" alt="A change to a skill on a phone: why Noob proposes it and the line it adds" src="website/public/shots/skill-en-light.webp" /></picture> |

The app has these places:

| Place | What it holds |
|---|---|
| Today | What waits for you, what went wrong, what could follow, what is under way and what is done |
| Projects | Long-running goals, each with its own tasks, automations, knowledge and skills |
| Automations | Work that starts by itself, at a set time or when something happens |
| Skills | The library, its versions and the changes Noob proposes |
| Knowledge | Your rules, what Noob remembers and what it knows about each project |
| Machines | Which computers are online and how work is spread over them |
| Chat | Where you ask and discuss, with the model you pick, and hand over work |
| Ideas | Where you think something through before it becomes a task |

Tell the chat to open a project for something, or to check something every morning at 8, and it sets that up. Only your own word does this.

[Ideas](docs/ideas.md) is for what is not ready yet. You type, or call it, and cards beside the talk show how something is built, its steps, figures, a comparison or your own ideas. It can look up your tasks and read the code of your repositories, and changes nothing. When you say so, it lays out a plan, and one press or a word makes it a task. Calls need Codex signed in with ChatGPT on the primary; without that you type.

On a task's page you can ask about it at any time, and one press hands it what should change. The agent takes that in while it works: Claude Code and Codex at their next step, Antigravity as soon as it has finished what it is doing. A failed task can run again, and a cancelled one can come back. One search finds tasks, projects, reports and what was said.

In **Settings → Models & accounts**, choose the order of models for chat and planning, for task execution and for decision review separately. Chat and decision review run on the primary. Each machine tries its accounts in priority order within a runner. Open an account to see where it is signed in and when its quota returns.

In a conversation, pick a model by provider or search, star your favorites and arrange them on this device. Noob asks the installed runners on the primary which models the current accounts can use. If a model supports **Reasoning effort**, you can choose a level in the same picker. **Default** keeps the existing settings. A task or project chat follows the main chat until you choose a different model or effort there.

Noob can look up independent items together and follow up when it needs more information. When you hand work over, you can pick a separate model and effort for the job. A choice made on retry applies only to that attempt.

How much it does without asking is up to you, for everything or for a single automation or project:

- **Onboarding** (the start): most work it came up with itself waits for your approval, and every question comes to you.
- **Assisted**: it starts work by itself, and a second AI, the *judge*, may answer a question that your rules and earlier answers already settle. The rest comes to you, and so does every merge.
- **Autonomous**: the same, and follow-up work never waits. Under Assisted you can hold it back with `assisted_approve_followups = true`.

Three kinds of text steer it, and they are kept apart. *Skills* say how to do something. *Knowledge* is facts, history and your preferences. *Rules* say what is allowed, and only you change them: no skill can grant a permission, and an unapproved edit a run makes to the rules or settings is undone and kept aside for you. Whatever the level, Claude Code and Antigravity refuse the usual commands for merging, approving, releasing, publishing and pushing to `main` until you say yes. Codex has no such block; there the rules are in its instructions.

On a machine:

```bash
noob status            # service, machines, accounts, today's Cloudflare usage
noob tasks             # the queue and open decisions
noob add "…"           # a new task
noob skill list        # the skills in use, with their versions
noob update            # update now; this also happens by itself
noob fix "…"           # let an AI look at a broken install
```

`noob --help` lists the rest. Noob can also watch your [Slack](docs/slack.md) for messages that need you, and you can talk to it from Claude or ChatGPT through [MCP](docs/mcp.md).

## What leaves your machines

Noob collects no usage statistics. It talks to:

- your Worker, which keeps tasks, decisions, knowledge and skills;
- the AI providers, through the command-line tools and accounts you signed in to;
- OpenAI, during a call in Ideas: the sound goes straight between your device and OpenAI, with the ChatGPT account of Codex on your primary;
- GitHub: every machine updates itself from this repository, and work on repositories uses your `gh` login;
- the services you connect, such as Slack or Discord;
- the push service of your browser, or Apple's for the iPhone app where your Worker is set up for it, when you turn on notifications;
- the update address built into the desktop app (`updater` in `nsh.json`), which redirects to this repository's latest release.

When an install or update breaks and the cause is in Noob's own code, the repair agent may open a pull request here with your GitHub account. Set `push = false` under `[medic]` in `config.toml` to keep it local.

## Coming from Noop

A setup from before the new name keeps working: `noop` and `hub` still run, `NOOP_*` variables are still read, and an existing `~/.noop` folder and `noop` service stay where they are. A setup organised around agent roles moves to skills with the commands below. Update every machine first; [docs/cutover.md](docs/cutover.md) (in Chinese) has the whole order.

```bash
noob migrate           # shows every change, changes nothing
noob migrate --apply   # on the primary; what it replaces is kept in ~/.noop/migrated
```

## Name and origin

Noob began as a fork of [huacnlee/noop](https://github.com/huacnlee/noop) by Jason Lee, whose code much of it still is. It is now a separate product with its own design and releases; please do not report its problems there.

Some things keep the old name so that existing installs go on working: the release files (`noop-*`), the Windows and Linux apps, the Worker `noop` and `noop.toml`.

## License

MIT, see [LICENSE](LICENSE). What the apps contain of others for calls has notices of its own: [NOTICE](native/push-answers/NOTICE).
