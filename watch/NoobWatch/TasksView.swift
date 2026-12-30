import SwiftUI

struct TasksView: View {
    @EnvironmentObject var store: WatchStore

    var body: some View {
        NavigationStack {
            List {
                section(L10n.t("Running", "进行中"), store.status?.active ?? [])
                section(L10n.t("Waiting", "等待中"), waiting)
                section(L10n.t("Failed", "失败"), failed)
                section(L10n.t("Recent", "最近"), recent)
            }
            .navigationTitle(L10n.t("Tasks", "任务"))
            .navigationDestination(for: String.self) { TaskDetail(id: $0) }
            .refreshable { await store.refresh() }
        }
    }

    private var waiting: [TaskInfo] {
        (store.status?.recent ?? []).filter { ["inbox", "waiting", "blocked", "parked", "nohost"].contains($0.state ?? "") }
    }
    private var failed: [TaskInfo] { (store.status?.recent ?? []).filter { $0.state == "failed" } }
    private var recent: [TaskInfo] { (store.status?.recent ?? []).filter { $0.state == "done" } }

    @ViewBuilder
    private func section(_ title: String, _ rows: [TaskInfo]) -> some View {
        if !rows.isEmpty {
            Section(title) {
                ForEach(rows) { t in
                    NavigationLink(value: t.id) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(t.title).lineLimit(2)
                            Text(t.activity?.step ?? stateWord(t.state)).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                        }
                    }
                }
            }
        }
    }

    private func stateWord(_ state: String?) -> String {
        switch state {
        case "active": return L10n.t("Running", "进行中")
        case "failed": return L10n.t("Failed", "失败")
        case "done": return L10n.t("Done", "完成")
        case "blocked": return L10n.t("Waiting", "等待中")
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
            VStack(alignment: .leading, spacing: 8) {
                Text(id).font(.caption2).foregroundStyle(.secondary)
                Text(task?.title ?? id).font(.headline)
                if let step = task?.activity?.step { Text(step).font(.footnote) }
                if let summary = task?.summary ?? task?.runs?.last?.summary {
                    Text(summary).font(.footnote).foregroundStyle(.secondary)
                } else if let request = task?.request {
                    Text(request).font(.footnote).foregroundStyle(.secondary)
                }
                if task?.state == "failed" {
                    Button(L10n.t("Retry", "重试")) {
                        Task {
                            busy = true
                            let ok = await store.retry(id)
                            result = ok ? L10n.t("Retrying", "正在重试") : L10n.t("Could not retry.", "没能重试。")
                            busy = false
                        }
                    }
                    .disabled(busy)
                }
                if !result.isEmpty { Text(result).font(.footnote) }
            }
        }
        .navigationTitle(id)
        .task { task = await store.task(id) }
    }
}
