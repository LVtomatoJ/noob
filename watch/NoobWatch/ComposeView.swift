import SwiftUI
import WatchKit

struct ComposeView: View {
    @EnvironmentObject var store: WatchStore
    @State private var text = ""
    @State private var id = WatchStore.newId()
    @State private var busy = false
    @State private var sent: Bool?

    /// How it went stands on the button: a line under it is off a 40mm screen.
    private var words: String {
        switch sent {
        case true?: L10n.t("Sent", "已送出")
        case false?: L10n.t("Not sent, try again", "没有送到，重试")
        case nil: L10n.t("Send", "送出")
        }
    }
    private var said: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                Text(L10n.t("Dictate", "听写"))
                    .font(.system(size: 28, weight: .semibold, design: .rounded))
                    .accessibilityAddTraits(.isHeader)
                TextField(L10n.t("Tap to speak", "点一下说话"), text: $text, axis: .vertical)
                    .onChange(of: text) { if !text.isEmpty { sent = nil } }
                PillButton(title: words, kind: .key) {
                    Task {
                        busy = true
                        let ok = await store.say(said, id: id)
                        if ok { (text, id) = ("", WatchStore.newId()) } // else the same message goes again
                        WKInterfaceDevice.current().play(ok ? .success : .failure)
                        (sent, busy) = (ok, false)
                    }
                }
                .disabled(busy || said.isEmpty)
            }
            .padding(.horizontal, 4)
        }
    }
}
