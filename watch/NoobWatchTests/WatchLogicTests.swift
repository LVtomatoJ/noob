import XCTest

final class WatchLogicTests: XCTestCase {
    func testChoicesAndRecommendation() {
        let e = HubEvent(id: "e", ts: "t", from: "hub", kind: "decision", text: "Ship it?\n\nRecommended: *B*", ref: "D-0001", options: ["A: Wait", "B: Ship", "C: Stop"], items: nil)
        XCTAssertEqual(Cards.choices(of: e), ["A", "B", "C"])
        XCTAssertEqual(Cards.recommended(e), "B")
        XCTAssertEqual(Cards.offered(e).first, "B")
        XCTAssertEqual(Cards.answerBody(id: "D-0001", choice: "B")["text"], "D-0001 B")
        XCTAssertEqual(Cards.answerBody(id: "D-0001", choice: "B")["reply_to"], "D-0001")
    }

    func testProposalChoices() {
        let e = HubEvent(id: "e", ts: "t", from: "hub", kind: "proposals", text: "Approve", ref: "P-0002", options: ["1 Write tests", "2 Fix docs", "all", "none"], items: nil)
        XCTAssertEqual(Cards.choices(of: e), ["1", "2", "all", "none"])
    }

    func testCardsJoinStatusAndFeed() {
        let cards = Cards.cards(status: DemoData.status(), events: DemoData.events())
        XCTAssertEqual(cards.map(\.id), ["D-0041", "D-0042"])
        XCTAssertEqual(cards[0].event?.options?.count, 3)
    }

    func testSessionPayloadRoundTrip() {
        SessionStore.clear()
        let s = Session(url: "https://noob.example", token: "tok", demo: false)
        let again = SessionStore.apply(SessionStore.payload(of: s))
        XCTAssertEqual(again, s)
        XCTAssertEqual(SessionStore.load(), s)
        XCTAssertFalse(SessionStore.apply(["url": "", "token": ""]).ready)
        SessionStore.clear()
    }

    func testDemoClientAnswersWithoutNetwork() async throws {
        let client = HubClient(session: DemoData.session, transport: FailTransport())
        let status = try await client.status()
        XCTAssertEqual(status.decisions.count, 2)
        try await client.answer(id: "D-0041", choice: "A")
        try await client.retry("T-0112")
        try await client.say("Check the site")
    }

    func testLiveClientSendsBearerAndAnswer() async throws {
        let transport = RecordTransport()
        transport.next = (Data(#"{"active":[],"recent":[],"decisions":[]}"#.utf8), 200)
        let client = HubClient(session: Session(url: "https://hub.test", token: "sess", demo: false), transport: transport)
        _ = try await client.status()
        XCTAssertEqual(transport.last?.value(forHTTPHeaderField: "Authorization"), "Bearer sess")
        XCTAssertEqual(transport.last?.url?.path, "/api/status")

        transport.next = (Data(#"{"id":"o1"}"#.utf8), 200)
        try await client.answer(id: "D-0001", choice: "A")
        XCTAssertEqual(transport.last?.url?.path, "/api/messages")
        let body = try JSONSerialization.jsonObject(with: transport.last!.httpBody!) as! [String: String]
        XCTAssertEqual(body["text"], "D-0001 A")
        XCTAssertEqual(body["reply_to"], "D-0001")
    }

    func testUnauthorized() async {
        let transport = RecordTransport()
        transport.next = (Data(), 401)
        let client = HubClient(session: Session(url: "https://hub.test", token: "old", demo: false), transport: transport)
        do {
            _ = try await client.status()
            XCTFail("expected unauthorized")
        } catch {
            XCTAssertEqual(error as? HubError, .unauthorized)
        }
    }
}

struct FailTransport: HubTransport {
    func send(_ request: URLRequest) async throws -> (Data, Int) { throw URLError(.notConnectedToInternet) }
}

final class RecordTransport: HubTransport {
    var last: URLRequest?
    var next: (Data, Int) = (Data(), 500)
    func send(_ request: URLRequest) async throws -> (Data, Int) {
        last = request
        return next
    }
}
