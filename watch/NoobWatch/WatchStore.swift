import Combine
import Foundation
import WidgetKit

/// An answer reads as given at once and leaves a few seconds later, so it can still be taken back (app/sender.ts).
struct Answer: Identifiable, Equatable {
    enum State { case held, sending, sent, failed }
    let id: String
    let card: String
    let choice: String
    /// What the option says, for the note that offers to take it back.
    let words: String
    var state = State.held
}

@MainActor
final class WatchStore: ObservableObject {
    @Published private(set) var session: Session
    @Published private(set) var status: Status?
    @Published private(set) var cards: [Card] = []
    @Published private(set) var outbox: [Answer] = []
    @Published private(set) var loading = false
    /// Why what is shown is missing or may be old.
    @Published private(set) var note = ""

    /// Asks the iPhone for its session. Set by `PhoneLink`.
    var ask: () -> Void = {}
    private let transport: HubTransport
    private let undo: Duration
    private var events: [HubEvent] = []
    /// Questions older than the feed, found in their tasks.
    private var older: [HubEvent] = []
    private var read = Date.distantPast
    /// The token the Worker has refused. The iPhone may go on handing it over.
    private var refused: String?
    /// Failed tasks put back in the queue, by when they failed: the machines take a moment to say so themselves.
    @Published private var retried: [String: String] = [:]
    private var hold: Task<Void, Never>?

    init(session: Session = SessionStore.load(), transport: HubTransport = URLSessionTransport(), undo: Duration = .seconds(5)) {
        self.session = session
        self.transport = transport
        self.undo = undo
    }

    private var client: HubClient { HubClient(session: session, transport: transport) }

    // MARK: session

    func receive(_ payload: [String: Any]) {
        guard let next = SessionStore.session(from: payload), next != session, next.token != refused else { return }
        use(next)
        Task { await refresh() }
    }

    func use(_ next: Session) {
        hold?.cancel()
        (session, status, cards, events, older) = (next, nil, [], [], [])
        (outbox, retried, note, read) = ([], [:], "", .distantPast)
        SessionStore.save(next)
        WidgetCenter.shared.reloadAllTimelines()
    }

    // MARK: reading

    /// The wrist was raised. Two requests, at most every half minute (docs/watch.md).
    func wake() {
        guard session.ready else { return ask() }
        if Date().timeIntervalSince(read) > 30 { Task { await refresh() } }
    }

    func refresh() async {
        guard session.ready, !loading else { return }
        loading = true
        defer { loading = false }
        var asked: Session
        repeat {
            asked = session
            do {
                let client = client
                async let status = client.status()
                async let events = client.feed()
                let (s, e) = try await (status, events)
                guard asked == session else { continue }
                (self.status, self.events, read, note) = (s, e, Date(), "")
                show()
            } catch where asked != session {
                continue
            } catch HubError.unauthorized {
                refused = asked.token
                use(.empty)
                note = L10n.t("Sign in on iPhone.", "请在 iPhone 上重新登录。")
                ask()
            } catch {
                note = L10n.t("Could not reach Noob.", "连不上 Noob。")
            }
        } while asked != session && session.ready
    }

    /// A question older than the feed stands in its task's conversation.
    func complete(_ card: Card) async {
        guard card.event == nil, let task = card.task, let all = try? await client.conversation(task) else { return }
        older += all.filter { Cards.isAsk($0) && $0.ref == card.id }
        show()
    }

    func task(_ id: String) async -> TaskInfo? { try? await client.task(id) }

    /// The state to show: a failed task that was just retried is in the queue.
    func state(_ t: TaskInfo) -> String? { t.state == "failed" && retried[t.id] == failedAt(t) ? "inbox" : t.state }
    private func failedAt(_ t: TaskInfo) -> String { t.finished ?? t.updated ?? "" }

    private func show() {
        guard let status else { return }
        cards = Cards.cards(status: status, events: older + events, done: Set(outbox.filter { $0.state != .failed }.map(\.card)))
        SessionStore.saveSnapshot(Snapshot(pending: cards.count, running: status.active.count, at: Date()))
        WidgetCenter.shared.reloadAllTimelines()
    }

    // MARK: answering

    func answer(_ card: Card, _ choice: String, _ words: String) {
        flush() // only the last one can be taken back
        outbox.removeAll { $0.card == card.id }
        outbox.append(Answer(id: Self.newId(), card: card.id, choice: choice, words: words))
        show()
        hold = Task {
            try? await Task.sleep(for: undo)
            if !Task.isCancelled { flush() }
        }
    }

    /// What the note at the foot is about: the answer that can still be taken back, else the last that did not arrive.
    var last: Answer? { outbox.last { $0.state == .held } ?? outbox.last { $0.state == .failed } }

    func takeBack() {
        hold?.cancel()
        outbox.removeAll { $0.state == .held }
        show()
    }

    /// What looks sent leaves now: the wrist was lowered, or another card was answered.
    func flush() {
        hold?.cancel()
        for a in outbox where a.state == .held { deliver(a) }
    }

    func deliver(_ a: Answer) {
        mark(a.id, .sending)
        let client = client, done = stayAwake()
        Task {
            do {
                try await client.say("\(a.card) \(a.choice)", id: a.id)
                mark(a.id, .sent)
            } catch {
                mark(a.id, .failed)
            }
            done()
            await refresh()
        }
    }

    private func mark(_ id: String, _ state: Answer.State) {
        guard let i = outbox.firstIndex(where: { $0.id == id }) else { return }
        outbox[i].state = state
        show()
    }

    /// The system puts the app to sleep a moment after the wrist is lowered.
    private func stayAwake() -> () -> Void {
        #if os(watchOS)
        let done = DispatchSemaphore(value: 0)
        ProcessInfo.processInfo.performExpiringActivity(withReason: "answer") { expired in
            if expired { done.signal() } else { _ = done.wait(timeout: .now() + 25) }
        }
        return { done.signal() }
        #else
        return {}
        #endif
    }

    func retry(_ t: TaskInfo) async -> Bool {
        do { try await client.retry(t.id) } catch { return false }
        retried[t.id] = failedAt(t)
        return true
    }

    func say(_ text: String, id: String) async -> Bool {
        do { try await client.say(text, id: id) } catch { return false }
        return true
    }

    /// The Worker takes letters, digits, ":", "_" and "-".
    nonisolated static func newId() -> String { "watch:\(UUID().uuidString)" }
}
