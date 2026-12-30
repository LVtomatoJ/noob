import Foundation

/// A question that waits for the owner. `event` is the full card: the feed holds the newest 300 events only, so an old
/// question may stand here without it.
struct Card: Hashable, Identifiable {
    var id: String
    var kind: String
    var question: String
    var body: String
    var task: String?
    var event: HubEvent?
    var options: [Option]
    var items: [ProposalItem]

    /// Every option has words for a button, so one press answers. Where not, the options are shown in full.
    var pressable: Bool { options.allSatisfy { !$0.label.isEmpty } }
}

/// One option: what its button says (empty where it has no short name), what it says after that, and every word of it.
struct Option: Hashable, Identifiable {
    var id: String
    var label: String
    var name: String
    var more: String
    var whole: String
    var best: Bool
}

/// The rules of app/hub.ts, app/answers.ts and app/message.tsx: a card reads and answers the same on the wrist as on the
/// phone. Change them together.
enum Cards {
    // MARK: what waits

    static func cards(status: Status, events: [HubEvent], done: Set<String>) -> [Card] {
        var asks: [String: HubEvent] = [:] // a task that asks again refreshes its card: the last one counts
        for e in events where isAsk(e) { asks[e.ref!] = e }
        let answered = answered(in: events).union(done)
        return status.decisions.filter { $0.waits && !answered.contains($0.id) }.map { card($0, asks[$0.id]) }
    }

    static func isAsk(_ e: HubEvent) -> Bool {
        e.ref?.wholeMatch(of: #/[DLP]-[A-Z]?\d{4,}/#) != nil && ["decision", "menu", "proposals", "login"].contains(e.kind)
    }

    static func card(_ d: DecisionLine, _ e: HubEvent?) -> Card {
        let items = e.map(items(of:)) ?? []
        let question = question(d, e, items)
        return Card(id: d.id, kind: d.kind, question: question, body: e.map { body($0, question, items) } ?? "",
                    task: d.task, event: e, options: e.map(options(of:)) ?? [], items: items)
    }

    // `(?DW)`: letters and digits are those of the phone's patterns, so a Chinese character ends a word.

    /// The ids the owner has answered, from the owner's own messages. A list takes only a pick from it as an answer.
    static func answered(in events: [HubEvent]) -> Set<String> {
        let lists = Set(events.filter { $0.items?.isEmpty == false }.compactMap(\.ref))
        func settles(_ ref: String, _ said: some StringProtocol) -> Bool {
            !(lists.contains(ref) || ref.hasPrefix("P-"))
                || trim(said).firstMatch(of: #/(?D)^(?i:all|none|全部|都不要|忽略|\d[\d\s,，]*)\s*(?:$|[:：])/#) != nil
        }
        var done = Set<String>()
        for e in events where e.kind == "owner" && e.mode != "do" {
            if let ref = e.ref, settles(ref, e.text) { done.insert(ref) }
            if let m = e.text.prefixMatch(of: #/(?DW)\s*([DLP]-[A-Z]?\d{4,})(?!\w)/#), settles(String(m.1), e.text[m.range.upperBound...]) {
                done.insert(String(m.1))
            }
        }
        return done
    }

    // MARK: what it asks

    private static func question(_ d: DecisionLine, _ e: HubEvent?, _ items: [ProposalItem]) -> String {
        if d.kind == "proposals", !items.isEmpty {
            return L10n.t("Noob would like to do \(items.count == 1 ? "this" : "these \(items.count) things")", "Noob 想做这 \(items.count) 件事")
        }
        let asked = plain(d.question ?? ""), lines = lines(cardText(e?.text ?? "")).map(plain).filter { !$0.isEmpty }
        if !asked.isEmpty, !isHeadline(asked) { return asked }
        return lines.first { !isHeadline($0) } ?? (asked.isEmpty ? lines.first ?? d.id : asked)
    }

    /// The card's text without the question, which stands above it.
    private static func body(_ e: HubEvent, _ question: String, _ items: [ProposalItem]) -> String {
        if e.kind == "proposals", !items.isEmpty { return "" } // the items are listed
        var left = lines(cardText(e.text))
        if let i = left.firstIndex(where: { !trim($0).isEmpty && !isHeadline($0) }), plain(left[i]).hasPrefix(question) {
            let rest = trim(plain(left[i]).dropFirst(question.count))
            if rest.isEmpty { left.remove(at: i) } else { left[i] = rest }
        }
        return shortRefs(trim(left.joined(separator: "\n")))
    }

    /// The line the server puts above a merge card's question (`mergeHeadline` in src/waits.ts).
    private static func isHeadline(_ line: String) -> Bool { line.firstMatch(of: #/(?:needs you to merge|需要你点合并)\s*$/#) != nil }

    /// The line the server adds under a card's text, "Recommended: *B*". The last one: the agent's words may have such a line too.
    private static func recommendLine(_ text: String) -> (range: Range<String.Index>, said: String)? {
        text.matches(of: #/(?m)^(?:建议：|Recommended: )\*([^*\n]+)\*$/#).last.map { ($0.range, String($0.1)) }
    }

    /// Without the line that only names the recommended option, which carries a mark instead.
    static func cardText(_ text: String) -> String {
        guard let line = recommendLine(text), trim(line.said).wholeMatch(of: #/(?i:-|all|none|[a-z]|\d+(?:\s*[,，]\s*\d+)*)/#) != nil else { return trim(text) }
        return trim(text[..<line.range.lowerBound]) + text[line.range.upperBound...]
    }

    static func recommended(_ e: HubEvent) -> String? {
        let said = recommendLine(e.text)?.said ?? e.text.matches(of: #/(?:建议：|Recommended: )\*?([^*\s]+)/#).last.map { String($0.1) }
        return said.flatMap { trim($0).firstMatch(of: #/^(?i:all|none|[a-z]|\d+)(?=$|[\s:：.)、,，(（])/#) }.map { String($0.0) }
    }

    // MARK: what it can be answered with

    /// A decision's options, the recommended one first.
    static func options(of e: HubEvent) -> [Option] {
        guard e.kind == "decision" else { return [] }
        var byLetter: [(id: String, text: String)] = []
        for o in e.options ?? [] {
            guard let m = o.prefixMatch(of: #/\s*([A-Z])\s*[:：.]/#), !byLetter.contains(where: { $0.id == String(m.1) }) else { continue }
            byLetter.append((String(m.1), shortRefs(trim(o))))
        }
        let text = cardText(e.text), best = recommended(e)
        // The letters stay only where the card's text speaks of its options by letter.
        let lettered = byLetter.contains { text.firstMatch(of: try! Regex("(?:^|[^A-Za-z])\($0.id)(?:[^A-Za-z]|$)")) != nil }
        func unmarked(_ s: String) -> String { trim(s.replacing(#/\s*[（(]\s*(?i:推荐|recommended)\s*[)）]/#, with: "", maxReplacements: 1)) }
        func bare(_ s: String) -> String { s.replacing(#/^\s*[A-Z]\s*[:：.、)]\s*/#, with: "") }
        let dash = #/\s*(?:—+|\s–\s|\s-{1,2}\s)\s*/#
        func first(_ s: String) -> String { s.firstMatch(of: dash).map { String(s[..<$0.range.lowerBound]) } ?? s }
        let names = byLetter.map { first(unmarked(bare($0.text))).lowercased() }
        let all = byLetter.enumerated().map { i, o in
            let whole = unmarked(lettered || bare(o.text).isEmpty ? o.text : bare(o.text)), name = first(whole)
            let named = room(name) <= 40 && names.filter { $0 == names[i] }.count == 1
            let more = named ? trim(whole.dropFirst(name.count).replacing(dash, with: "", maxReplacements: 1)) : whole
            let short = named && room(name) <= 28
            return Option(id: o.id, label: short && !more.isEmpty ? name : room(whole) <= 56 ? whole : short ? name : "",
                          name: named ? name : "", more: more, whole: whole, best: o.id == best)
        }
        return all.filter(\.best) + all.filter { !$0.best }
    }

    /// What a list offers. Older batches put the titles only in the text, menus in the options.
    static func items(of e: HubEvent) -> [ProposalItem] {
        guard e.kind == "proposals" || e.kind == "menu" else { return [] }
        if let items = e.items, !items.isEmpty { return items.filter { $0.n > 0 } }
        let options = e.options ?? [], numbers = Set(options.compactMap { $0.prefixMatch(of: #/\s*(\d+)\b/#).map { String($0.1) } })
        var seen = Set<Int>()
        return (options + lines(e.text)).compactMap { raw in
            guard let m = trim(raw.replacing("**", with: "")).wholeMatch(of: #/(?DW)(\d+)(?:[.、:：)]|\s)\s*(?:\[[\w-]+\]\s*)?(.+?)\\?\s*/#),
                  let n = Int(m.1), n > 0, numbers.isEmpty || numbers.contains(String(m.1)), seen.insert(n).inserted else { return nil }
            return ProposalItem(n: n, title: String(m.2))
        }
    }

    // MARK: tasks

    static func stateText(_ state: String?) -> String {
        switch state {
        case "active": return L10n.t("In progress", "进行中")
        case "inbox": return L10n.t("Queued", "排队中")
        case "waiting": return L10n.t("Waiting on subtasks", "等子任务")
        case "nohost": return L10n.t("Waiting for a machine", "等机器")
        case "parked": return L10n.t("Waiting on external result", "等外部结果")
        case "blocked": return L10n.t("Needs your decision", "等你决定")
        case "proposed": return L10n.t("Waiting for your approval", "等你批准")
        case "failed": return L10n.t("Failed", "失败")
        case "done": return L10n.t("Done", "完成")
        default: return state ?? ""
        }
    }

    /// What a running task is doing. A bare tool name or the command itself says nothing to the owner.
    static func doing(_ t: TaskInfo) -> String {
        let step = trim(t.activity?.step ?? ""), command = trim(t.activity?.command ?? "")
        if step.isEmpty { return stateText("active") }
        let start = step.hasSuffix("…") ? String(step.dropLast()) : step
        if command.hasPrefix(start) || step.firstMatch(of: #/^(?:(?:.+ · )?(?i:exec|bash|shell|local_shell|command)$|(?:export\s+|env\s+)?[A-Za-z_]\w*=(?!=))/#) != nil {
            return L10n.t("Running a command", "在执行命令")
        }
        return step
    }

    /// A run that ended without a result carries the end of its program's output, which nobody reads on a watch.
    static func outcome(_ t: TaskInfo) -> String {
        let said = trim(t.runs?.last?.summary ?? t.summary ?? "")
        if said.hasPrefix("agent returned no result block") || said.wholeMatch(of: #/\(\w+, no summary\)/#) != nil {
            return L10n.t("It stopped without a result", "没有交出结果就停下了")
        }
        return shortRefs(said)
    }

    // MARK: words

    /// The room words take: a Chinese character that of two letters.
    static func room(_ s: String) -> Int { s.unicodeScalars.reduce(0) { $0 + ($1.value > 0x2e7f ? 2 : 1) } }

    private static func trim(_ s: some StringProtocol) -> String { s.trimmingCharacters(in: .whitespacesAndNewlines) }
    private static func lines(_ s: String) -> [String] { s.components(separatedBy: "\n") }
    /// One line without its marks, for a title.
    private static func plain(_ line: String) -> String {
        shortRefs(trim(line.replacing(#/\[([^\]]*)\]\([^)]*\)/#) { String($0.1) }.replacing(#/[*`]|\\$/#, with: "")))
    }
    /// A GitHub PR or issue URL reads as "noob#64".
    private static func shortRefs(_ s: String) -> String {
        s.replacing(#/(?DW)https:\/\/github\.com\/[\w.-]+\/([\w.-]+)\/(?:pull|issues)\/(\d+)(?:\/[\w\/-]*)?(?:#[\w-]+)?/#) { "\($0.1)#\($0.2)" }
    }
}
