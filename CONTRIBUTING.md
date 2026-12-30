# Contributing to Noob

For people and AI agents who change this repository. How Noob works is in [docs/architecture.md](docs/architecture.md).

## Third-party pull requests

Accepted:

- Bug fixes.
- Security fixes.
- Performance optimizations.

Everything else is declined: new features, and changes to the product's design, scheduling, workflows or details. Keep a fix to the existing behavior and do not bundle anything else with it.

Open the pull request against `nightly`, where all new work goes. `main` is the stable version that every machine follows by default; a check refuses anything there but `nightly` itself and the owner's `hotfix/*` branches.

## Principles

- One owner. Noob serves one person, on their own machines and their own Cloudflare Worker. There is no multi-tenant or shared service.
- One general agent. What it can do well is a skill (`skills/` for the shipped ones), what it knows is memory, and what it may do is policy. Keep the three apart: gates, approvals and the judge never read a skill.
- The owner sees results and decisions, not raw errors, failures of internal automations or test data.
- Noob has to run on Cloudflare's free plan. `test/budget.test.ts` simulates a day and fails above the target; read the budget rules in [AGENTS.md](AGENTS.md) before you add anything that talks to the Worker.
- This repository is public. No personal data, real host or project names, or secrets, in code, templates, tests or screenshots.
- Everything is Bun and TypeScript. The client is written with [NSH](https://nsh.dev).

## Development

```bash
bun install
bun test                 # unit and sync tests
bunx tsc --noEmit
bash test/e2e.sh         # end to end and offline: a fake CLI and a local fake of the Worker
bash test/skills-e2e.sh  # two machines and a whole Worker on a local port
```

Never run a test against a production Worker or a live data folder.

The Worker, locally:

```bash
cd cloud && bunx wrangler dev --port 8799 --var HUB_TOKEN:test
```

The file sync harness is a Worker of its own, without sign-in:

```bash
cd cloud/test && bunx wrangler dev --port 8799
bun cloud/test/run.ts http://127.0.0.1:8799      # from the repository root
```

The client: CI tests and packages it with the NSH release in the repository variable `NSH_VERSION`, or `v0.11.1` when that is not set. Use the same one. `nsh.json` is at the repository root and names the entry `app/App.tsx`, so run `nsh run` and `nsh test` from the root. `app/build-web.sh` builds the web client into `app/dist`, which is not in git; `wrangler dev` needs that build. A machine keeps a local build instead of downloading the release's. Look and layout: [DESIGN.md](DESIGN.md) and [app/ui/README.md](app/ui/README.md).

`bun run demo` serves the app's demo over HTTP for work on the network path; sign in with any email, code `DEMO2026` and 2FA `000000`.

The website is separate: [website/README.md](website/README.md). `website/` is the project's site; `web/` is the page an owner's Worker serves.

## Releasing the client apps

Machines and their Worker follow a branch, without a release: `main` on the stable channel, `nightly` on Nightly. A release is for the desktop apps and the web client.

Push a tag on a commit of `nightly`, or of `main` after a hotfix: `vX.Y.Z`, higher than the last one. A commit that `main` has becomes a stable release, any other a pre-release for the Nightly channel. [AGENTS.md](AGENTS.md) ("Client releases") says how the number is made. The update window in the app shows GitHub's generated notes. To write your own, create a draft release for the tag first (`gh release create vX.Y.Z --draft --notes-file <file>`). The workflow adds the files to that draft but leaves it a draft: publish it when the run is done (`gh release edit vX.Y.Z --draft=false`).

[release.yml](.github/workflows/release.yml) then does the rest:

- `package` builds Linux (x86_64), Windows (x86_64), macOS (Apple silicon, and Intel from the same runner) and the web client. There is no Android build. The macOS apps are signed ad hoc, not notarized.
- `publish` signs the update and puts everything on a GitHub release:
  - `noop-linux-x86_64.tar.gz`, `noop-windows-x86_64.zip`, `noop-macos-arm64.zip`, `noop-macos-x86_64.zip` and `noop-web.tar.gz`, whose names never change: the installers, the machines and the Worker template download these;
  - `noop-<version>-…` archives and `noop-<version>.nshpkg`, which installed apps update from;
  - `direct-latest.json` with its signature, the update manifest, and `sha256sums`.
- `nightly` copies the newest version's files, stable or not, to the pre-release `latest-nightly`, where the Nightly channel reads them.
- `ios` and `testflight` build the iPhone app and upload it to the TestFlight account of this repository's owner. It is not part of the public release, and a failure there does not hold the release back.

A Nightly version that proved itself becomes the stable one without a new build: `bash scripts/promote-release.sh vX.Y.Z` checks it and shows what would happen, `--yes` moves `main` forward to its commit and makes its pre-release the latest release.

After a hotfix on `main`, merge `main` into `nightly` and tag a new version there.

The tag sets the version. The build number is `BUILD_BASE` plus the run number; installed apps refuse a build older than one they ran, so `BUILD_BASE` never goes down. A release that changes only the app's TypeScript reaches installed apps as the small signed package; one that needs a newer NSH runtime replaces the whole app.

The update is signed with the secrets `NSH_PACKAGE_KEY` and `NSH_PACKAGE_CERT`. The matching public keys and the update address are in `nsh.json` and are built into every installed app: change either and every client has to be reinstalled by hand.

A pull request that touches the workflow, `nsh.json`, the client installers or the packaging scripts builds all packages without publishing them.
