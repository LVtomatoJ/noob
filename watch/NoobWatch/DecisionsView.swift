import SwiftUI

struct DecisionsView: View {
    @EnvironmentObject var store: WatchStore

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 6) {
                    hero
                    if store.loading && store.cards.isEmpty {
                        ProgressView().tint(Noob.muted)
                    } else if store.cards.isEmpty {
                        empty
                    } else {
                        ForEach(store.cards) { card in
                            NavigationLink(value: card.id) { cardRow(card) }
                                .buttonStyle(.plain)
                        }
                    }
                    HStack(spacing: 8) {
                        NavigationLink { TasksView() } label: { chip(L10n.t("Tasks", "任务")) }
                        NavigationLink { ComposeView() } label: { chip(L10n.t("Dictate", "听写")) }
                    }
                }
                .padding(.horizontal, 2)
            }
            .navigationDestination(for: String.self) { id in
                if let card = store.cards.first(where: { $0.id == id }) { DecisionDetail(card: card) }
            }
        }
    }

    private var hero: some View {
        let n = store.cards.count
        return HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text("\(n)")
                .font(.system(size: 26, weight: .semibold, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(n > 0 ? Noob.youText : Noob.fg)
            Text(n == 0 ? L10n.t("clear", "无待办") : L10n.t("waiting", "件等你"))
                .font(.headline)
                .foregroundStyle(Noob.muted)
            Spacer(minLength: 0)
        }
        .padding(.top, 2)
    }

    private var empty: some View {
        VStack(spacing: 8) {
            NoobMark(size: 28)
            Text(store.note.isEmpty ? L10n.t("Nothing waiting.", "没有要你处理的事。") : store.note)
                .font(.footnote)
                .foregroundStyle(Noob.muted)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 12)
    }

    private func cardRow(_ card: Card) -> some View {
        NoobCard {
            VStack(alignment: .leading, spacing: 4) {
                Text(card.question)
                    .font(.callout.weight(.medium))
                    .foregroundStyle(Noob.fg)
                    .lineLimit(2)
                    .minimumScaleFactor(0.85)
            }
        }
    }

    private func chip(_ title: String) -> some View {
        Text(title)
            .font(.caption.weight(.semibold))
            .frame(maxWidth: .infinity, minHeight: 36)
            .foregroundStyle(Noob.fg)
            .background(Noob.raised, in: Capsule())
    }
}

struct DecisionDetail: View {
    @EnvironmentObject var store: WatchStore
    let card: Card
    @State private var busy = false
    @State private var result = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                Text(card.question)
                    .font(.headline)
                    .foregroundStyle(Noob.fg)
                    .fixedSize(horizontal: false, vertical: true)
                if let summary = summary {
                    Text(summary)
                        .font(.caption)
                        .foregroundStyle(Noob.muted)
                        .lineLimit(2)
                }
                if card.kind == "login" {
                    Text(L10n.t("Finish this sign-in on iPhone.", "请在 iPhone 上完成这次登录。"))
                        .font(.footnote)
                        .foregroundStyle(Noob.youText)
                } else if let event = card.event {
                    ForEach(Cards.offered(event), id: \.self) { choice in
                        PillButton(
                            title: words(event, choice),
                            kind: Cards.recommended(event) == choice ? .you : .raised
                        ) {
                            Task { await tap(choice) }
                        }
                        .disabled(busy)
                    }
                } else {
                    Text(L10n.t("Open this card on iPhone.", "请在 iPhone 上打开这张卡片。"))
                        .font(.footnote)
                        .foregroundStyle(Noob.muted)
                }
                if !result.isEmpty {
                    Text(result)
                        .font(.caption)
                        .foregroundStyle(result == L10n.t("Answered", "已回答") ? Noob.muted : Noob.warn)
                }
            }
            .padding(.horizontal, 2)
        }
    }

    private var summary: String? {
        let text = plain(card.text)
        let rest = text.hasPrefix(card.question) ? String(text.dropFirst(card.question.count)) : text
        let clean = rest.trimmingCharacters(in: .whitespacesAndNewlines)
        return clean.isEmpty || clean == card.question ? nil : clean
    }

    private func words(_ event: HubEvent, _ choice: String) -> String {
        Cards.optionText(event, choice).replacingOccurrences(of: #"^\s*[A-Z0-9]+\s*[:：.、)]\s*"#, with: "", options: .regularExpression)
    }

    private func tap(_ choice: String) async {
        busy = true
        let ok = await store.answer(card, choice)
        result = ok ? L10n.t("Answered", "已回答") : L10n.t("The answer did not go through.", "回答没有送到。")
        busy = false
    }

    private func plain(_ text: String) -> String {
        text.replacingOccurrences(of: #"\n*(?:建议：|Recommended: )\*[^*\n]+\*"#, with: "", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
