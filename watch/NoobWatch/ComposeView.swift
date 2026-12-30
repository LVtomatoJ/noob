import SwiftUI

struct ComposeView: View {
    @EnvironmentObject var store: WatchStore
    @State private var text = ""
    @State private var busy = false
    @State private var result = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(L10n.t("Dictate", "听写"))
                .font(.system(size: 28, weight: .semibold, design: .rounded))
            Text(L10n.t("Say what Noob should do.", "说出要 Noob 做的事。"))
                .font(.caption)
                .foregroundStyle(Noob.muted)
            TextField(L10n.t("Tap to speak", "点一下说话"), text: $text)
                .padding(.horizontal, 12)
                .frame(minHeight: 44)
                .background(Noob.field, in: Capsule())
                .overlay(Capsule().stroke(Noob.line, lineWidth: 1))
            PillButton(title: L10n.t("Send", "送出"), kind: .key) {
                Task {
                    busy = true
                    let ok = await store.send(text)
                    result = ok ? L10n.t("Sent", "已送出") : L10n.t("The message did not go through.", "消息没有送到。")
                    if ok { text = "" }
                    busy = false
                }
            }
            .disabled(busy)
            if !result.isEmpty {
                Text(result).font(.caption).foregroundStyle(Noob.muted)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 4)
        .padding(.top, 2)
    }
}
