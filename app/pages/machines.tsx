// 执行节点: the machines Noob runs on, what each can do and still has in quota, and how work is spread over them.
import { signal, Text, View } from "nsh";
import type { JSX } from "nsh";
import { Input } from "nsh/base";
import type { Desk } from "../desk";
import { L } from "../i18n";
import { fieldHover, fieldLook, Head, Page, PrimaryBadge, Section, SetRow } from "../parts";
import { patches } from "../hub";
import { Badge, Button, colors, controlFont, fieldFocus, NumberField, size } from "../ui";

/** A stepper for one machine's task priority: higher takes tasks first, 0 is the default, negative only when others can't. */
function PriorityInput(props: { host: string; value: number; onChange: (value: number) => void }) {
  return (
    <NumberField
      testID={`priority-${props.host}`}
      accessibilityLabel={L(`Task priority of ${props.host}`, `${props.host} 的任务优先级`)}
      value={props.value}
      min={-10}
      max={10}
      onChange={(value) => { if (value >= -10 && value <= 10 && value !== props.value) props.onChange(value); }}
    />
  );
}
/** Machine priority rows: changes stay a local draft until Save sends them in one write (clicks never write). */
function HostPriorityRows(props: { hosts: { host: string; priority: number; primary?: boolean }[]; save: (patch: Record<string, unknown>) => Promise<void>; row: (host: string, index: number, input: JSX.Element, primary: boolean) => JSX.Element }) {
  const draft = signal<Record<string, number>>({});
  const busy = signal(false);
  const value = (h: { host: string; priority: number }) => draft()[h.host] ?? h.priority;
  const changed = () => Object.entries(draft()).filter(([host, v]) => props.hosts.find((h) => h.host === host)?.priority !== v);
  const commit = async () => {
    const table = Object.fromEntries(changed());
    if (!Object.keys(table).length || busy()) return;
    busy.set(true);
    try { await props.save({ fleet: { host_priority: table } }); draft.set({}); } finally { busy.set(false); }
  };
  return (
    <>
      <Each of={props.hosts}>
        {(h, i) => props.row(h().host, i(), (
          <PriorityInput host={h().host} value={value(h())} onChange={(v) => draft.update((d) => ({ ...d, [h().host]: v }))} />
        ), !!h().primary)}
      </Each>
      <If when={changed().length > 0}>
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, paddingHorizontal: 16, paddingVertical: 12 }}>
          <Button testID="priority-reset" label={L("Discard", "放弃")} variant="ghost" disabled={busy()} onPress={() => draft.set({})} />
          <Button testID="priority-save" label={L("Save", "保存")} variant="primary" disabled={busy()} onPress={commit} />
        </View>
      </If>
    </>
  );
}
type HostRow = { host: string; priority: number; primary?: boolean; tags?: string[]; caps?: string[] };
/** What a machine can do, as the scheduler sees it: its OS plus every tag it reported (detected or the owner's). */
const hostAbilities = (h: HostRow) => (h.caps ?? []).filter((c) => !/^(host|arch|cli):/.test(c)).map((c) => c.replace(/^os:/, ""));
const tagsText = (tags: string[] | undefined) => (tags ?? []).join(", ");
const tagsList = (text: string) => [...new Set(text.split(/[\s,]+/).map((t) => t.trim().toLowerCase()).filter(Boolean))];
/** Machine tags: what each machine can do (Android emulator, iOS simulator, Windows guest, benchmarks…). Tasks name a tag in
 *  `requires`, so the scheduler only sends Android work to a machine tagged android. Edits stay a draft until Save. */
function HostTagRows(props: { hosts: HostRow[]; save: (patch: Record<string, unknown>) => Promise<void> }) {
  const draft = signal<Record<string, string>>({});
  const busy = signal(false);
  const changed = () => Object.entries(draft()).filter(([host, v]) => tagsText(tagsList(v)) !== tagsText(props.hosts.find((h) => h.host === host)?.tags));
  const commit = async () => {
    const table = Object.fromEntries(changed().map(([h, v]) => [h, tagsList(v)]));
    if (!Object.keys(table).length || busy()) return;
    busy.set(true);
    try { await props.save({ fleet: { host_tags: table } }); draft.set({}); } finally { busy.set(false); }
  };
  return (
    <>
      <Each of={props.hosts}>
        {(h, i) => (
          <View testID={`tags-row-${h().host}`} style={{ gap: 8, paddingHorizontal: 14, paddingVertical: 11, borderTopWidth: i() === 0 ? 0 : 1, borderColor: colors.border }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <Text style={{ fontSize: 14.5, color: colors.text, marginRight: 4 }}>{h().host}</Text>
              <Each of={hostAbilities(h())}>{(t) => <Badge label={t()} variant="neutral" size="sm" />}</Each>
            </View>
            <Input
              autoComplete="off"
              testID={`tags-${h().host}`}
              accessibilityLabel={L(`Tags of ${h().host}`, `${h().host} 的标签`)}
              value={draft()[h().host] ?? tagsText(h().tags)}
              onChange={({ value }) => draft.update((d) => ({ ...d, [h().host]: value }))}
              placeholder={L("e.g. android, bench, windows-vm", "例如：android, bench, windows-vm")}
              class="placeholder:text-faint"
              hoverStyle={fieldHover()}
              focusStyle={fieldFocus()}
              style={{ ...fieldLook(), height: size.field, fontSize: controlFont }}
            />
          </View>
        )}
      </Each>
      <If when={changed().length > 0}>
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, paddingHorizontal: 16, paddingVertical: 12 }}>
          <Button testID="tags-reset" label={L("Discard", "放弃")} variant="ghost" disabled={busy()} onPress={() => draft.set({})} />
          <Button testID="tags-save" label={L("Save", "保存")} variant="primary" disabled={busy()} onPress={commit} />
        </View>
      </If>
    </>
  );
}
const TAGS_HINT = () => L(
  "Badges show what each machine reported (detected: android, ios, xcode, docker). Add tags it can't detect, comma-separated; tasks that require a tag only run on machines that have it. \"-tag\" hides a wrong detected one.",
  "标签是机器实际上报的能力（自动探测 android、ios、xcode、docker）。探测不到的能力在输入框里补，逗号分隔；要求某个标签的任务只派给有这个标签的机器。写 \"-标签\" 可去掉误判的探测结果。",
);
const PRIORITY_HINT = () => L(
  "Higher takes tasks first. While a higher machine is online, can run the task and isn't overloaded, others wait up to 10 minutes. 0 by default; a task's required or named machine still wins.",
  "数字大的机器先接任务：它在线、能跑这个任务且不忙时，其他机器最多等 10 分钟。默认 0；任务指定的机器或硬性要求仍然优先。",
);

/** A shared stepper for the per-machine parallel limit. */
function ParallelInput(props: { value: number; onChange: (value: number) => void }) {
  return (
    <NumberField
      testID="parallel"
      accessibilityLabel={L("Tasks each machine runs at once", "每台机器同时运行的任务数")}
      value={props.value}
      min={1}
      max={32}
      onChange={(value) => { if (value >= 1 && value <= 32 && value !== props.value) props.onChange(value); }}
    />
  );
}


export function MachinesPage(props: { desk: Desk }) {
  const d = props.desk;
  return <Page testID="machines" wide={d.wide()}><Head title={L("Machines", "执行节点")} /></Page>;
}
