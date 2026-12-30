import SwiftUI
import WatchKit

struct RootView: View {
    @EnvironmentObject var store: WatchStore

    var body: some View {
        NoobScreen {
            if let screen = DemoLaunch.screen {
                demo(screen)
            } else if !store.session.ready {
                SignInView()
            } else {
                // The pages are inside the stack: scrolled to its end, an open card must not turn to the next page.
                NavigationStack {
                    // The tasks come last: theirs is the longest list to scroll past.
                    TabView {
                        DecisionsView()
                        ComposeView()
                        TasksView()
                    }
                    .tabViewStyle(.verticalPage)
                    .navigationDestination(for: Card.self) { DecisionDetail(asked: $0) }
                    .navigationDestination(for: TaskInfo.self) { TaskDetail(listed: $0) }
                }
            }
        }
        .overlay(alignment: .bottom) {
            if let answer = store.last { AnswerNote(answer: answer) }
        }
    }

    @ViewBuilder
    private func demo(_ screen: String) -> some View {
        switch screen {
        case "decision": if let card = store.cards.first { DecisionDetail(asked: card) }
        case "tasks": TasksView()
        case "task": if let task = store.status?.recent.first(where: { $0.state == "failed" }) { TaskDetail(listed: task) }
        case "compose": ComposeView()
        case "widget": WidgetPreview()
        default: DecisionsView()
        }
    }
}

extension View {
    /// The rows of a page, always longer than the screen: the TabView takes a page that was short at first for one that
    /// does not scroll, and once it had grown a swipe turned to the next page instead of showing the rest.
    func page() -> some View {
        padding(.horizontal, 4).frame(minHeight: WKInterfaceDevice.current().screenBounds.height, alignment: .top)
    }
}

/// A page without rows: still reading, cut off, or nothing there.
struct Blank: View {
    @EnvironmentObject var store: WatchStore
    var words: String

    var body: some View {
        VStack(spacing: 10) {
            if store.note.isEmpty && store.status == nil {
                ProgressView().tint(Noob.muted)
            } else {
                NoobMark(size: 28)
                Text(store.note.isEmpty ? words : store.note)
                    .font(.headline)
                    .multilineTextAlignment(.center)
                if !store.note.isEmpty { again }
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 12)
    }

    private var again: some View {
        PillButton(title: L10n.t("Try again", "重试"), kind: .key) { Task { await store.refresh() } }
            .disabled(store.loading)
    }
}

/// Above rows that could not be read anew.
struct Stale: View {
    @EnvironmentObject var store: WatchStore

    var body: some View {
        if !store.note.isEmpty {
            Text(store.note).font(.footnote).foregroundStyle(Noob.warn)
        }
    }
}

struct SignInView: View {
    @EnvironmentObject var store: WatchStore

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                NoobMark(size: 28)
                Text(L10n.t("Sign in", "登录"))
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(Noob.youText)
                Text(store.note.isEmpty ? L10n.t("Open Noob on iPhone first.", "先在 iPhone 上打开 Noob。") : store.note)
                    .font(.footnote)
                    .foregroundStyle(Noob.muted)
                PillButton(title: L10n.t("Try the demo", "试用演示"), kind: .key) {
                    store.use(DemoData.session)
                    Task { await store.refresh() }
                }
            }
            .padding(.horizontal, 6)
        }
    }
}

struct WidgetPreview: View {
    var body: some View {
        let snap = DemoData.snapshot()
        VStack(spacing: 10) {
            ComplicationRectangular(snapshot: snap)
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .background(Noob.card, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Noob.line, lineWidth: 1))
            HStack(spacing: 10) {
                ComplicationCircular(snapshot: snap)
                    .frame(width: 56, height: 56)
                    .clipShape(Circle())
                ComplicationInline(snapshot: snap)
                    .font(.caption.weight(.semibold))
            }
        }
        .padding(.horizontal, 4)
    }
}
