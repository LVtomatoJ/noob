// Settings edits stay open until the server accepts them, including when submitted with Return.
import { signal, View, type JSX } from "nsh";
import { L } from "../i18n";
import { Button, colors, H, Panel, showAlert, T, touch } from "../ui";
import type { Settings } from "./store";

export function Editor(props: {
  settings: Settings; id: string; open: boolean; title: string; sub?: string; note: string; ready: boolean;
  action: string; actionID?: string; confirm?: string; busy?: boolean;
  close: () => void; save: () => Promise<boolean>; remove?: { question: string; detail?: string; run: () => Promise<boolean> };
  children: (submit: () => void) => JSX.Element;
}) {
  const pending = signal(false);
  const busy = () => pending() || !!props.busy || !!props.settings.saving();
  const run = async (deleting = false) => {
    const remove = deleting ? props.remove : undefined;
    if (!props.open || busy() || (deleting ? !remove : !props.ready)) return;
    pending.set(true);
    try {
      const question = remove?.question ?? props.confirm;
      if (question) {
        const res = await showAlert({ title: question, description: remove?.detail, actions: [
          { id: "cancel", label: L("Cancel", "取消"), role: "cancel" },
          { id: "ok", label: remove ? L("Delete", "删除") : props.action, role: "destructive" },
        ] });
        if (res.action !== "ok") return;
      }
      if (await (remove ? remove.run() : props.save())) props.close();
    } finally {
      pending.set(false);
    }
  };
  const close = () => { if (!pending() && !props.busy) props.close(); };
  const submit = () => void run();
  return (
    <Panel fields testID={`${props.id}-editor`} open={props.open} title={props.title} sub={props.sub} onClose={close}
      foot={<View style={{ gap: 8 }}>
        <If when={props.note}><T t="subh" c={colors.warn} testID={`${props.id}-note`}>{props.note}</T></If>
        <H gap={8}>
          <If when={props.remove}><Button testID={`${props.id}-delete`} label={L("Delete", "删除")} variant="ghost" disabled={busy()} onPress={() => void run(true)} /></If>
          <View style={{ flex: 1 }} />
          <Button testID={`${props.id}-cancel`} label={L("Cancel", "取消")} variant="ghost" disabled={pending() || props.busy} onPress={close} />
          <Button testID={props.actionID ?? `${props.id}-save`} label={props.action} variant="primary" grow={touch} disabled={!props.ready || busy()} onPress={submit} />
        </H>
      </View>}>
      {props.children(submit)}
    </Panel>
  );
}
