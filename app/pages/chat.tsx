// 对话: the conversation with Noob.
import { Composer } from "../composer";
import { Conversation, conversationNow } from "../conversation";
import type { Desk } from "../desk";
import { choicesOf, type HubEvent } from "../hub";
import { L } from "../i18n";
import { BarButton, Screen } from "../ui";

/** Words that are nothing but an answer the card offers: "B", or for a list "1, 3", "all", "都不要". */
const chosen = (e: HubEvent, text: string) => choicesOf(e).some((c) => c.toLowerCase() === text.toLowerCase())
  || ((e.kind === "menu" || e.kind === "proposals") && /^(\d+(\s*[,，]\s*\d+)*|all|none|全部|都不要)$/i.test(text));

export function ChatPage(props: { desk: Desk; at?: string }) {
  const d = props.desk;
  return (
    <Screen testID="chat" title={L("Chat", "对话")} head="small" actions={<BarButton testID="search" icon="search" label={L("Search", "搜索")} onPress={d.search} />}
      foot={<Composer desk={d} box="" commands placeholder={L("Message Noob", "发消息给 Noob")}
        send={(text, files) => {
          const card = conversationNow()?.pending();
          d.sender.send({ box: "", text, files, ref: d.boxes.of("").ref() ?? (card && !files.length && chosen(card, text) ? card.ref : undefined) });
        }} />}
      fill={(under) => <Conversation desk={d} under={under} at={props.at} />} />
  );
}
