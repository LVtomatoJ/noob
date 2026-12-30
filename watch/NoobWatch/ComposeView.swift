import SwiftUI

struct ComposeView: View {
    @EnvironmentObject var store: WatchStore
    @State private var text = ""
    @State private var busy = false
    @State private var result = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                Text(L10n.t("New task", "新任务")).font(.headline)
                TextField(L10n.t("What should Noob do?", "要 Noob 做什么？"), text: $text)
                Button(L10n.t("Send", "送出")) {
                    Task {
                        busy = true
                        let ok = await store.send(text)
                        result = ok ? L10n.t("Sent", "已送出") : L10n.t("The message did not go through.", "消息没有送到。")
                        if ok { text = "" }
                        busy = false
                    }
                }
                .disabled(busy || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                if !result.isEmpty { Text(result).font(.footnote) }
            }
        }
        .navigationTitle(L10n.t("Ask", "交代"))
    }
}
