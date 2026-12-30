import SwiftUI

struct TasksView: View {
    @EnvironmentObject var store: WatchStore

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 8) {
                if let status = store.status, !(status.active + status.recent).isEmpty {
                    Headline(count: status.active.count, words: L10n.t("running", "件在做"))
                    Stale()
                    rows(status.active)
                    group(L10n.t("Failed", "失败"), status.recent.filter { store.state($0) == "failed" })
                    group(L10n.t("Waiting", "等待中"), status.recent.filter { ["inbox", "waiting", "blocked", "parked", "nohost", "proposed"].contains(store.state($0)) })
                    group(L10n.t("Done", "完成"), status.recent.filter { $0.state == "done" })
                } else {
                    Blank(words: L10n.t("No tasks yet", "还没有任务"))
                }
            }
            .padding(.horizontal, 4)
        }
    }

    @ViewBuilder
    private func group(_ title: String, _ tasks: [TaskInfo]) -> some View {
        if !tasks.isEmpty {
            Text("\(title) \(tasks.count)")
                .font(.caption.weight(.semibold))
                .foregroundStyle(Noob.faint)
                .padding(.top, 4)
                .accessibilityAddTraits(.isHeader)
            rows(tasks)
        }
    }

    private func rows(_ tasks: [TaskInfo]) -> some View {
        ForEach(tasks) { t in
            let state = store.state(t)
            NavigationLink(value: t) {
                NoobCard {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(t.title)
                            .font(.callout.weight(.medium))
                            .lineLimit(3)
                        if state != "done" {
                            Text(state == "active" ? Cards.doing(t) : Cards.stateText(state))
                                .font(.caption2)
                                .foregroundStyle(state == "failed" ? Noob.warn : Noob.muted)
                                .lineLimit(1)
                        }
                    }
                }
            }
            .buttonStyle(.plain)
        }
    }
}

struct TaskDetail: View {
    @EnvironmentObject var store: WatchStore
    let listed: TaskInfo
    @State private var full: TaskInfo?
    @State private var busy = false
    @State private var refused = false

    private var task: TaskInfo { full ?? listed }

    var body: some View {
        let state = store.state(task), said = Cards.outcome(task)
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                Text(Cards.stateText(state))
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(state == "failed" ? Noob.warn : Noob.muted)
                Text(task.title)
                    .font(.headline)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                if state == "active", task.activity != nil {
                    Text(Cards.doing(task)).font(.footnote)
                }
                if state == "failed" {
                    PillButton(title: L10n.t("Retry", "重试"), kind: .key) {
                        Task {
                            busy = true
                            refused = !(await store.retry(task))
                            busy = false
                        }
                    }
                    .disabled(busy)
                    if refused {
                        Text(L10n.t("Could not retry.", "没能重试。")).font(.footnote).foregroundStyle(Noob.warn)
                    }
                }
                if !said.isEmpty { Words(text: said) } else if let request = task.request { Words(text: request) }
            }
            .padding(.horizontal, 4)
        }
        .task { full = await store.task(listed.id) }
    }
}
