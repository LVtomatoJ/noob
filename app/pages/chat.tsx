// 对话: the conversation with Noob.
import { Composer } from "../composer";
import { cardFor, Conversation } from "../conversation";
import type { Desk } from "../desk";
import { L } from "../i18n";
import { ModelPick } from "../model-pick";
import { BarButton, Screen } from "../ui";

export function ChatPage(props: { desk: Desk; at?: string }) {
  const d = props.desk;
  return (
    <Screen testID="chat" title={L("Chat", "对话")} head="small" actions={<BarButton testID="search" icon="search" label={L("Search", "搜索")} onPress={d.search} />}
      foot={<Composer desk={d} box="" commands tools={<ModelPick hub={d.hub} />} placeholder={L("Message Noob", "发消息给 Noob")}
        send={(text, files) => d.sender.send({ box: "", text, files, ref: d.boxes.of("").ref() ?? cardFor(text, files) })} />}
      fill={(under) => <Conversation desk={d} under={under} at={props.at} />} />
  );
}
