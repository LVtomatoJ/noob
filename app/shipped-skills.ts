// What the skills Noob ships (skills/) are for, in Chinese, for the app to show: by their own description, so a version whose
// description is still the shipped one shows it too. SKILL.md stays in English: agents choose by it, and one text for every
// fleet keeps its versions comparable. test/skills-host.test.ts checks that each has a line here.
export const SHIPPED_SKILLS_ZH: Record<string, string> = {
  // browser-check
  "Use when a web page or app window needs a screenshot, recording, phone-width or dark-mode view, layout or console check, or a preview link as evidence, on a machine without a visible desktop.":
    "在没有桌面的机器上给网页或应用窗口截图、录屏，检查手机宽度、深色模式和报错。",
  // decision-card
  "Use when you are about to return needs_decision, or a merge, release, purchase or choice needs the owner's word. How to write a card they answer on a phone in one read, and that you can act on without asking again.":
    "需要你拍板时，写一张手机上看一遍就能回答的决策卡。",
  // deliver-change
  "Use when implementing a bug fix, feature or refactor in a repository and taking it to a pull request, or continuing a change that is already open as one.":
    "修 bug、做新功能或重构，一直做到 PR 可以合并。",
  // github-ops
  "Use when git or gh work is not routine, such as batched GitHub queries, low quota, a denied gh or git command, worktrees, fork pull requests, inline review comments, or CI that never starts.":
    "处理不常见的 Git 和 GitHub 操作：批量查询、额度不足、命令被拒、来自 fork 的 PR、CI 不启动。",
  // improve-skills
  "Use when a task asks to learn from the last days or weeks of work, to review how skills and memory did, to fix a skill that is wrong, missing, unused or overlapping, or to correct or compact memory files.":
    "回顾最近的工作，修正写错、缺少、没人用或重复的 Skill，整理记忆。",
  // incident-triage
  "Use when an alert fires or an alert source is due for a check, a service looks down or slow, CI on the main branch is red, or someone asks how serious something is. Tells incidents from noise, read-only, with default thresholds.":
    "告警、服务变慢或主分支 CI 变红时，判断是真故障还是误报、有多严重。只看不改。",
  // keep-prs-mergeable
  "Use when open pull requests of the owner or the fleet have conflicts, red, stuck or missing CI, or unanswered review comments, or when a routine asks to sweep them.":
    "让打开的 PR 保持可以合并：解决冲突、修 CI、回复审查意见。",
  // learn-owner
  "Use when a task hands over a digest of the owner's own messages to AI tools, or asks to learn the owner's taste, decisions, corrections or facts from past sessions and answers and to record them in memory.":
    "从你和 AI 的对话、你的回答里学习你的偏好和决定，记进记忆。",
  // long-wait
  "Use when CI, a deploy, a review, a release, a long job or a person stands between now and done, or when a task resumes after such a wait. How to park with a wait_check that wakes you, and how to pick up again.":
    "要等 CI、上线、审查或某个人时先放下，等到了再接着做。",
  // next-actions
  "Use when the fleet is idle and a menu is wanted, when the owner asks what to do next, or for the weekly check of memory/focus.md. How to find candidates worth starting now, offer them and act on the pick.":
    "空闲时，或你问接下来做什么时，找出现在就值得开始的事让你选。",
  // release-window
  "Use when publishing a version, pushing a release tag, deploying, or when several approved PRs of one repo should go live together. Covers one window and one gate per repo, the approval card and checking the live version.":
    "发版或上线：几个改动合成一次发布，请你批准，再核对线上版本。",
  // reporting
  "Use when writing a daily or weekly report, or when someone asks what got done in a period. Which sources to read, which numbers exist already, what belongs in the text and how it reaches the owner.":
    "写日报、周报，或回答某段时间做完了什么。",
  // review-pr
  "Use when reviewing or verifying a pull request from a contributor, an agent or the owner, or re-checking one after new commits or fixes.":
    "审查并实际验证一个 PR，有新提交后再查一遍。",
  // security-check
  "Use when checking the security of this computer and of the Noob deployment, as the weekly routine does, or when asked whether a machine, its logins, open ports or stored secrets are safe. Read-only. Not for reviewing code.":
    "检查这台电脑和 Noob 部署是否安全。只看不改，不用于审查代码。",
  // triage-inbound
  "Use when sweeping notifications, review requests, assigned or new issues, CI failures and community messages, or when a routine asks what came in. Turns each signal into one piece of work, or into nothing.":
    "整理新来的通知、审查请求、issue、CI 失败和社区消息，把该做的变成任务。",
  // ui-acceptance
  "Use when UI or frontend work (a screen, page, component, visual design) was built or changed and has to be judged, finished or shown to the owner. Covers the data, states and sizes that get missed, and how to compare and show it.":
    "验收界面：检查容易漏掉的数据、状态和尺寸，再拿给你看。",
  // upstream-sync
  "Use when bringing upstream changes into a fork that carries its own, by merging everything or by picking single fixes, or when a fork lost something after a sync. Covers what to keep, leaving out unwanted commits, checking the result and how the PR must land.":
    "把上游的改动合进有自己改动的 fork，不丢掉自己的东西。",
};
