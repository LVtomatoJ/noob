import Foundation

/// Shared with the complication through the App Group.
enum SessionStore {
    static let suite = "group.com.lvtomatoj.noop"
    static let sessionKey = "watch.session"
    static let snapshotKey = "watch.snapshot"

    static var defaults: UserDefaults { UserDefaults(suiteName: suite) ?? .standard }

    static func load() -> Session { read(sessionKey) ?? .empty }
    static func loadSnapshot() -> Snapshot { read(snapshotKey) ?? .empty }
    static func saveSnapshot(_ snapshot: Snapshot) { write(snapshot, snapshotKey) }

    /// Signed out, the watch face counts nothing either.
    static func save(_ session: Session) {
        if session.ready { return write(session, sessionKey) }
        defaults.removeObject(forKey: sessionKey)
        defaults.removeObject(forKey: snapshotKey)
    }

    /// The iPhone's word on its session (native/push-answers/src/watch/link.rs): empty when it signed out, nil when it said nothing.
    static func session(from payload: [String: Any]) -> Session? {
        guard let url = payload["url"] as? String, let token = payload["token"] as? String else { return nil }
        let session = Session(url: url, token: token, demo: payload["demo"] as? String == "1")
        return session.ready ? session : .empty
    }

    private static func read<T: Decodable>(_ key: String) -> T? { defaults.data(forKey: key).flatMap { try? JSONDecoder().decode(T.self, from: $0) } }
    private static func write(_ value: some Encodable, _ key: String) { defaults.set(try? JSONEncoder().encode(value), forKey: key) }
}
