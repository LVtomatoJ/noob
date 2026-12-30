import SwiftUI

struct RootView: View {
    @EnvironmentObject var store: WatchStore

    var body: some View {
        NoobScreen {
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
                    .tabViewStyle(.verticalPage)
                }
            }
        }
        .overlay(alignment: .bottom) {
            if !store.flash.isEmpty {
                Text(store.flash)
                    .font(.caption2.weight(.medium))
                    .foregroundStyle(Noob.fg)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5)
                    .background(Noob.raised, in: Capsule())
                    .padding(.bottom, 2)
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
        VStack(alignment: .leading, spacing: 12) {
            NoobMark(size: 28)
            Text(L10n.t("Sign in", "登录"))
                .font(.title3.weight(.semibold))
                .foregroundStyle(Noob.youText)
            Text(L10n.t("Open Noob on iPhone first.", "先在 iPhone 上打开 Noob。"))
                .font(.footnote)
                .foregroundStyle(Noob.muted)
            Spacer(minLength: 0)
            PillButton(title: L10n.t("Try the demo", "试用演示"), kind: .key) {
                store.session = DemoData.session
                SessionStore.save(store.session)
                Task { await store.refresh() }
            }
        }
        .padding(.horizontal, 6)
        .padding(.top, 4)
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
                ComplicationInline(snapshot: snap)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Noob.fg)
            }
        }
        .padding(.horizontal, 4)
    }
}
