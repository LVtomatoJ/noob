import SwiftUI

struct DecisionsView: View {
    @EnvironmentObject var store: WatchStore

    var body: some View {
        NavigationStack {
            List {
                if store.loading && store.cards.isEmpty {
                    ProgressView()
                } else if store.cards.isEmpty {
                    Text(store.note.isEmpty ? L10n.t("Nothing waiting.", "没有要你处理的事。") : store.note)
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(store.cards) { card in
                        NavigationLink(value: card.id) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(card.id).font(.caption2).foregroundStyle(.red)
                                Text(card.question).font(.body).lineLimit(3)
                            }
                        }
                    }
                }
            }
            .navigationTitle(title)
            .navigationDestination(for: String.self) { id in
                if let card = store.cards.first(where: { $0.id == id }) { DecisionDetail(card: card) }
            }
            .refreshable { await store.refresh() }
        }
    }

    private var title: String {
        let n = store.cards.count
        if n == 0 { return L10n.t("Today", "今天") }
        return L10n.t("\(n) waiting", "\(n) 件等你")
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
                Text(card.id).font(.caption2).foregroundStyle(.red)
                Text(card.question).font(.headline)
                if !card.text.isEmpty && card.text != card.question {
                    Text(plain(card.text)).font(.footnote).foregroundStyle(.secondary)
                }
                if card.kind == "login" {
                    Text(L10n.t("Finish this sign-in on iPhone.", "请在 iPhone 上完成这次登录。"))
                        .font(.footnote)
                } else if let event = card.event {
                    ForEach(Cards.offered(event), id: \.self) { choice in
                        Button {
                            Task { await tap(choice) }
                        } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(Cards.optionText(event, choice))
                                    .multilineTextAlignment(.leading)
                                if Cards.recommended(event) == choice {
                                    Text(L10n.t("Suggested", "建议")).font(.caption2).foregroundStyle(.secondary)
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .disabled(busy)
                    }
                } else {
                    Text(L10n.t("Open the card on iPhone to see every option.", "请在 iPhone 上打开这张卡片看全部选项。"))
                        .font(.footnote)
                }
                if !result.isEmpty {
                    Text(result).font(.footnote).foregroundStyle(result == L10n.t("Answered", "已回答") ? .green : .orange)
                }
            }
            .padding(.horizontal, 2)
        }
        .navigationTitle(card.id)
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
