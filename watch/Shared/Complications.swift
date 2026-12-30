import SwiftUI
import WidgetKit

struct ComplicationCircular: View {
    var snapshot: Snapshot
    var body: some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: 1) {
                NoobMark(size: 14)
                Text("\(snapshot.pending)")
                    .font(.system(size: 16, weight: .semibold, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(snapshot.pending > 0 ? Noob.youText : Noob.fg)
            }
        }
    }
}

struct ComplicationRectangular: View {
    var snapshot: Snapshot
    var body: some View {
        HStack(alignment: .center, spacing: 8) {
            NoobMark(size: 22)
            VStack(alignment: .leading, spacing: 1) {
                if snapshot.pending == 0 {
                    Text(L10n.t("Nothing waits", "没有事等你")).font(.headline)
                } else {
                    HStack(alignment: .firstTextBaseline, spacing: 4) {
                        Text("\(snapshot.pending)")
                            .font(.system(size: 20, weight: .semibold, design: .rounded))
                            .monospacedDigit()
                            .foregroundStyle(Noob.youText)
                        Text(L10n.t("waiting", "件等你"))
                            .font(.caption2)
                            .foregroundStyle(Noob.muted)
                    }
                }
                Text(snapshot.running == 0 ? L10n.t("Idle", "空闲") : L10n.t("\(snapshot.running) running", "\(snapshot.running) 件在做"))
                    .font(.caption2)
                    .foregroundStyle(Noob.faint)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
        }
    }
}

struct ComplicationInline: View {
    var snapshot: Snapshot
    var body: some View {
        Text(snapshot.pending == 0 ? L10n.t("Noob · nothing waits", "Noob · 没有事等你") : L10n.t("Noob · \(snapshot.pending) waiting", "Noob · \(snapshot.pending) 件等你"))
    }
}
