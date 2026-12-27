import { View } from "nsh";
import { quickChat, setQuickChat } from "./connect";
import { L } from "./i18n";
import { colors, H, Switch, T } from "./ui";

/** Only affects the conversation that opened this sheet, never task execution or other devices. */
export function ChatOptions(props: { url: string; box?: string }) {
  const title = () => L("Prefer speed", "优先速度");
  return <H gap={8} style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 10, paddingVertical: 9 }}>
    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
      <T t="subh" w={600}>{title()}</T>
      <T t="cap" c={colors.muted}>{L("One round of lookups in this chat. No web search.", "此对话最多查一轮资料，不搜网页。")}</T>
    </View>
    <Switch testID="chat-quick" label={title()} checked={quickChat(props.url, props.box)}
      onChange={(v) => setQuickChat(props.url, props.box, v)} />
  </H>;
}
