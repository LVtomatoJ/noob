// 对话: the conversation with Noob.
import { Composer } from "../composer";
import { cardFor, Conversation } from "../conversation";
import type { Desk } from "../desk";
import { L } from "../i18n";
import { ModelPick } from "../model-pick";
import { BarButton, Screen } from "../ui";

/** Today is a second entrance to this conversation, including its draft and reply target. */
export function ChatComposer(props: { desk: Desk; fromToday?: boolean }) {
  const d = props.desk;
  return (
    <Composer desk={d} box="" commands toChat={props.fromToday} placeholder={L("Message Noob", "发消息给 Noob")}
      tools={<ModelPick hub={d.hub} testID={props.fromToday ? "today-model" : "chat-model"} />}
      send={(text, files) => {
        d.sender.send({ box: "", text, files, ref: d.boxes.of("").ref() ?? cardFor(text, files) });
        if (props.fromToday) {
          d.workspace.anchors.delete(""); // open at the message just sent, even after reading older history
          d.openChat();
        }
      }} />
  );
}

export function ChatPage(props: { desk: Desk; at?: string }) {
  const d = props.desk;
  return (
    <Screen testID="chat" title={L("Chat", "对话")} head="small" actions={<BarButton testID="search" icon="search" label={L("Search", "搜索")} onPress={d.search} />}
      foot={<ChatComposer desk={d} />}
      fill={(under) => <Conversation desk={d} under={under} at={props.at} />} />
  );
}
