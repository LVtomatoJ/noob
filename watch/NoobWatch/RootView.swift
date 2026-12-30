import SwiftUI

struct RootView: View {
    @EnvironmentObject var store: WatchStore

    var body: some View {
        Group {
            if let screen = DemoLaunch.screen {
                screenshot(screen)
            } else if !store.session.ready {
                SignInView()
            } else {
                TabView {
                    DecisionsView()
                    TasksView()
                    ComposeView()
                }
            }
        }
        .overlay(alignment: .bottom) {
            if !store.flash.isEmpty {
                Text(store.flash)
                    .font(.caption2)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(.thinMaterial, in: Capsule())
                    .padding(.bottom, 4)
                    .onAppear {
                        DispatchQueue.main.asyncAfter(deadline: .now() + 1.6) { store.flash = "" }
                    }
            }
        }
    }

    @ViewBuilder
    private func screenshot(_ screen: String) -> some View {
        switch screen {
        case "decision":
            if let card = store.cards.first { DecisionDetail(card: card) } else { DecisionsView() }
        case "tasks": TasksView()
        case "task":
            if let id = store.status?.recent?.first(where: { $0.state == "failed" })?.id ?? store.status?.active.first?.id {
                TaskDetail(id: id)
            } else { TasksView() }
        case "compose": ComposeView()
        case "widget": WidgetPreview()
        default: DecisionsView()
        }
    }
}

struct SignInView: View {
    @EnvironmentObject var store: WatchStore

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                Text("Noob").font(.headline)
                Text(L10n.t("Open Noob on iPhone and sign in. This watch then uses that session.", "先在 iPhone 上打开 Noob 并登录，手表会用同一会话。"))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                Button(L10n.t("Try the demo", "试用演示")) {
                    store.session = DemoData.session
                    SessionStore.save(store.session)
                    Task { await store.refresh() }
                }
            }
            .padding(.horizontal, 4)
        }
    }
}

struct WidgetPreview: View {
    var body: some View {
        let snap = DemoData.snapshot()
        VStack(spacing: 8) {
            ComplicationRectangular(snapshot: snap)
            HStack {
                ComplicationCircular(snapshot: snap)
                ComplicationInline(snapshot: snap)
            }
        }
        .padding(4)
    }
}
