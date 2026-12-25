---
name: security-check
description: Use when checking the security of this computer and of the Noob deployment, as the weekly routine does, or when asked whether a machine, its logins, open ports or stored secrets are safe. Read-only. Not for reviewing code.
---

# Security check

Goal: the owner learns what somebody could use against this machine today, with the evidence and the fix, and is not asked again about a risk already accepted.

Each machine checks itself. Observe and report, and change nothing, not even an obvious `chmod`. Use no sudo and nothing that asks for a password or opens a dialog: a headless run hangs there until it is killed.

## Noob

Run `noob security` and put its output in the report as is. It covers the Worker (2FA, sessions, OAuth clients, owner allow-list, mail, IP allow-list) and this machine's Noob files and listening address. Exit code 1 means it printed a ✗ line, not that it failed. The output names email addresses and sessions, so it stays in the report and never goes into an issue or PR.

## This computer

Skip what does not apply to this OS. Exact commands and how to read them are in [references/host-commands.md](references/host-commands.md): open it for a command that works without root, or when a result looks odd.

- OS and package updates pending, security ones first. Last reboot, if a kernel update is waiting for one.
- Firewall on. Sockets reachable from beyond localhost, and what owns them.
- SSH server: running, password login, root login. Permissions of the keys in ~/.ssh and of authorized_keys.
- Disk encryption, screen lock, automatic login.
- Recent logins from unexpected places. New launch agents, systemd user units, timers or cron jobs since the last report.
- Secrets other accounts can read: ~/.noob, ~/.claude, ~/.codex, ~/.config/gh, ~/.aws, `.env` files in the work folders. Look at permissions only and never print contents.

## Reading the results

- What cannot be read without root is "not checked", with the command that would show it. It is not "off" and not "fine".
- Compare with this host's previous report in reports/security/. New and worse findings lead. Known ones take a line each. A risk the owner accepted in a closed decision stays listed as accepted, and is raised again only when it got worse.
- Grade by who can use it, not by a checklist:
  - High: usable today from outside this account. A ✗ line from `noob security`, unless it only says that the Worker gave no answer (unreachable, HTTP error, this machine blocked or its key rejected), which is "not checked". A secret file other accounts can open, a login, key or startup item nobody can explain, password SSH or an unknown service reachable from the internet or a shared network.
  - Medium: needs one more step. Security updates or a reboot waiting, no firewall behind a router, an unencrypted laptop disk, no screen lock where others can reach the machine.
  - Low: hygiene.
- An unknown login or key is an incident, not a finding for next week. Save the log lines, delete nothing, and tell the owner now.
- Usual false alarms: a folder with mode 755 whose secret file has 600. A 644 file inside a home folder with 700. A listener bound only to a VPN address. A socket shown without an owner, which just belongs to another user. No disk encryption inside a cloud VM, where the provider does it below.

## Report and result

Write reports/security/<YYYY-MM-DD>-<host>.md in the hub: a verdict line, then findings by risk (high, medium, low), each with its evidence and the exact fix command. The folder syncs to the cloud, so no secrets and no file contents.

- A fix command must be safe to paste. Turning off password SSH before a key login has worked in a second session locks the owner out. So does enabling a firewall before allowing the SSH port. Put the safe order into the fix. Say when it needs sudo, because then the owner has to run it.
- The summary has one verdict line (for example "This machine: 2 high-risk"), the high-risk items and the report path. Attach the report.
- A high risk that is new, worse or not yet answered: `needs_decision`, with the options to fix it now, as a follow-up, or to accept it. Set `owner_approval_required: true`, or the judge may accept the risk in the owner's place. Otherwise: `done`.
- Name this machine in the question. Cards of one routine with the same wording are merged, so two machines asking "Fix the high risks?" overwrite each other's findings.
- Return the follow-up only in the run that resumes with the owner's "fix": next to the card it is created at once, before any answer. Name the decision in it and give it `requires: "host:<this host>"`, or another machine may pick it up and "fix" itself.
- This result is meant to arrive every week. Phrases like "no changes", "nothing new", 「没有新」 or 「未做任何修改」 keep a routine's `done` out of the owner's chat, unless a report is attached.
