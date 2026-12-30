import SwiftUI

@main
struct NoobWatchApp: App {
    @Environment(\.scenePhase) private var phase
    @StateObject private var store: WatchStore
    private let phone: PhoneLink?

    init() {
        let store = DemoLaunch.on ? WatchStore(session: DemoData.session) : WatchStore()
        _store = StateObject(wrappedValue: store)
        phone = DemoLaunch.on ? nil : PhoneLink(store)
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(store)
                .preferredColorScheme(.dark)
        }
        .onChange(of: phase, initial: true) { _, phase in
            if phase == .active { store.wake() } else { store.flush() }
        }
    }
}

/// `-demo -screen <name>` opens one screen with the demo's data (docs/watch.md).
enum DemoLaunch {
    static let on = ProcessInfo.processInfo.arguments.contains("-demo")
    static var screen: String? {
        let args = ProcessInfo.processInfo.arguments
        guard let i = args.firstIndex(of: "-screen"), args.indices.contains(i + 1) else { return nil }
        return args[i + 1]
    }
}
