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
        let snap = SessionStore.loadSnapshot()
        completion(Timeline(entries: [Glance(date: Date(), snapshot: snap)], policy: .after(Date().addingTimeInterval(30 * 60))))
    }
}

struct NoobWatchWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "NoobGlance", provider: GlanceProvider()) { entry in
            GlanceView(snapshot: entry.snapshot)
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
