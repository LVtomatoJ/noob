## Workflow for Small Fixes

For small fixes with clear scope and acceptance criteria, make the change directly and verify it. Do not create design documents, specs, implementation plans, or extra approval checkpoints. Use a full design and planning workflow only when the change affects architecture or public APIs, spans multiple subsystems, or has materially ambiguous requirements.

## Checks

```bash
bun test [word…]          # unit and sync tests; a word picks files: bun test migrate names
bun run eval              # offline invariant evals (3-impl API parity, budget, upstream-sync, naming, leaks)
bunx tsc --noEmit
bash test/e2e.sh          # offline: a fake agent CLI and the Worker's code over local SQLite
bash test/skills-e2e.sh   # two machines and a whole Worker on a local port
nsh check                 # the client's types, from the repository root
nsh test [--filter text]  # the client's tests, headless; also takes a file: nsh test app/demo.test.tsx
cargo test --manifest-path native/push-answers/Cargo.toml   # our own crate: the line of a call
```

- In a fresh clone or git worktree, run `bun install --frozen-lockfile` before `bunx tsc --noEmit` (otherwise `tsc` fails with `TS2688: Cannot find type definition file for 'bun'`).
- Use the NSH release CI uses: the repository variable `NSH_VERSION`, else the version written in `.github/workflows/ci.yml`. Another NSH can pass here and fail there.
- `nsh` fails with "mismatched types" in `nsh-app-…-describe` on a machine new to this repository: run `bash scripts/pin-nsh-core.sh` once. CI does it in every job that uses `nsh`.
- Try things by hand in a scratch `NOOB_HOME` and `HUB_DATA`, never in a live data folder or against a deployed Worker.

## Main is live

There are two update channels, one switch for a whole fleet (`[update] channel`, or Settings › Version): stable, the default, follows `origin/main`, and Nightly follows `origin/nightly`. A machine updates itself when idle; the deploying machine then redeploys the Worker if `cloud/` or `app/` changed. The web client and the installed apps change only with a `v*` tag. So merging into `main`, deploying the Worker and tagging each need the owner's word.

- New work goes into `nightly`: open every pull request against it. `main` takes only `nightly` itself, by promotion, and `hotfix/*` branches (`.github/workflows/target.yml`). While there is no branch `nightly`, `main` takes everything.
- After a hotfix, merge `main` into `nightly` at once and tag a new Nightly. Until then nothing can be promoted, machines that already have the hotfix wait, and the newest version, which Nightly apps take, is the hotfix without the work on `nightly`.
- Never force-push or delete `nightly` or `main`: machines find out by ancestry what they may move to (`src/release-channel.ts`), and none goes back to an older commit. A fleet that returns to stable stays where it is until `main` has caught up.

## Cloudflare Free Plan Budget (hard rule)

Noob must run on the owner's Cloudflare Workers Free plan. The free plan allows, per account per day, 100k requests, 5M SQLite rows read and 100k rows written, and 5 GB of storage in total. Past a limit every operation of that kind fails until 00:00 UTC, and the account is shared with other projects. Noob's own steady state must stay under `TARGET` in `cloud/src/budget.ts`, a fifth of the free plan.

- `test/budget.test.ts` simulates a fleet day and fails when it goes over `TARGET`. Never raise `TARGET` or loosen the simulation to make a change pass. Redesign the change instead.
- `[cloud] plan = "paid"` tells the Worker (`HUB_PLAN`, at its next deploy) that the account is on the paid plan. That moves the levels at which the Worker reacts (`PLANS` in `cloud/src/budget.ts`), never `TARGET`.
- Anything that talks to the Worker on a timer, or once per event, needs a budget argument before it lands: requests per day for three machines, rows written per request, and what it costs while nobody is looking.
- No polling where a push exists. Owner clients take `$status` frames over `/api/stream?v=2`, and the primary takes inbox nudges over the hibernating `/api/host/stream`. Fall back to slow polling only while the socket is down.
- Journals, logs and heartbeats (`latestOnly`) keep no history and are pushed lazily. Pulls are debounced. Do not add `{ force: true }` pushes outside shutdown and owner-visible update steps.
- No `OFFSET` pagination and no full-table scans on request paths. Rows read are billed per row, so walk by key and keep an index for every `WHERE`.
- The Worker meters itself (`/api/usage`; `noob status` prints today's numbers) and sheds fleet chatter past `SHED`. After deploying a change that affects traffic, check `/api/usage` or the Cloudflare analytics a few hours later.

## Skills, memory, policy

One general agent does every task. A skill holds method, `memory/` and `knowledge/` hold facts and history, policy (`policies/`, `[gates]`, approvals) holds the hard limits. Put a new rule where it belongs, never in two of them.

- The Worker's store (`cloud/src/skills.ts`) is the only source of skills. Machines download versions and may only propose; publish, reject, archive, lock and the learning mode take an owner session. With learning on `auto`, a proposal that `assess` finds harmless goes live at once.
- `src/gates.ts`, the judge and the approvals never read a skill: what a skill says cannot grant anything.
- `src/guard.ts` undoes what a run changes in `config.toml`, `settings.json`, `policies/` or the rules in `config.local.toml`, unless an answered card names the file. Code that writes one of these for the owner calls `acceptRule(<file>)` right after.
- The API the app uses has three implementations: `cloud/src/index.ts`, `src/server.ts` and `handle()` in `app/demo.ts`. Change them together.
- An app or a machine is often newer than the Worker it talks to. It must work there: a 404 or a missing field means "not there yet".
- `skills/` ships to every install. Private skills, memory and what an owner prepared for `noob migrate` never enter this repository.
- This repository is public and other people run Noob. What belongs to one owner never enters its code, tests, commits, branch names or pull requests: the names and text formats of tools only they use, their private projects, machines, task and card numbers, figures from their data. What one owner needs becomes a general setting, empty by default, and their values stay in their own `config.toml`.

## Names

The product is **Noob**, the command `noob`. Use that name in everything people read. Older spellings keep working: the commands `noop` and `hub`, `NOOP_*` variables (`src/env.ts`) and their services (tested in `test/names.test.ts`), and the homes `~/.noop` and `~/.agent-hub` (`HOME_DIR` in `src/core.ts`).

These identifiers keep the old name until the owner decides; `docs/cutover.md` says what each change costs: the bundle IDs `dev.noop.app` and `com.lvtomatoj.noop`, `"name": "Noop"` in `nsh.json` and the Windows and Linux binaries named after it (the direct Mac and TestFlight builds use `Noob` via `scripts/prepare-client-release.py`), the Worker name `noop`, `noop.toml`, the release assets `noop-*` and the header `x-noop-host`.

The owner's address is `noob.lvtomatoj.stream` since 2026-12-25. `noop.lvtomatoj.stream` is the same Worker and must stay: installed clients update from it. Both are custom domains attached to the Worker in the owner's Cloudflare account, and a deploy leaves them as they are. Never put them into `cloud/wrangler.toml`: everybody deploys with that file, and in another account they fail the deploy. If one is ever lost: `bunx wrangler deploy --name noop --domain noob.lvtomatoj.stream --domain noop.lvtomatoj.stream` in `cloud/`.

The repository was `LVtomatoJ/noop` until 2026-12-25. GitHub forwards the old address, which existing installs and links use, as long as nobody creates a repository with that name again.

## The app

- The demo runs entirely on the device (`app/demo.ts`): "Try the demo" on the sign-in screen, `demo@example.com` as the email, or `demo` as the server address with code `DEMO2026` and 2FA `000000`. Use it for screenshots and reviewers, never a real server. Keep it working when the API changes; `app/demo.test.tsx` covers it.
- An agent may have a few things drawn under its words (`app/blocks.ts`): it picks a kind and fills in the data; the look, the links and what a press does are the app's. Keep to a few general kinds. The words are complete without them (chat apps, notifications, the judge and older apps get only those), nothing in a block approves anything, and blocks keep plain colours because the claims are the agent's. No line of text says so.
- An agent's `.html` attachment opens inside the app, in the reader's pane (`app/web-page.tsx`). Its code is whatever an agent wrote, so it is shut in: a policy stands in front of it (`pageHtml` in `app/files.ts`), it can load and send nothing, keeps no storage and has nothing in the app it can speak to. The native apps also refuse every way to another page; in a browser its frame has an origin of its own, but it could still open one, so a page is no place to ask for a secret. The servers go on sending the file as a download, never as a page. NSH links WebKitGTK into the Linux app as soon as the app can make a web view, so `scripts/prepare-client-release.py` replaces that one file there: make no web view anywhere else. On Linux the file is downloaded like any other.
- Talking and handing over are kept apart. What is said on a task's page only asks (`mode: "ask"`) and changes nothing about the task; words that may answer its open card, or tell a failed task what to try, go on as before. A press on what Noob offers, the work under an answer (`do`) or a suggestion (`next`), hands that very line over (`mode: "do"`): it can be undone for a few seconds and never answers a card. Every message the chat handled gets an event with `re`, its id, or the app goes on showing "thinking". A fleet without `status.chat` gets none of this.
- Real work is longer than the demo: task titles run to 70 characters, options to 400, twenty jobs stand in line, steps are raw commands. Look at a changed page with such data at 402 points wide before it ships. Today and the tray window answer in one press with an option's short name, as long as no two of a card are alike (`answersHere` in `app/message.tsx`); the card holds every word, and an answer can be undone for a few seconds. An option without a short name is sent only from where the owner could read all of it (`pressable`).
- The headless tests and the browser draw our own tab bar. The iPhone has the system's (`SystemTabs` in `app/ui/screen.tsx`), which only a simulator or a phone shows.
- NSH's bottom `Sheet` lifts itself above the keyboard: adding the keyboard's height again pushes it off the screen. `Intl` and `toLocale…` ignore the language they are given, so write dates with the helpers in `app/hub.ts`.
- An iPhone build must be linked against an SDK with Liquid Glass. Run `scripts/check-ios-sdk.sh` on the packaged executable: NSH may use a prebuilt runtime, so the installed Xcode proves nothing. The script wants SDK 27 unless `IOS_SDK_MIN` says otherwise.

## Client releases

- Installed apps read `https://noop.lvtomatoj.stream/api/updates/direct/latest.json`; the Worker redirects it to this repository's latest GitHub release. On Nightly they read `/api/updates/nightly/latest.json`, which leads to the pre-release `latest-nightly`. The URLs and the keys are built into the installed app: changing one means reinstalling every client by hand. An app that was installed before it knew the Nightly address goes on updating from stable.
- Tag a commit of `origin/nightly` or `origin/main` as `vX.Y.Z`, higher than the last tag of either (so far `Z` is the upstream patch × 100 + n: `v1.2.1601` was the first release on top of upstream 1.2.16). The workflow builds macOS, Linux, Windows and web, with build number `BUILD_BASE` + run number. The update window shows the text of a draft GitHub release written before the tag, else GitHub's generated notes. The workflow leaves such a draft a draft: publish it afterwards (`gh release edit vX.Y.Z --draft=false -R LVtomatoJ/noob`), or no client sees it.
- A tag whose commit `main` has is a stable release, any other a pre-release, for Nightly. `latest-nightly` always holds the files of the newest version of either kind (`scripts/latest-nightly.sh`, run by `nightly.yml`); its tag never moves. If its files are behind, run that workflow by hand.
- To make a Nightly version stable: `bash scripts/promote-release.sh vX.Y.Z` shows what it would do, `--yes` moves `main` forward to that commit and makes its pre-release the latest release. Nothing is built again. The App Store version stays by hand.
- Machines and the Worker serve the web client of their channel's latest release (`src/webclient.ts`). The Worker takes a new one at its next deploy.
- A release that changes only TypeScript reaches installed apps as a signed package. The macOS build uses the same `macos-26-intel` pool as CI and iOS. It cross-builds for Apple silicon, verifies both bundles and tests the installer on Intel. Both Mac builds target macOS 14.
- The secrets `NSH_PACKAGE_KEY` and `NSH_PACKAGE_CERT` hold the release key and its certificate. The root key is kept by the owner, outside every repository. The certificate ends on 2027-12-23: certify the release key again before then (`nsh certify --root root.secret --key release.pub --apps dev.noop.app -o release.cert`) and replace the secret.
- The iPhone app is `com.lvtomatoj.noop`: TestFlight for the owner and, once Apple has approved it, the App Store in every country but mainland China. Its listing is `store/`. A tag only uploads the build to TestFlight; putting it in the store takes a new version with that build in App Store Connect, and submitting it for review needs the owner's word. The same tag builds it: `ios` compiles without secrets and `testflight` signs and uploads (`scripts/release-ios-testflight.sh`). A failure there does not hold back the desktop release. Rerun the failed job only if Apple has not taken the upload yet: it takes a build number once, so after that, tag the next version. It has no `updater`: every change reaches the phone as a new TestFlight build, and a build expires after 90 days.
- GitHub's Intel runner has iOS SDK 26, so these jobs set `IOS_SDK_MIN=26`.
- `scripts/prepare-client-release.py` links our own crate, `native/push-answers`, into the iPhone app (buttons on a push, the watch, calls) and the Mac, Windows and Linux apps (calls), not into the web client. nsh-extra's `push` (`cloud/src/apns.ts`, `docs/ios-push.md`) is the iPhone's alone: in `nsh.json` it would stop the update packages.
- A change in the crate, or anything else native, reaches installed desktop apps only as a whole app: NSH's update window offers it soon after the start and once a day, and Settings › Version keeps offering it. The same release's package comes first, and one package serves every app, with the crate, with an older one and without. So nothing but the iPhone build may import the crate: `app/native-call.ts` loads it as the app runs. A package does not name an app's own crate among its needs, so newer code must work with an older one.
- The `testflight` environment gives its secrets only to `v*` tags: the distribution certificate and profile, which end on 2027-12-23, and an App Store Connect key with the Developer role. The owner keeps the originals. `IOS_APP_ID` there is a variable, the app's numeric Apple ID.
- `scripts/release-ios-app-store.sh`, `scripts/release-mac-app-store.sh`, the `store` channel and the store IDs in `nsh.json` belong to upstream's accounts. Nothing here can publish with them.

## What a merge of upstream must keep

The product started as a fork of huacnlee/noop. It takes single fixes from there and no longer merges it as a whole: upstream moved the server to `backend/` (#689) and keeps the fixed roles this repository dropped. `skills/upstream-sync/SKILL.md` says how to pick. Fetch upstream with `--no-tags` and never push an upstream tag here: a `v*` tag starts a client release. Never rebase or force-push. A picked commit can bring back what was taken out, so check that all of these survive:

- One agent, no roles: `git ls-files templates/agents presets/agents` prints nothing, and `bun test skills guard migrate` passes.
- The name: `git grep -n Noop -- app src cloud/src ':!*.test.*'` finds only what keeps old installs working.
- The logo, a cap with a propeller: `app/logo/`, `app/tray.svg` and the icon files `scripts/make-icons.sh` makes from them. Upstream's is an infinity ribbon.
- No usage statistics, which upstream sends to its author: `git grep -i nsmetry -- ':!AGENTS.md'` finds nothing.
- Antigravity (`agy`): upstream removed it in #672 (`a5f267a`). Keep the CLI, its accounts, hard gates and output parser, `ask()`/`quickAsk()` support, the CLI choices the server offers (`src/server.ts`), and in the client its rows and labels in Settings › AI accounts and the runner order (`RunnerPick` in `app/parts.tsx`, for Automations, Projects and Machines). `bun test agy` and the accounts page test in the app must pass.
- Approvals held for the owner (`owner_approval_required`, #6), which upstream reverted in #669.
- The update chain: `updater` in `nsh.json`, the direct URL in `scripts/prepare-client-release.py`, the redirects in the Worker's `/api/updates/direct/` and `/api/updates/nightly/`, `LATEST` and `NIGHTLY` in `src/webclient.ts`, the base URL in `install-client.sh` and `install-client.ps1`, and `release.yml` (targets, `BUILD_BASE`, the Intel macOS runner, no Store steps). `git grep -F allsum.io -- ':!AGENTS.md'` must find nothing.
- The iPhone app: the `ios` and `testflight` jobs and `noop-*` in `publish` (`release.yml`), `--channel testflight` in `scripts/prepare-client-release.py`, `IOS_SDK_MIN` in `scripts/check-ios-sdk.sh`, and "Updated by the App Store or TestFlight" in Settings › Version, and the notice with the privacy policy on the sign-in screen (`Consent` in `app/sign-in.tsx`), which the App Store asks for.
