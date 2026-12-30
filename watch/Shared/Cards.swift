import Foundation

enum Cards {
    static let itemId = try! NSRegularExpression(pattern: #"^[DLP]-[A-Z]?\d{4,}$"#)

    static func isAsk(_ e: HubEvent) -> Bool {
        guard let ref = e.ref, itemId.firstMatch(in: ref, range: NSRange(ref.startIndex..., in: ref)) != nil else { return false }
        return ["decision", "menu", "proposals", "login"].contains(e.kind)
    }

    static func asks(in events: [HubEvent]) -> [HubEvent] {
        var last: [String: HubEvent] = [:]
        for e in events where isAsk(e) { last[e.ref!] = e }
        return events.filter { isAsk($0) && last[$0.ref!] == $0 }
    }

    static func choices(of e: HubEvent) -> [String] {
        let options = e.options ?? []
        if e.kind == "menu" || e.kind == "proposals" {
            let nums = options.compactMap { o -> String? in
                guard let m = o.range(of: #"^\s*(\d+|all|none)\b"#, options: [.regularExpression, .caseInsensitive]) else { return nil }
                let raw = String(o[m]).trimmingCharacters(in: .whitespaces)
                let token = raw.split(whereSeparator: { !$0.isLetter && !$0.isNumber }).first.map(String.init) ?? raw
                return token.lowercased() == "all" || token.lowercased() == "none" ? token.lowercased() : token.filter(\.isNumber)
            }.filter { !$0.isEmpty }
            let rank = { (x: String) in x.allSatisfy(\.isNumber) ? 0 : x == "all" ? 1 : 2 }
            return Array(Set(nums)).sorted { rank($0) < rank($1) || (rank($0) == rank($1) && $0 < $1) }
        }
        let letters = options.compactMap { o -> String? in
            guard let m = o.range(of: #"^\s*([A-Z])\s*[:：.]"#, options: .regularExpression) else { return nil }
            return String(o[m]).trimmingCharacters(in: CharacterSet(charactersIn: ":：. "))
        }
        var seen = Set<String>()
        return letters.filter { seen.insert($0).inserted }
    }

    static func recommended(_ e: HubEvent) -> String? {
        let text = e.text
        let patterns = [
            #"(?:建议：|Recommended: )\*([^*\n]+)\*"#,
            #"(?:建议：|Recommended: )\*?([^*\s　]+)"#,
        ]
        var hit: String?
        for p in patterns {
            guard let re = try? NSRegularExpression(pattern: p) else { continue }
            let ns = text as NSString
            re.enumerateMatches(in: text, range: NSRange(location: 0, length: ns.length)) { m, _, _ in
                if let m, m.numberOfRanges > 1 { hit = ns.substring(with: m.range(at: 1)) }
            }
            if hit != nil { break }
        }
        guard let raw = hit?.trimmingCharacters(in: .whitespaces) else { return nil }
        if let m = raw.range(of: #"^(?:all|none|[A-Za-z]|\d+)"#, options: [.regularExpression, .caseInsensitive]) {
            return String(raw[m])
        }
        return nil
    }

    static func offered(_ e: HubEvent) -> [String] {
        let rec = recommended(e)
        return choices(of: e).sorted { ($0 == rec ? 0 : 1) < ($1 == rec ? 0 : 1) }
    }

    static func optionText(_ e: HubEvent, _ choice: String) -> String {
        if choice == "all" { return L10n.t("All", "全部") }
        if choice == "none" { return L10n.t("None", "都不要") }
        if let full = (e.options ?? []).first(where: { $0.range(of: "^\\s*\(NSRegularExpression.escapedPattern(for: choice))\\s*([:：.、)]|\\s)", options: .regularExpression) != nil }) {
            return full.trimmingCharacters(in: .whitespaces)
        }
        return choice
    }

    static func cards(status: Status, events: [HubEvent]) -> [Card] {
        let asks = Dictionary(uniqueKeysWithValues: asks(in: events).compactMap { e in e.ref.map { ($0, e) } })
        return status.decisions.map { d in
            let e = asks[d.id]
            return Card(
                id: d.id,
                kind: d.kind,
                question: d.question ?? e.flatMap { firstLine($0.text) } ?? d.id,
                text: e?.text ?? d.question ?? "",
                options: e?.options ?? [],
                held: d.held,
                task: d.task,
                event: e
            )
        }
    }

    static func firstLine(_ text: String) -> String {
        text.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.first { !$0.isEmpty } ?? text
    }

    static func answerBody(id: String, choice: String) -> [String: String] {
        ["text": "\(id) \(choice)", "reply_to": id]
    }
}
