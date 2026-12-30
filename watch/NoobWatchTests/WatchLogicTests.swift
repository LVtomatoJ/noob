import XCTest

private func decision(_ text: String, _ options: [String], ref: String = "D-0001") -> HubEvent {
    HubEvent(id: "e-\(ref)", kind: "decision", text: text, ref: ref, options: options)
}

/// The phone's rules (app/hub.ts, app/message.tsx), on the kind of cards agents write.
final class CardTests: XCTestCase {
    func testTheRecommendedOptionComesFirst() {
        let options = Cards.options(of: decision("Ship it?\n\nRecommended: *B*", ["A: Wait", "B: Ship", "C: Stop"]))
        XCTAssertEqual(options.map(\.id), ["B", "A", "C"])
        XCTAssertEqual(options.map(\.label), ["Ship", "Wait", "Stop"])
        XCTAssertEqual(options.map(\.best), [true, false, false])
    }

    func testOnlyAnOptionIsARecommendation() {
        XCTAssertNil(Cards.recommended(decision("Recommended: *Approve later*", ["A: Yes", "B: No"])))
        XCTAssertNil(Cards.recommended(decision("建议：Bump the version first", ["A: Yes", "B: No"])))
        XCTAssertEqual(Cards.recommended(decision("建议：*B（更稳）*", ["A: Yes", "B: No"])), "B")
        XCTAssertEqual(Cards.recommended(decision("Recommended: *A*\nThe agent's own words.\nRecommended: *B*", ["A: Yes", "B: No"])), "B", "the last line is the server's")
    }

    func testAWholeInstructionGoesByItsShortName() {
        let merge = "A: 合并 — 今晚停机时合并并部署，然后看一小时错误率，超过百分之一就回滚", wait = "B: 等再审一次 — 先不动，等第二个人看过迁移脚本再说，最晚周五给答复"
        let options = Cards.options(of: decision("要合并吗？", [merge, wait]))
        XCTAssertEqual(options.map(\.label), ["合并", "等再审一次"])
        XCTAssertEqual(options[0].more, "今晚停机时合并并部署，然后看一小时错误率，超过百分之一就回滚")
    }

    func testAnOptionWithoutAShortNameHasNoButton() {
        let long = String(repeating: "把老接口保留到下个版本，", count: 10)
        XCTAssertEqual(Cards.options(of: decision("怎么办？", ["A: \(long)", "B: 停"])).map(\.label), ["", "停"])
        let same = Cards.options(of: decision("Merge?", ["A: Merge — tonight, in the maintenance window, and watch the errors", "B: Merge — on Friday, once the second review of the migration is in"]))
        XCTAssertEqual(same.map(\.label), ["", ""], "two options by one name")
    }

    func testLettersStayWhereTheTextSpeaksOfThem() {
        XCTAssertEqual(Cards.options(of: decision("A is quicker, B is safer.", ["A: Rebase", "B: Merge"])).map(\.label), ["A: Rebase", "B: Merge"])
    }

    func testAListKeepsItsTitlesAndOrder() {
        let menu = HubEvent(id: "m", kind: "menu", text: "Next?", ref: "D-0003", options: (1...11).map { "\($0). Step \($0)" })
        XCTAssertEqual(Cards.items(of: menu).map(\.n), Array(1...11))
        let old = HubEvent(id: "p", kind: "proposals", text: "Approve?\n1. [dev] **Write tests**\\\n2. Fix docs", ref: "P-0002", options: ["all", "none", "1", "2"])
        XCTAssertEqual(Cards.items(of: old).map(\.title), ["Write tests", "Fix docs"])
    }

    func testCardsAreThoseThePhoneCounts() {
        let status = Status(decisions: [
            DecisionLine(id: "D-0001", kind: "decision", question: "Held?", held: true),
            DecisionLine(id: "D-0002", kind: "decision", question: "Not handed over yet?", held: false),
            DecisionLine(id: "P-0003", kind: "proposals", held: false),
            DecisionLine(id: "D-0004", kind: "decision", question: "Answered in chat?", held: true),
            DecisionLine(id: "D-0005", kind: "decision", question: "Answered here?", held: true),
        ])
        let said = HubEvent(id: "o", kind: "owner", text: "D-0004 A")
        XCTAssertEqual(Cards.cards(status: status, events: [said], done: ["D-0005"]).map(\.id), ["D-0001", "P-0003"])
        let words = HubEvent(id: "w", kind: "owner", text: "P-0003 why these?", ref: "P-0003")
        XCTAssertEqual(Cards.cards(status: status, events: [said, words], done: ["D-0005"]).last?.id, "P-0003", "a question does not settle a list")
        XCTAssertEqual(Cards.answered(in: [HubEvent(id: "x", kind: "owner", text: "P-0003 1,2")]), ["P-0003"])
    }

    func testChineseRightAfterAnIdOrALink() {
        let said = [HubEvent(id: "a", kind: "owner", text: "D-0001选A"), HubEvent(id: "b", kind: "owner", text: "D-0002_A")]
        XCTAssertEqual(Cards.answered(in: said), ["D-0001"])
        let d = DecisionLine(id: "D-0003", kind: "decision", question: "看 https://github.com/x/noob/pull/7/files#r1现在合并吗？", held: true)
        XCTAssertEqual(Cards.card(d, nil).question, "看 noob#7现在合并吗？")
    }

    func testTheQuestionIsNotSaidTwice() {
        let d = DecisionLine(id: "D-0001", kind: "decision", question: "Merge PR #42?", held: true)
        let card = Cards.card(d, decision("Merge PR #42? Tests pass, see https://github.com/LVtomatoJ/noob/pull/42.\n\nRecommended: *A*", ["A: Merge", "B: Wait"]))
        XCTAssertEqual(card.question, "Merge PR #42?")
        XCTAssertEqual(card.body, "Tests pass, see noob#42.")
        let headline = DecisionLine(id: "D-0002", kind: "decision", question: "PR #7 needs you to merge", held: true)
        XCTAssertEqual(Cards.card(headline, decision("PR #7 needs you to merge\nIs the release ready?", ["A: Yes"], ref: "D-0002")).question, "Is the release ready?")
    }

    func testARunWithoutAResultSaysSo() {
        let words = L10n.t("It stopped without a result", "没有交出结果就停下了")
        XCTAssertEqual(Cards.outcome(TaskInfo(id: "T-0001", title: "t", summary: "agent returned no result block (exit 1). tail: {\"type\":\"error\"}")), words)
        XCTAssertEqual(Cards.outcome(TaskInfo(id: "T-0001", title: "t", summary: "(failed, no summary)")), words)
        let running = TaskInfo(id: "T-0001", title: "t", activity: Activity(step: "gh pr checks 81…", command: "gh pr checks 814 --watch"))
        XCTAssertEqual(Cards.doing(running), L10n.t("Running a command", "在执行命令"))
    }
}

final class ClientTests: XCTestCase {
    func testAnOlderOrNewerWorkerStillReads() async throws {
        let transport = Worker()
        transport.status = #"{"active":[{"id":"T-0001","title":"One","runs":[{"ts":"t"}]},{"id":"T-0002"}],"decisions":[{"id":"D-0001","kind":"decision"},{"id":7}]}"#
        transport.feed = #"{"events":[{"id":"a","kind":"notice","text":"hello","ts":"t"},{"id":"b","kind":"decision"}]}"#
        let client = HubClient(session: transport.session, transport: transport)
        let status = try await client.status()
        XCTAssertEqual(status.active.map(\.id), ["T-0001"])
        XCTAssertEqual(status.recent, [])
        XCTAssertEqual(status.decisions.map(\.id), ["D-0001"])
        let events = try await client.feed()
        XCTAssertEqual(events.map(\.id), ["a"])
    }

    func testAMessageCarriesItsIdAndTheSession() async throws {
        let transport = Worker()
        try await HubClient(session: transport.session, transport: transport).say("D-0001 A", id: "watch:1")
        let sent = try XCTUnwrap(transport.requests.last)
        XCTAssertEqual(sent.value(forHTTPHeaderField: "Authorization"), "Bearer good")
        XCTAssertEqual(try JSONDecoder().decode([String: String].self, from: XCTUnwrap(sent.httpBody)), ["text": "D-0001 A", "client_id": "watch:1"])
    }
}

@MainActor
final class StoreTests: XCTestCase {
    private let worker = Worker()
    private func store(_ session: Session? = nil) -> WatchStore { WatchStore(session: session ?? worker.session, transport: worker, undo: .milliseconds(80)) }
    /// Waits for what should come; `settle` gives what should not come the time to.
    private func until(_ line: UInt = #line, _ come: () -> Bool) async {
        for _ in 0..<500 where !come() { try? await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(come(), line: line)
    }
    private func settle() async { try? await Task.sleep(for: .milliseconds(150)) }
    override func tearDown() { SessionStore.save(.empty) }

    /// The iPhone goes on handing over the session the Worker has just refused: 236 requests in 3 seconds, once.
    func testARefusedSessionIsAskedForOnce() async {
        worker.good = "new"
        let store = store()
        var asked = 0
        store.ask = { asked += 1; store.receive(["url": "https://hub.test", "token": "good", "demo": "0"]) }
        await store.refresh()
        await settle()
        XCTAssertEqual(worker.requests.count, 2)
        XCTAssertEqual(asked, 1)
        XCTAssertFalse(store.session.ready)
        XCTAssertFalse(store.note.isEmpty)
        store.receive(["url": "https://hub.test", "token": "new", "demo": "0"])
        await until { store.cards.map(\.id) == ["D-0001"] }
        XCTAssertEqual(store.session.token, "new")
    }

    func testASignedOutPhoneSignsTheWatchOutOnce() async {
        let store = store()
        var asked = 0
        store.ask = { asked += 1; store.receive(["url": "", "token": "", "demo": "0"]) }
        await store.refresh()
        XCTAssertEqual(SessionStore.loadSnapshot().pending, 1)
        store.receive(["url": "", "token": "", "demo": "0"])
        store.wake()
        await settle()
        XCTAssertEqual(asked, 1)
        XCTAssertEqual(worker.requests.count, 2)
        XCTAssertFalse(store.session.ready)
        XCTAssertEqual(SessionStore.loadSnapshot(), .empty, "the watch face counts nothing for nobody")
        store.receive([:]) // an iPhone that has not started Noob says nothing
        XCTAssertFalse(store.session.ready)
    }

    func testRaisingTheWristTwiceReadsOnce() async {
        let store = store()
        store.wake()
        await until { store.status != nil }
        store.wake()
        await settle()
        XCTAssertEqual(worker.requests.count, 2)
    }

    func testAnAnswerCanBeTakenBack() async throws {
        let store = store()
        await store.refresh()
        store.answer(try XCTUnwrap(store.cards.first), "A", "Merge")
        XCTAssertEqual(store.cards, [])
        XCTAssertEqual(store.last?.words, "Merge")
        store.takeBack()
        await settle()
        XCTAssertEqual(store.cards.map(\.id), ["D-0001"])
        XCTAssertEqual(worker.said, [])
    }

    func testAnAnswerLeavesOnceAndAtOnceWhenTheWristIsLowered() async throws {
        let store = store()
        await store.refresh()
        store.answer(try XCTUnwrap(store.cards.first), "A", "Merge")
        store.flush()
        await settle()
        XCTAssertEqual(worker.said, ["D-0001 A"])
        XCTAssertEqual(store.cards, [], "the Worker still lists it")
        XCTAssertNil(store.last)
    }

    func testAnAnswerThatDidNotArriveGoesAgainUnderItsId() async throws {
        let store = store()
        await store.refresh()
        worker.down = true
        store.answer(try XCTUnwrap(store.cards.first), "B", "Wait")
        await until { store.last?.state == .failed }
        let failed = try XCTUnwrap(store.last)
        XCTAssertEqual(store.cards.map(\.id), ["D-0001"])
        worker.down = false
        store.deliver(failed)
        await until { store.outbox.last?.state == .sent }
        XCTAssertEqual(worker.ids.count, 2)
        XCTAssertEqual(Set(worker.ids).count, 1)
        XCTAssertNil(store.last)
    }

    func testARetriedTaskIsInLineUntilItFailsAnew() async throws {
        let store = store()
        var task = TaskInfo(id: "T-0009", title: "t", state: "failed", finished: "2026-12-29T01:00:00Z")
        let ok = await store.retry(task)
        XCTAssertTrue(ok)
        XCTAssertEqual(store.state(task), "inbox")
        task.finished = "2026-12-29T02:00:00Z"
        XCTAssertEqual(store.state(task), "failed")
    }

    func testTheDemoNeedsNoNetwork() async throws {
        worker.down = true
        let store = store(DemoData.session)
        await store.refresh()
        XCTAssertEqual(store.cards.map(\.id), ["D-0041", "D-0042"])
        store.answer(store.cards[0], "A", "Merge it")
        await until { store.outbox.last?.state == .sent }
        XCTAssertEqual(store.cards.map(\.id), ["D-0042"])
        XCTAssertEqual(worker.requests.count, 0)
    }
}

/// One held decision, and a session that is good while its token is.
private final class Worker: HubTransport, @unchecked Sendable {
    let session = Session(url: "https://hub.test", token: "good", demo: false)
    var good = "good"
    var down = false
    var status = #"{"active":[],"recent":[],"decisions":[{"id":"D-0001","kind":"decision","question":"Merge?","held":true}]}"#
    var feed = #"{"events":[{"id":"a","kind":"decision","ref":"D-0001","text":"Merge?","options":["A: Merge","B: Wait"]}]}"#
    private let lock = NSLock()
    private var log: [URLRequest] = []
    var requests: [URLRequest] { lock.withLock { log } }
    private var bodies: [[String: String]] { requests.compactMap { $0.httpBody.flatMap { try? JSONDecoder().decode([String: String].self, from: $0) } } }
    var said: [String] { bodies.compactMap { $0["text"] } }
    var ids: [String] { bodies.compactMap { $0["client_id"] } }

    func send(_ request: URLRequest) async throws -> (Data, Int) {
        lock.withLock { log.append(request) }
        try await Task.sleep(for: .milliseconds(5))
        if down { throw URLError(.notConnectedToInternet) }
        if request.value(forHTTPHeaderField: "Authorization") != "Bearer \(good)" { return (Data(), 401) }
        return (Data((request.url?.path == "/api/feed" ? feed : status).utf8), 200)
    }
}
