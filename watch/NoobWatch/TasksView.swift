import SwiftUI

struct TasksView: View {
    @EnvironmentObject var store: WatchStore

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    hero
                    group(L10n.t("Running", "进行中"), store.status?.active ?? [], live: true)
                    group(L10n.t("Waiting", "等待中"), waiting)
                    group(L10n.t("Failed", "失败"), failed, failed: true)
                    group(L10n.t("Recent", "最近"), recent)
                }
                .padding(.horizontal, 2)
            }
            .navigationDestination(for: String.self) { TaskDetail(id: $0) }
        }
    }

    private var waiting: [TaskInfo] {
        (store.status?.recent ?? []).filter { ["inbox", "waiting", "blocked", "parked", "nohost"].contains($0.state ?? "") }
    }
    private var failed: [TaskInfo] { (store.status?.recent ?? []).filter { $0.state == "failed" } }
    private var recent: [TaskInfo] { (store.status?.recent ?? []).filter { $0.state == "done" } }

    private var hero: some View {
        let running = store.status?.active.count ?? 0
        let failedN = failed.count
        return HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text("\(running)")
                .font(.system(size: 30, weight: .semibold, design: .rounded))
                .monospacedDigit()
            Text(L10n.t("running", "进行中"))
                .font(.headline)
                .foregroundStyle(Noob.muted)
            Spacer(minLength: 0)
            if failedN > 0 {
                Text("\(failedN)")
                    .font(.headline)
                    .monospacedDigit()
                    .foregroundStyle(Noob.warn)
                Text(L10n.t("failed", "失败"))
                    .font(.caption)
                    .foregroundStyle(Noob.warn)
            }
        }
    }

    @ViewBuilder
    private func group(_ title: String, _ rows: [TaskInfo], live: Bool = false, failed: Bool = false) -> some View {
        if !rows.isEmpty {
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(failed ? Noob.warn : Noob.faint)
            ForEach(rows) { t in
                NavigationLink(value: t.id) {
                    NoobCard {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(t.title)
                                .font(.body.weight(.medium))
                                .foregroundStyle(failed ? Noob.warn : Noob.fg)
                                .lineLimit(2)
                            Text(live ? (t.activity?.step ?? L10n.t("Running", "进行中")) : stateWord(t.state))
                                .font(.caption2)
                                .foregroundStyle(Noob.faint)
                                .lineLimit(1)
                        }
                    }
                }
                .buttonStyle(.plain)
            }
        }
    }

    private func stateWord(_ state: String?) -> String {
        switch state {
        case "active": return L10n.t("Running", "进行中")
        case "failed": return L10n.t("Failed", "失败")
        case "done": return L10n.t("Done", "完成")
        case "blocked", "inbox", "waiting": return L10n.t("Waiting", "等待中")
        default: return state ?? ""
        }
    }
}

struct TaskDetail: View {
    @EnvironmentObject var store: WatchStore
    let id: String
    @State private var task: TaskInfo?
    @State private var busy = false
    @State private var result = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                Text(stateWord)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(task?.state == "failed" ? Noob.warn : Noob.muted)
                Text(task?.title ?? "")
                    .font(.headline)
                    .foregroundStyle(task?.state == "failed" ? Noob.warn : Noob.fg)
                    .fixedSize(horizontal: false, vertical: true)
                if let line = detail {
                    Text(line)
                        .font(.caption)
                        .foregroundStyle(Noob.muted)
                        .lineLimit(3)
                }
                if task?.state == "failed" {
                    PillButton(title: L10n.t("Retry", "重试"), kind: .key) {
                        Task {
                            busy = true
                            let ok = await store.retry(id)
                            result = ok ? L10n.t("Retrying", "正在重试") : L10n.t("Could not retry.", "没能重试。")
                            busy = false
                        }
                    }
                    .disabled(busy)
                }
                if !result.isEmpty {
                    Text(result).font(.caption).foregroundStyle(Noob.muted)
                }
            }
            .padding(.horizontal, 2)
        }
        .task { task = await store.task(id) }
    }

    private var detail: String? {
        let raw = task?.summary ?? task?.runs?.last?.summary ?? task?.activity?.step ?? task?.request
        return raw?.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var stateWord: String {
        switch task?.state {
        case "failed": return L10n.t("Failed", "失败")
        case "active": return L10n.t("Running", "进行中")
        case "done": return L10n.t("Done", "完成")
        default: return L10n.t("Waiting", "等待中")
        }
    }
}
