import SwiftUI
import WidgetKit

struct Glance: TimelineEntry {
    var date: Date
    var snapshot: Snapshot
}

struct GlanceProvider: TimelineProvider {
    func placeholder(in context: Context) -> Glance { Glance(date: Date(), snapshot: DemoData.snapshot()) }
    func getSnapshot(in context: Context, completion: @escaping (Glance) -> Void) {
        completion(Glance(date: Date(), snapshot: context.isPreview ? DemoData.snapshot() : SessionStore.loadSnapshot()))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Glance>) -> Void) {
        Task {
            let snapshot = await latest()
            completion(Timeline(entries: [Glance(date: Date(), snapshot: snapshot)], policy: .after(Date().addingTimeInterval(30 * 60))))
        }
    }

    /// One request each half hour, 48 a day, and no row written (docs/watch.md). Right after the app has read, its count is taken.
    private func latest() async -> Snapshot {
        let kept = SessionStore.loadSnapshot(), session = SessionStore.load()
        guard session.ready, Date().timeIntervalSince(kept.at) > 5 * 60,
              let status = try? await HubClient(session: session).status() else { return kept }
        let now = Snapshot(pending: status.decisions.filter(\.waits).count, running: status.active.count, at: Date())
        SessionStore.saveSnapshot(now)
        return now
    }
}

struct NoobWatchWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "NoobGlance", provider: GlanceProvider()) { entry in
            GlanceView(snapshot: entry.snapshot)
                .containerBackground(.clear, for: .widget)
        }
        .configurationDisplayName("Noob")
        .description(L10n.t("Pending decisions and running tasks.", "待决定的事和进行中的任务。"))
        .supportedFamilies([.accessoryCircular, .accessoryRectangular, .accessoryInline, .accessoryCorner])
    }
}

struct GlanceView: View {
    @Environment(\.widgetFamily) var family
    var snapshot: Snapshot

    var body: some View {
        switch family {
        case .accessoryCircular: ComplicationCircular(snapshot: snapshot)
        case .accessoryInline: ComplicationInline(snapshot: snapshot)
        case .accessoryCorner: ComplicationCircular(snapshot: snapshot)
        default: ComplicationRectangular(snapshot: snapshot)
        }
    }
}

@main
struct NoobWatchWidgetBundle: WidgetBundle {
    var body: some Widget { NoobWatchWidget() }
}
