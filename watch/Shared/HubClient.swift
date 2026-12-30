import Foundation

protocol HubTransport {
    func send(_ request: URLRequest) async throws -> (Data, Int)
}

struct URLSessionTransport: HubTransport {
    func send(_ request: URLRequest) async throws -> (Data, Int) {
        let (data, response) = try await URLSession.shared.data(for: request)
        return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
    }
}

struct HubClient {
    var session: Session
    var transport: HubTransport = URLSessionTransport()

    func status() async throws -> Status {
        if session.demo { return DemoData.status() }
        return try await get("/api/status")
    }

    func feed() async throws -> [HubEvent] {
        if session.demo { return DemoData.events() }
        let feed: Feed = try await get("/api/feed")
        return feed.events
    }

    func task(_ id: String) async throws -> TaskInfo {
        if session.demo {
            let s = DemoData.status()
            if let t = (s.active + s.recent).first(where: { $0.id == id }) { return t }
            throw HubError.refused(404, "not found")
        }
        return try await get("/api/tasks/get?id=\(id)")
    }

    /// A task's whole conversation: a question older than the feed is still there.
    func conversation(_ id: String) async throws -> [HubEvent] {
        if session.demo { return DemoData.events() }
        let feed: Feed = try await get("/api/tasks/get?id=\(id)")
        return feed.events
    }

    /// `id` is the message's own: sent again after a lost reply, the Worker knows it.
    func say(_ text: String, id: String) async throws {
        if session.demo { return }
        try await post("/api/messages", ["text": text, "client_id": id])
    }

    func retry(_ id: String) async throws {
        if session.demo { return }
        try await post("/api/tasks/retry", ["id": id])
    }

    private func get<T: Decodable>(_ path: String) async throws -> T {
        let data = try await call("GET", path, nil)
        do { return try JSONDecoder().decode(T.self, from: data) }
        catch { throw HubError.badReply }
    }

    private func post(_ path: String, _ body: [String: String]) async throws {
        _ = try await call("POST", path, body)
    }

    private func call(_ method: String, _ path: String, _ body: [String: String]?) async throws -> Data {
        guard let url = URL(string: session.url.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + path) else { throw HubError.unreachable }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue("Bearer \(session.token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.timeoutInterval = 20
        if let body { req.httpBody = try JSONEncoder().encode(body) }
        let data: Data, status: Int
        do { (data, status) = try await transport.send(req) }
        catch { throw HubError.unreachable }
        if status == 401 { throw HubError.unauthorized }
        if !(200..<300).contains(status) {
            let message = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String ?? ""
            throw HubError.refused(status, message)
        }
        return data
    }
}
