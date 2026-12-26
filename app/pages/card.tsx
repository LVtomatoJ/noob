// A thing that waits for the owner's answer: a decision, a menu, proposals, a sign-in.
import type { Desk } from "../desk";
import { L } from "../i18n";
import { Message } from "../message";
import { BarButton, colors, Screen, T } from "../ui";
import { asks } from "./today";

export function CardPage(props: { desk: Desk; id: string }) {
  const d = props.desk, e = () => d.card(props.id), w = () => d.waiting().find((x) => x.id === props.id);
  return (
    <Screen testID={`card-${props.id}`} title={props.id} heading={asks({ id: props.id, question: w()?.question, event: e() }).title}
      actions={<If when={w()?.task}><BarButton icon="layers" label={L("The task", "看任务")} onPress={() => d.open({ name: "task", id: w()!.task! })} /></If>}>
      <If when={e()} else={<T c={colors.muted}>{L("Loading…", "读取中…")}</T>}>
        {(x) => <Message hub={d.hub} event={x()} answered={d.answered} target={() => props.id} bare onAnswer={d.answer} onReply={() => d.replying.set(props.id)} />}
      </If>
    </Screen>
  );
}
