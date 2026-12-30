import Foundation

struct HubEvent: Codable, Equatable, Identifiable {
    var id: String
    var ts: String
    var from: String
    var kind: String
    var text: String
    var ref: String?
    var options: [String]?
    var items: [ProposalItem]?
}

struct ProposalItem: Codable, Equatable {
    var n: Int
    var title: String
}

struct DecisionLine: Codable, Equatable, Identifiable {
    var id: String
    var kind: String
    var question: String?
    var held: Bool
    var task: String?
}

struct TaskInfo: Codable, Equatable, Identifiable {
    var id: String
    var title: String
    var agent: String?
    var host: String?
    var state: String?
    var started: String?
    var created: String?
    var finished: String?
    var updated: String?
    var summary: String?
    var request: String?
    var decision: String?
    var activity: Activity?
    var runs: [Run]?
}

struct Activity: Codable, Equatable {
    var at: String
    var step: String?
}

struct Run: Codable, Equatable {
    var ts: String
    var host: String
    var cli: String
    var status: String
    var summary: String
}

struct Status: Codable, Equatable {
    var tasks: [String: Int]?
    var active: [TaskInfo]
    var recent: [TaskInfo]?
    var decisions: [DecisionLine]
}

struct Feed: Codable {
    var events: [HubEvent]
}

struct Session: Codable, Equatable {
    var url: String
    var token: String
    var demo: Bool

    static let empty = Session(url: "", token: "", demo: false)
    var ready: Bool { demo || (!url.isEmpty && !token.isEmpty) }
}

struct Snapshot: Codable, Equatable {
    var pending: Int
    var running: Int
    var title: String
    var at: Date

    static let empty = Snapshot(pending: 0, running: 0, title: "", at: .distantPast)
}

struct Card: Equatable, Identifiable {
    var id: String
    var kind: String
    var question: String
    var text: String
    var options: [String]
    var held: Bool
    var task: String?
    var event: HubEvent?
}

enum HubError: Error, Equatable {
    case unauthorized
    case unreachable
    case refused(Int, String)
    case badReply
}
