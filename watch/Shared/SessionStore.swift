import Foundation

enum SessionStore {
    static let suite = "group.com.lvtomatoj.noop"
    static let sessionKey = "watch.session"
    static let snapshotKey = "watch.snapshot"

    static var defaults: UserDefaults { UserDefaults(suiteName: suite) ?? .standard }

    static func load() -> Session {
        guard let data = defaults.data(forKey: sessionKey), let s = try? JSONDecoder().decode(Session.self, from: data) else { return .empty }
        return s
    }

    static func save(_ session: Session) {
        defaults.set(try? JSONEncoder().encode(session), forKey: sessionKey)
    }

    static func clear() { defaults.removeObject(forKey: sessionKey) }

    static func loadSnapshot() -> Snapshot {
        guard let data = defaults.data(forKey: snapshotKey), let s = try? JSONDecoder().decode(Snapshot.self, from: data) else { return .empty }
        return s
    }

    static func saveSnapshot(_ snapshot: Snapshot) {
        defaults.set(try? JSONEncoder().encode(snapshot), forKey: snapshotKey)
    }

    static func apply(_ payload: [String: Any]) -> Session {
        let demo = (payload["demo"] as? Bool) ?? ((payload["demo"] as? String) == "1")
        let session = Session(url: payload["url"] as? String ?? "", token: payload["token"] as? String ?? "", demo: demo)
        if session.ready { save(session) } else { clear() }
        return session.ready ? session : .empty
    }

    static func payload(of session: Session) -> [String: Any] {
        ["url": session.url, "token": session.token, "demo": session.demo]
    }
}
