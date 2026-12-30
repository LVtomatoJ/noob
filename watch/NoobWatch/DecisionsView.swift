import SwiftUI
import WatchKit

struct DecisionsView: View {
    @EnvironmentObject var store: WatchStore

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                if store.cards.isEmpty {
                    Blank(words: L10n.t("Nothing waits for you", "没有事等你"))
                } else {
                    Headline(count: store.cards.count, words: L10n.t("waiting for you", "件等你"), mine: true)
                    Stale()
                    ForEach(store.cards) { card in
                        NavigationLink(value: card) {
                            NoobCard {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(card.question)
                                        .font(.callout.weight(.medium))
                                        .lineLimit(4)
                                    if !card.items.isEmpty {
                                        Text(card.items.map(\.title).joined(separator: L10n.t(", ", "，")))
                                            .font(.caption2)
                                            .foregroundStyle(Noob.muted)
                                            .lineLimit(2)
                                    }
                                }
                            }
                        }
                        .buttonStyle(.plain)
                    }
                }
                if store.session.demo {
                    PillButton(title: L10n.t("Leave the demo", "退出演示")) { store.use(.empty); store.ask() }
                }
            }
            .padding(.horizontal, 4)
        }
    }
}

struct DecisionDetail: View {
    @EnvironmentObject var store: WatchStore
    @Environment(\.dismiss) private var dismiss
    let asked: Card
    @State private var looking = false
    @State private var answered = false
    /// What is approved of a list: all of a proposal to begin with, nothing of a menu.
    @State private var picked: Set<Int>?

    private var open: Card? { store.cards.first { $0.id == asked.id } }
    private var card: Card { open ?? asked }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                Text(card.question)
                    .font(.headline)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                if !card.body.isEmpty { Words(text: card.body) }
                if open == nil && !answered {
                    quiet(L10n.t("No longer waiting", "不用再答复了"))
                } else if !card.items.isEmpty {
                    list
                } else if card.options.isEmpty {
                    if looking { ProgressView() } else { quiet(L10n.t("Open this card on iPhone.", "请在 iPhone 上打开这张卡片。")) }
                } else if card.pressable {
                    buttons
                } else {
                    whole
                }
            }
            .padding(.horizontal, 4)
        }
        .task {
            looking = true
            await store.complete(card)
            looking = false
        }
    }

    private func quiet(_ words: String) -> some View {
        Text(words).font(.footnote).foregroundStyle(Noob.muted)
    }

    /// Short names on the buttons, and under them all that the names leave out.
    @ViewBuilder private var buttons: some View {
        ForEach(card.options) { o in
            PillButton(title: o.label, kind: o.best ? .you : .raised) { answer(o.id, o.label) }
                .accessibilityLabel(o.best ? L10n.t("\(o.label), recommended", "\(o.label)，推荐") : o.label)
        }
        ForEach(card.options.filter { $0.label != $0.whole }) { o in
            VStack(alignment: .leading, spacing: 2) {
                Text(o.name).font(.footnote.weight(.semibold))
                Text(Words.marked(o.more)).font(.footnote).foregroundStyle(Noob.muted)
            }
            .fixedSize(horizontal: false, vertical: true)
            .padding(.top, 4)
        }
    }

    /// Options that are whole instructions: each is pressed where all of it can be read.
    private var whole: some View {
        ForEach(card.options) { o in
            Button { answer(o.id, o.name.isEmpty ? o.whole : o.name) } label: {
                NoobCard {
                    VStack(alignment: .leading, spacing: 3) {
                        if o.best {
                            Text(L10n.t("Recommended", "推荐")).font(.caption2.weight(.semibold)).foregroundStyle(Noob.youText)
                        }
                        if !o.name.isEmpty { Text(o.name).font(.footnote.weight(.semibold)) }
                        if !o.more.isEmpty { Text(Words.marked(o.more)).font(.footnote).foregroundStyle(o.name.isEmpty ? Noob.fg : Noob.muted) }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                }
            }
            .buttonStyle(.plain)
        }
    }

    @ViewBuilder private var list: some View {
        let proposal = card.kind == "proposals"
        let on = picked ?? (proposal ? Set(card.items.map(\.n)) : [])
        ForEach(card.items) { item in
            Button { picked = on.symmetricDifference([item.n]) } label: {
                NoobCard {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Image(systemName: on.contains(item.n) ? "checkmark.circle.fill" : "circle")
                            .foregroundStyle(on.contains(item.n) ? Noob.fg : Noob.faint)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(item.title).font(.footnote.weight(.medium))
                            if let why = item.why, !why.isEmpty { Text(why).font(.caption2).foregroundStyle(Noob.muted) }
                        }
                        .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(on.contains(item.n) ? .isSelected : [])
        }
        let yes = L10n.t("Approve \(on.count)", "批准 \(on.count) 件"), no = L10n.t("None", "都不要")
        PillButton(title: yes, kind: .you) { answer(on.sorted().map(String.init).joined(separator: ","), yes) }
            .disabled(on.isEmpty)
        PillButton(title: no) { answer(proposal ? "none" : "都不要", no) }
    }

    private func answer(_ choice: String, _ words: String) {
        answered = true
        store.answer(card, choice, words)
        WKInterfaceDevice.current().play(.success)
        dismiss()
    }
}

/// What was just answered, for as long as it can be taken back; or that it did not arrive.
struct AnswerNote: View {
    @EnvironmentObject var store: WatchStore
    let answer: Answer

    var body: some View {
        let failed = answer.state == .failed
        let said = failed ? L10n.t("Not sent: \(answer.words)", "没有发出去：\(answer.words)") : L10n.t("Answered: \(answer.words)", "已答复：\(answer.words)")
        HStack(spacing: 8) {
            Text(failed ? "\(said)" : "\(Image(systemName: "checkmark")) \(answer.words)")
                .font(.caption2.weight(.medium))
                .foregroundStyle(failed ? Noob.warn : Noob.fg)
                .lineLimit(3)
                .minimumScaleFactor(0.8) // the longest short name, beside the button on a 40mm watch
                .accessibilityLabel(said)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button { failed ? store.deliver(answer) : store.takeBack() } label: {
                Text(failed ? L10n.t("Retry", "重试") : L10n.t("Undo", "撤回"))
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Noob.ink)
                    .padding(.horizontal, 12)
                    .frame(minHeight: 36)
                    .background(Noob.fg, in: Capsule())
            }
            .buttonStyle(.plain)
        }
        .padding(.leading, 14)
        .padding(.trailing, 6)
        .padding(.vertical, 6)
        .background(Noob.raised, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).stroke(Noob.line, lineWidth: 1))
        .padding(.horizontal, 4)
        .padding(.top, 28)
        .background(LinearGradient(colors: [.clear, Noob.bg], startPoint: .top, endPoint: .center).ignoresSafeArea()) // the rows end under it
    }
}
