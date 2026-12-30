import SwiftUI
import WatchKit

struct ComposeView: View {
    @EnvironmentObject var store: WatchStore
    @State private var text = ""
    @State private var id = WatchStore.newId()
    @State private var busy = false
    @State private var sent: Bool?

    private var said: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                Text(L10n.t("Dictate", "听写"))
                    .font(.system(size: 28, weight: .semibold, design: .rounded))
                    .accessibilityAddTraits(.isHeader)
                TextField(L10n.t("Tap to speak", "点一下说话"), text: $text, axis: .vertical)
                    .onChange(of: text) { if !text.isEmpty { sent = nil } }
                PillButton(title: L10n.t("Send", "送出"), kind: .key) {
                    Task {
                        busy = true
                        let ok = await store.say(said, id: id)
                        if ok { (text, id) = ("", WatchStore.newId()) } // else the same message goes again
                        WKInterfaceDevice.current().play(ok ? .success : .failure)
                        (sent, busy) = (ok, false)
                    }
                }
                .disabled(busy || said.isEmpty)
                if let sent {
                    Text(sent ? L10n.t("Sent", "已送出") : L10n.t("The message did not go through.", "消息没有送到。"))
                        .font(.footnote)
                        .foregroundStyle(sent ? Noob.muted : Noob.warn)
                }
            }
            .padding(.horizontal, 4)
        }
    }
}
