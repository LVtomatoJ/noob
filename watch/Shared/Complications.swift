import SwiftUI
import WidgetKit

struct ComplicationCircular: View {
    var snapshot: Snapshot
    var body: some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: 0) {
                Text("\(snapshot.pending)").font(.headline)
                Text(L10n.t("wait", "待答")).font(.caption2)
            }
        }
    }
}

struct ComplicationRectangular: View {
    var snapshot: Snapshot
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Noob").font(.caption2).foregroundStyle(.secondary)
            Text(snapshot.pending == 0 ? L10n.t("Nothing waiting", "没有待答") : L10n.t("\(snapshot.pending) waiting", "\(snapshot.pending) 件等你"))
                .font(.headline)
            Text(snapshot.running == 0 ? L10n.t("Idle", "空闲") : (snapshot.title.isEmpty ? L10n.t("\(snapshot.running) running", "\(snapshot.running) 件进行中") : snapshot.title))
                .font(.caption2)
                .lineLimit(1)
        }
    }
}

struct ComplicationInline: View {
    var snapshot: Snapshot
    var body: some View {
        Text(snapshot.pending == 0 ? L10n.t("Noob idle", "Noob 空闲") : L10n.t("Noob · \(snapshot.pending) waiting", "Noob · \(snapshot.pending) 件等你"))
    }
}
