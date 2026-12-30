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
    var title: String
    var kind: Kind = .raised
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.body.weight(.semibold))
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity, minHeight: 44)
                .foregroundStyle(kind == .raised ? Noob.fg : (kind == .you ? Color.white : Noob.ink))
                .background(fill, in: Capsule())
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
