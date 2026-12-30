import Foundation

/// The Worker may be older or newer than the watch. An entry that does not read is left out, a missing list is empty:
/// neither is "cannot reach Noob".
private struct Maybe<T: Decodable>: Decodable {
    let value: T?
    init(from decoder: Decoder) { value = try? T(from: decoder) }
}

private extension KeyedDecodingContainer {
    func list<T: Decodable>(_ key: Key) -> [T] {
        ((try? decode([Maybe<T>].self, forKey: key)) ?? []).compactMap(\.value)
    }
}

struct HubEvent: Decodable, Hashable, Identifiable {
    var id: String
    var kind: String
    var text: String
    var ref: String?
    var mode: String?
    var options: [String]?
    var items: [ProposalItem]?
}

struct ProposalItem: Decodable, Hashable, Identifiable {
    var n: Int
    var title: String
    var why: String?
    var id: Int { n }
}

struct DecisionLine: Decodable, Hashable {
    var id: String
    var kind: String
    var question: String?
    var held: Bool?
    var task: String?

    /// As `isWaiting` in app/badge.ts: a held decision, or a list to approve.
    var waits: Bool { held == true || kind == "proposals" }
}

struct TaskInfo: Decodable, Hashable, Identifiable {
    var id: String
    var title: String
    var state: String?
    var finished: String?
    var updated: String?
    var summary: String?
    var request: String?
    var activity: Activity?
    var runs: [Run]?
}

struct Activity: Decodable, Hashable {
    var step: String?
    var command: String?
}

struct Run: Decodable, Hashable {
    var summary: String?
}

struct Status {
    var active: [TaskInfo] = []
    var recent: [TaskInfo] = []
    var decisions: [DecisionLine] = []
}

extension Status: Decodable {
    private enum Keys: CodingKey { case active, recent, decisions }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        self.init(active: c.list(.active), recent: c.list(.recent), decisions: c.list(.decisions))
    }
}

/// The feed, or one task's own conversation.
struct Feed: Decodable {
    var events: [HubEvent]
    private enum Keys: CodingKey { case events }
    init(from decoder: Decoder) throws { events = try decoder.container(keyedBy: Keys.self).list(.events) }
}

struct Session: Codable, Equatable {
    var url: String
    var token: String
    var demo: Bool

    static let empty = Session(url: "", token: "", demo: false)
    var ready: Bool { demo || (!url.isEmpty && !token.isEmpty) }
}

/// What the watch face shows.
struct Snapshot: Codable, Equatable {
    var pending: Int
    var running: Int
    var at: Date

    static let empty = Snapshot(pending: 0, running: 0, at: .distantPast)
}

enum HubError: Error, Equatable {
    case unauthorized
    case unreachable
    case refused(Int, String)
    case badReply
}
