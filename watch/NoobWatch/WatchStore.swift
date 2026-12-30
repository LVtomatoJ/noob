import Foundation
import WidgetKit

@MainActor
final class WatchStore: ObservableObject {
    @Published var session = SessionStore.load()
    @Published var status: Status?
    @Published var events: [HubEvent] = []
    @Published var loading = false
    @Published var note = ""
    @Published var flash = ""

    var client: HubClient { HubClient(session: session) }
    var cards: [Card] { Cards.cards(status: status ?? Status(tasks: nil, active: [], recent: [], decisions: []), events: events) }

    func start() {
        if DemoLaunch.on { session = DemoData.session; SessionStore.save(session) }
        PhoneLink.shared.onSession = { [weak self] s in
            Task { @MainActor in
                guard let self, !DemoLaunch.on else { return }
                self.session = s
                await self.refresh()
            }
        }
        PhoneLink.shared.start()
        Task { await refresh() }
    }

    func refresh() async {
        if DemoLaunch.on { session = DemoData.session }
        guard session.ready else {
            status = nil
            events = []
            PhoneLink.shared.ask()
            return
        }
        loading = true
        note = ""
        do {
            async let s = client.status()
            async let e = client.feed()
            status = try await s
            events = try await e
            saveSnapshot()
        } catch HubError.unauthorized {
            SessionStore.clear()
            session = .empty
            note = L10n.t("Sign in on iPhone.", "请在 iPhone 上登录。")
            PhoneLink.shared.ask()
        } catch {
            note = L10n.t("Could not reach Noob.", "连不上 Noob。")
        }
        loading = false
    }

    func answer(_ card: Card, _ choice: String) async -> Bool {
        do {
            try await client.answer(id: card.id, choice: choice)
            flash = L10n.t("Answered", "已回答")
            await refresh()
            return true
        } catch {
            flash = L10n.t("The answer did not go through.", "回答没有送到。")
            return false
        }
    }

    func retry(_ id: String) async -> Bool {
        do {
            try await client.retry(id)
            flash = L10n.t("Retrying", "正在重试")
            await refresh()
            return true
        } catch {
            flash = L10n.t("Could not retry.", "没能重试。")
            return false
        }
    }

    func send(_ text: String) async -> Bool {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }
        do {
            try await client.say(trimmed)
            flash = L10n.t("Sent", "已送出")
            await refresh()
            return true
        } catch {
            flash = L10n.t("The message did not go through.", "消息没有送到。")
            return false
        }
    }

    func task(_ id: String) async -> TaskInfo? {
        if let t = ((status?.active ?? []) + (status?.recent ?? [])).first(where: { $0.id == id }), t.request != nil || t.summary != nil {
            return (try? await client.task(id)) ?? t
        }
        return try? await client.task(id)
    }

    private func saveSnapshot() {
        let s = status
        let snap = Snapshot(pending: s?.decisions.count ?? 0, running: s?.active.count ?? 0, title: s?.active.first?.title ?? "", at: Date())
        SessionStore.saveSnapshot(snap)
        WidgetCenter.shared.reloadAllTimelines()
    }
}

enum DemoLaunch {
    static var on: Bool { ProcessInfo.processInfo.arguments.contains("-demo") }
    static var screen: String? {
        let args = ProcessInfo.processInfo.arguments
        guard let i = args.firstIndex(of: "-screen"), args.indices.contains(i + 1) else { return nil }
        return args[i + 1]
    }
}
