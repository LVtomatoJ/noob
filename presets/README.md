# Presets

Optional automations (`routines.toml`) for software work: triage of what comes in, uptime alerts, PR review, keeping your
own PRs mergeable, nightly and macOS test runs. New installs don't get them. To add one, copy its block into `config.toml`
or make an automation in the app with its schedule and prompt. First replace `owner/app` in `pr-review`, and list your
Core repositories and your uptime alert source in `memory/projects.md`, which the prompts refer to.

While the autonomy level is `onboarding`, each run waits for your approval, except the read-only ones and `triage-inbound`.
How the work is done well is in the skills Noob ships (`skills/`), which every run can use.
