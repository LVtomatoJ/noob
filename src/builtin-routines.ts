// Routines every Noob deployment has, defined with the code (not in config.toml) so fixes and new safety checks reach
// every fleet with the next update. A [[routine]] of the same name in config.toml replaces one; the settings page can
// turn one off (settings.json routines.<name>.enabled) like any other routine.

/** The built-in weekly routine (every Noob deployment has it; same-name [[routine]] in config.toml overrides it,
 *  and the settings page can turn it off). Each machine checks itself; the result goes to the owner as the task's result. */
const SECURITY_ROUTINE = {
  name: "security-check",
  agent: "ops-watcher", // its role before skills: what was set for that role still applies (work.ts)
  every: "weekly MON 09:00",
  scheduler: "each",
  readonly: true,
  priority: "normal",
  prompt: `Weekly security check of THIS computer and of the Noob deployment. Read-only: observe and report, change nothing.
1. Run \`noob security\` and include its output as is (Worker: 2FA, sessions, OAuth clients, owner allow-list, mail, IP allow-list; this machine's Noob files and listening address).
2. Check this computer with read-only commands that fit its OS (skip what doesn't apply, never use sudo or anything that prompts):
   - OS and package updates pending (security ones first); last reboot if a kernel update is waiting
   - firewall on; listening sockets reachable beyond localhost (ss -ltnp / lsof -iTCP -sTCP:LISTEN) and what owns them
   - SSH server: running? PasswordAuthentication / PermitRootLogin; ~/.ssh keys and authorized_keys permissions
   - disk encryption (FileVault / LUKS), screen lock / auto-login
   - recent logins (last / log show) from unexpected places; new launch agents, systemd user units or cron jobs
   - secrets readable by others: ~/.noob (older installs: ~/.noop), ~/.claude, ~/.codex, ~/.config/gh, ~/.aws, .env files in ~/work (permissions only, never print contents)
3. Write the full report to reports/security/<YYYY-MM-DD>-<host>.md: a verdict line, then findings by risk (high / medium / low), each with the evidence and the exact fix command.
4. Result summary for the owner: one verdict line (e.g. "This machine: 2 high-risk") plus the high-risk items and the report path. If anything is high risk, use needs_decision with options to fix now (as a gated follow-up) or accept; otherwise done.`,
};

/** Weekly usage report: computed from the hub files by code (src/usage-report.ts, no AI run), saved under
 *  reports/usage/ and posted to the main chat so everyone using this Noob can follow how it is used. */
const USAGE_ROUTINE = {
  name: "usage-report",
  kind: "usage-report",
  every: "weekly MON 09:00",
  scheduler: "primary",
};

/** Daily Discord digest (src/discord.ts): the spool since the last digest, for the owner. */
const DIGEST_ROUTINE = {
  name: "discord-digest",
  agent: "lead", // as above
  every: "daily 10:00",
  scheduler: "primary",
  // only while the Discord watch is on (Settings → Discord); src/cli.ts skips it otherwise
  only_if: "discord",
  priority: "normal",
  // the spool's size: unchanged since the last run (or Discord off) → no AI run
  signal: "noob discord size",
  prompt: `Daily Discord community digest. Run \`noob discord digest --mark\` once and work only from its output (messages since the last digest).
Write for the owner, in the language they use, short:
1. Topics people discussed (1 line each).
2. Feedback and feature requests, each with a matching GitHub issue link if one exists (gh search issues in the repositories this community is about), else "no issue".
3. Likely bugs, same format.
4. Questions still unanswered (not marked "Noob answered"), with the channel and message id, and anything about roadmap, dates, business or people that only the owner should answer.
Never repeat items from earlier digests (check the previous discord-digest task result). Do not reply on Discord from this task. If the output says there are no new messages, return done and say only that.`,
};

/** What the automations a new install has are called, those of templates/config.toml included, until the owner names one
 *  (`desc`). Here because config.toml is written once and never again: this reaches every install, in either language. */
export const TITLES: Record<string, { en: string; zh: string }> = {
  "workflow-coach": { en: "Getting started: automations and skills that fit your work", zh: "新手引导：找到适合你的自动化和 Skill" },
  "daily-report": { en: "Daily report", zh: "日报" },
  "weekly-report": { en: "Weekly report", zh: "周报" },
  "focus-check": { en: "Check that your focus is up to date", zh: "核对当前重点是否过时" },
  learn: { en: "Learn your preferences from your AI conversations", zh: "从你和 AI 的对话里学习你的偏好" },
  evolve: { en: "Learn from the last 7 days of work", zh: "从近 7 天的工作里学习改进" },
  "evolve-deep": { en: "Learn from the last 30 days of work", zh: "从近 30 天的工作里学习改进" },
  "security-check": { en: "Security check of this computer and of Noob", zh: "检查电脑和 Noob 部署的安全" },
  "usage-report": { en: "Last week in numbers", zh: "上周的使用数据" },
  "discord-digest": { en: "What happened on Discord", zh: "Discord 社区动态汇总" },
};

export const BUILTIN_ROUTINES: Record<string, unknown>[] = [SECURITY_ROUTINE, USAGE_ROUTINE, DIGEST_ROUTINE];
