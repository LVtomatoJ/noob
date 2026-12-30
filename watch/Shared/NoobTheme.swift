import SwiftUI

enum Noob {
    static let bg = Color(red: 10 / 255, green: 10 / 255, blue: 11 / 255)
    static let card = Color(red: 25 / 255, green: 25 / 255, blue: 27 / 255)
    static let raised = Color(red: 36 / 255, green: 36 / 255, blue: 39 / 255)
    static let field = Color(red: 28 / 255, green: 28 / 255, blue: 31 / 255)
    static let fg = Color(red: 244 / 255, green: 244 / 255, blue: 246 / 255)
    static let muted = Color(red: 162 / 255, green: 162 / 255, blue: 171 / 255)
    static let faint = Color(red: 142 / 255, green: 142 / 255, blue: 151 / 255)
    static let ink = Color(red: 23 / 255, green: 23 / 255, blue: 26 / 255)
    static let you = Color(red: 201 / 255, green: 54 / 255, blue: 29 / 255)
    static let youText = Color(red: 255 / 255, green: 128 / 255, blue: 102 / 255)
    static let propeller = Color(red: 255 / 255, green: 90 / 255, blue: 60 / 255)
    static let warn = Color(red: 255 / 255, green: 184 / 255, blue: 77 / 255)
    static let line = Color.white.opacity(0.08)
    static let cardRadius: CGFloat = 16
}

struct NoobScreen<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .background(
                LinearGradient(colors: [Color(red: 18 / 255, green: 18 / 255, blue: 20 / 255), Noob.bg], startPoint: .top, endPoint: .bottom)
                    .ignoresSafeArea()
            )
            .foregroundStyle(Noob.fg)
    }
}

struct NoobCard<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        content
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                LinearGradient(colors: [Color.white.opacity(0.06), Noob.card], startPoint: .top, endPoint: .bottom),
                in: RoundedRectangle(cornerRadius: Noob.cardRadius, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: Noob.cardRadius, style: .continuous)
                    .stroke(Noob.line, lineWidth: 1)
            )
    }
}

struct PillButton: View {
    enum Kind { case you, key, raised }
    @Environment(\.isEnabled) private var enabled
    var title: String
    var kind: Kind = .raised
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.body.weight(.semibold))
                .multilineTextAlignment(.center)
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .frame(maxWidth: .infinity, minHeight: 44)
                .foregroundStyle(!enabled ? Noob.faint : kind == .raised ? Noob.fg : (kind == .you ? Color.white : Noob.ink))
                .background(enabled ? fill : Noob.field, in: RoundedRectangle(cornerRadius: 22, style: .continuous)) // a pill until the words need two lines
        }
        .buttonStyle(.plain)
    }

    private var fill: Color {
        switch kind {
        case .you: return Noob.you
        case .key: return Noob.fg
        case .raised: return Noob.raised
        }
    }
}

/// The one large thing of a page: the state in words, with its figure.
struct Headline: View {
    var count: Int
    var words: String
    var mine = false

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text("\(count)")
                .font(.system(size: 28, weight: .semibold, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(mine ? Noob.youText : Noob.fg)
            Text(words)
                .font(.headline)
                .foregroundStyle(Noob.muted)
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// An agent's words, all of them: the first lines, the rest on a press.
struct Words: View {
    var text: String
    @State private var whole = false

    private var long: Bool { Cards.room(text) > 70 || text.split(separator: "\n").count > 3 }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(Words.marked(text))
                .font(.footnote)
                .foregroundStyle(Noob.muted)
                .lineLimit(whole || !long ? nil : 3)
                .fixedSize(horizontal: false, vertical: true)
            if long {
                Button { whole.toggle() } label: {
                    Text(whole ? L10n.t("Less", "收起") : L10n.t("More", "展开"))
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Noob.fg)
                        .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
                        .contentShape(Rectangle()) // inside the label: outside it, only the two characters take a press
                }
                .buttonStyle(.plain)
            }
        }
    }

    /// Bold, code and links as they are meant; a heading without its marks.
    static func marked(_ text: String) -> AttributedString {
        let plain = text.replacing(#/(?m)^#{1,6}\s+/#, with: "")
        return (try? AttributedString(markdown: plain, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(plain)
    }
}
