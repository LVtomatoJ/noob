import Foundation

enum DemoData {
    static let session = Session(url: "http://demo", token: "demo", demo: true)

    static func status(now: Date = Date()) -> Status {
        let iso = { (min: Double) in ISO8601DateFormatter().string(from: now.addingTimeInterval(-min * 60)) }
        return Status(
            tasks: ["proposed": 0, "inbox": 1, "active": 2, "blocked": 1, "failed": 1, "done": 9],
            active: [
                TaskInfo(id: "T-0118", title: L10n.t("Weekly dependency audit", "每周依赖检查"), agent: "noob", host: "linux-box", state: "active", started: iso(12), created: iso(20), finished: nil, updated: iso(1), summary: nil, request: L10n.t("Check every repo for outdated packages.", "检查每个仓库里过期的包。"), decision: nil, activity: Activity(at: iso(1), step: L10n.t("Listing outdated packages", "列出过期的包")), runs: nil),
                TaskInfo(id: "T-0117", title: L10n.t("Draft the launch post", "起草发布博客"), agent: "noob", host: "studio", state: "active", started: iso(5), created: iso(8), finished: nil, updated: iso(0), summary: nil, request: L10n.t("Write a short launch post.", "写一篇简短的发布博客。"), decision: nil, activity: Activity(at: iso(0), step: L10n.t("Writing the draft", "正在写草稿")), runs: nil),
            ],
            recent: [
                TaskInfo(id: "T-0116", title: L10n.t("Fix the flaky login test", "修复不稳定的登录测试"), agent: "noob", host: "linux-box", state: "blocked", started: iso(40), created: iso(70), finished: nil, updated: iso(4), summary: L10n.t("Waiting for a merge decision.", "在等合并决定。"), request: L10n.t("The login test fails one run in ten.", "登录测试十次里失败一次。"), decision: "D-0041", activity: nil, runs: [Run(ts: iso(40), host: "linux-box", cli: "claude", status: "needs_decision", summary: L10n.t("PR #42 is ready.", "PR #42 已就绪。"))]),
                TaskInfo(id: "T-0112", title: L10n.t("Update the image library", "升级图片处理库"), agent: "noob", host: "linux-box", state: "failed", started: iso(1200), created: iso(1300), finished: iso(1180), updated: iso(1180), summary: L10n.t("The new major version drops a format the site still uses.", "新的大版本不再支持网站还在用的一种格式。"), request: L10n.t("Update the image library.", "升级图片处理库。"), decision: nil, activity: nil, runs: [Run(ts: iso(1180), host: "linux-box", cli: "claude", status: "failed", summary: L10n.t("Stopped without changing anything.", "没有改动任何东西就停了。"))]),
                TaskInfo(id: "T-0115", title: L10n.t("Compress the website images", "压缩网站图片"), agent: "noob", host: "studio", state: "done", started: iso(180), created: iso(200), finished: iso(180), updated: iso(180), summary: L10n.t("Compressed 38 images.", "压缩了 38 张图片。"), request: nil, decision: nil, activity: nil, runs: nil),
                TaskInfo(id: "T-0113", title: L10n.t("Translate the docs", "翻译文档"), agent: "noob", host: "studio", state: "inbox", started: nil, created: iso(3), finished: nil, updated: iso(3), summary: nil, request: L10n.t("Translate the docs into Chinese.", "把文档翻译成中文。"), decision: nil, activity: nil, runs: nil),
            ],
            decisions: [
                DecisionLine(id: "D-0041", kind: "decision", question: L10n.t("Merge PR #42 (flaky login test fix)?", "合并 PR #42（登录测试修复）吗？"), held: true, task: "T-0116"),
                DecisionLine(id: "D-0042", kind: "decision", question: L10n.t("Move the website pictures to an image service?", "网站图片要搬到图片服务吗？"), held: true, task: "T-0115"),
            ]
        )
    }

    static func events(now: Date = Date()) -> [HubEvent] {
        let iso = { (min: Double) in ISO8601DateFormatter().string(from: now.addingTimeInterval(-min * 60)) }
        return [
            HubEvent(id: "e1", ts: iso(4), from: "hub", kind: "decision", text: L10n.t("Merge PR #42 (flaky login test fix)? The test waited for the cookie and 50 CI runs passed.\n\nRecommended: *A*", "合并 PR #42（登录测试修复）吗？测试已改为等待 cookie，CI 连跑 50 次全过。\n\n建议：*A*"), ref: "D-0041", options: [L10n.t("A: Merge it", "A: 合并"), L10n.t("B: Wait for another review", "B: 等再审一次"), L10n.t("C: Close the PR", "C: 关闭 PR")], items: nil),
            HubEvent(id: "e2", ts: iso(3), from: "hub", kind: "decision", text: L10n.t("Move the website pictures to an image service?\n\nRecommended: *B*", "网站图片要搬到图片服务吗？\n\n建议：*B*"), ref: "D-0042", options: [L10n.t("A: Move them", "A: 搬走"), L10n.t("B: Keep them in the repo", "B: 继续放在仓库里")], items: nil),
        ]
    }

    static func snapshot(now: Date = Date()) -> Snapshot {
        let s = status(now: now)
        return Snapshot(pending: s.decisions.count, running: s.active.count, title: s.active.first?.title ?? "", at: now)
    }
}
