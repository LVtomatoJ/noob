# Guest workers (shared / public machines)

A guest worker is a low-trust Noob worker for machines you share with other people, such as a Windows test box several
people's accounts log into. It is built so that the machine can neither read your fleet's memory nor be used to attack
your Noob deployment.

| | regular worker | guest worker |
|---|---|---|
| credential | shared machine key (`HUB_TOKEN`) | its own token, revocable per guest |
| hub files (memory, policies, journal, decisions, tasks) | full mirror, read/write | none |
| skills | yes | none |
| chat, settings, export/import, sign-in admin | yes | no |
| tasks | anything routed to it | only tasks explicitly assigned to that guest |
| results | applied by the fleet | stored as untrusted until you read them; nothing is applied |
| GitHub / model credentials | the fleet's | none of ours; the machine's own model login |

## Set up
1. On the primary (or any trusted machine): `noob guest invite "shared-win-1"` prints a one-time join code valid for
   10 minutes, as install lines for Windows and macOS/Linux.
2. On the shared machine, in the account that will run it, paste the line for its OS. It installs bun and Noob and
   joins as the guest, with no owner login and no machine key:
   - Windows (PowerShell): `$env:NOOB_GUEST = "<url> <code>"; irm https://raw.githubusercontent.com/LVtomatoJ/noop/main/install.ps1 | iex`
   - macOS / Linux: `curl -fsSL https://raw.githubusercontent.com/LVtomatoJ/noop/main/install.sh | bash -s -- --guest <url> <code>`
   - Noob already installed: `noob guest join <url> <code>`

   The install lines also start the guest as a per-account background service (systemd user unit, launchd agent, or
   a hidden process from the account's Run key on Windows; no admin rights). `noob guest install` / `uninstall` add or
   remove it by hand, and `noob guest run` runs it in the foreground instead. Install and log in to `claude`, `codex`
   or `agy` in that account first: the guest runs tasks with the machine's own login, on the first of them it finds
   (`--cli` on `run` and `install` picks one).
3. An idle guest asks for work every 5 minutes (`GUEST_IDLE_MS`), so an assigned task can wait up to that long to
   start. A revoked guest stops for good instead of retrying.
   The token lives in `NOOB_GUEST_HOME` (default `~/.noob-guest`; a guest from before the rename keeps `~/.noop-guest`).
   Each person/OS account on a shared machine uses its own home, so their guests never see each other's tasks or tokens.

## Use
- `noob guest assign G-xxxx T-1234 "Run the Windows install test" -b "steps…" --repo https://github.com/o/r`
  queues a self-contained task for that guest. Write the body for the guest: it gets nothing else (no memory, no
  skills, no owner profile, no other tasks). Pick any unused `T-…` id; the result comes back under it.
- When a result arrives, a notice appears in the feed. `noob guest results` shows the finished ones (text and `git diff`),
  marked UNTRUSTED; `--ack` also removes them from the Worker. Review before using any patch: nothing is merged or applied
  automatically.
- `noob guest list` · `noob guest revoke G-xxxx` (immediate; its queued tasks are dropped).

## Limits
Results are capped at 256 KB, tasks at 32 KB, 20 queued tasks per guest; a claimed task with no result returns to the
queue after 6 hours. Anyone with access to the guest's home folder can act as that guest, which only lets them take
the tasks assigned to it and send back results that you review anyway.

## Safety on the guest machine
The cloned repository is untrusted, so the agent is kept from the network and from other machines:

- Claude: the repo's own settings, hooks and MCP servers are not loaded (`--setting-sources user --strict-mcp-config`),
  and Bash, WebFetch and WebSearch are off.
- Codex: it can run commands, but only inside its `workspace-write` sandbox with the network off.
- Antigravity: commands, URLs and MCP are denied.

Only `https://` repos are cloned. Result text and patches have terminal control characters stripped before they're stored
or printed on the primary.
