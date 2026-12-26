// A plan and the steps taken to carry it out. Earlier runs keep their own steps, even if two plans read alike.
import { computed, signal, View } from "nsh";
import { cliName, type LogLine, type PlanItem, type TaskInfo, timeOf } from "../hub";
import { L } from "../i18n";
import { since } from "../parts";
import { alpha, Button, colors, corner, dense, Group, GroupHead, H, Icon, key, Ring, Row, RowLine, T, V, well } from "../ui";
import type { TaskModel } from "./task-model";

const progress = (plan: PlanItem[]) => {
  const n = plan.filter((x) => x.state === "done").length;
  return L(`${n} of ${plan.length} done`, `已完成 ${n}/${plan.length}`);
};
export function Track(props: { items: PlanItem[]; failed?: boolean }) {
  return (
    <View role="progressbar" accessibilityLabel={progress(props.items)} style={{ flexDirection: "row", gap: 5 }}>
      <Each of={props.items}>{(x) =>
        <View style={{ flex: 1, height: dense() ? 6 : 9, borderRadius: 5, ...(x().state === "done" ? key() : x().state === "active" ? { backgroundColor: props.failed ? colors.warn : alpha(colors.text, 0.32) } : well()) }} />
      }</Each>
    </View>
  );
}

function Mark(props: { state?: string; active: boolean; failed: boolean }) {
  const size = () => dense() ? 16 : 19;
  return (
    <If when={props.state === "done"} else={
      <If when={props.state === "active" && (props.active || props.failed)} else={<View style={{ width: size() - 5, height: size() - 5, borderRadius: 8, ...well() }} />}>
        <If when={props.active} else={<Icon name="warning" size={size()} tint={colors.warn} />}><Ring size={size()} /></If>
      </If>
    }><Icon name="check" size={size()} weight={2.5} tint={colors.muted} /></If>
  );
}

export function Plan(props: { m: TaskModel }) {
  const m = props.m, failed = () => m.state() === "failed";
  const title = () => failed() ? L("Where it stopped", "做到哪一步") : L("Plan", "计划");
  const at = (x: PlanItem) => x.state === "done" && x.at ? timeOf(x.at) : x.state !== "active" ? "" : failed() ? L("Stopped here", "停在这里") : m.active() ? L("Now", "现在") : "";
  const items = () => (
    <Each of={m.plan()}>{(x) =>
      <H gap={dense() ? 10 : 12} style={{ minHeight: dense() ? 30 : 46, paddingHorizontal: dense() ? 0 : 16, paddingVertical: 4 }}>
        <If when={!dense()}><RowLine inset={56} /></If>
        <View style={{ width: dense() ? 19 : 28, alignItems: "center" }}><Mark state={x().state} active={m.active()} failed={failed()} /></View>
        <T t="row" w={x().state === "active" ? 600 : 400} c={x().state === "todo" || dense() && x().state === "done" ? colors.muted : colors.text} style={{ flex: 1 }} select>{x().text}</T>
        <If when={at(x())}><T t="subh" c={colors.muted} num>{at(x())}</T></If>
      </H>
    }</Each>
  );
  return (
    <If when={dense()} else={<Group testID="task-plan" title={title()} trailing={failed() ? undefined : progress(m.plan())}>{items()}</Group>}>
      <V testID="task-plan" style={{ paddingHorizontal: 20, paddingVertical: 13 }}>
        <RowLine />
        <GroupHead title={title()} trailing={progress(m.plan())} />
        {items()}
      </V>
    </If>
  );
}

type Section = { id: string; title: string; lines: LogLine[] };
type Run = { index: number; groups: Section[] };
const stepCount = (n: number) => L(`${n} ${n === 1 ? "step" : "steps"}`, `${n} 步`);
function runs(t: TaskInfo): Run[] {
  const out: Run[] = [];
  for (const line of t.log ?? []) {
    const index = line.run ?? 0, title = line.item || L("Steps", "运行步骤");
    let run = out.at(-1);
    if (!run || run.index !== index) out.push(run = { index, groups: [] });
    let group = run.groups.at(-1);
    if (!group || title !== group.title) run.groups.push(group = { id: `${index}-${run.groups.length}`, title, lines: [] });
    group.lines.push(line);
  }
  return out;
}

/** One notch per logged step. Leave off the time scale when the labels would overlap. */
function Scale(props: { groups: Section[] }) {
  const start = (g: Section) => Date.parse(g.lines[0].at);
  const span = (g: Section) => Math.max(1, Date.parse(g.lines.at(-1)!.at) - start(g));
  return (
    <H gap={5}>
      <Each of={props.groups} key={(g) => g.id}>{(g) =>
        <V gap={5} style={{ flex: g().lines.length }}>
          <View style={{ ...well(), height: 44, paddingHorizontal: 9, justifyContent: "center", borderRadius: corner.item }}>
            <View style={{ height: 22 }}>
              <Each of={g().lines}>{(l) =>
                <View style={{ position: "absolute", left: `${100 * (Date.parse(l().at) - start(g())) / span(g())}%`, width: 3, height: 22, borderRadius: 2, ...key() }} />
              }</Each>
            </View>
          </View>
          <T t="cap" num lines={1} c={colors.muted}>{timeOf(g().lines[0].at)}</T>
        </V>
      }</Each>
    </H>
  );
}

function Line(props: { line: LogLine; stamp?: string }) {
  const open = signal(false), cmd = () => props.line.command ?? "";
  const long = () => cmd().length > 28 || cmd().includes("\n");
  return (
    <H gap={10} style={{ paddingHorizontal: 15, paddingVertical: 6, alignItems: "flex-start" }}>
      <View style={{ width: dense() ? 20 : 28, alignItems: "center", paddingTop: 8 }}>
        <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: colors.muted }} />
      </View>
      <V gap={2} style={{ flex: 1 }}>
        <If when={props.line.text !== cmd()}><T t="subh" select>{props.line.text}</T></If>
        <If when={cmd()}><T testID="log-command" t="foot" mono select lines={long() && !open() ? 1 : 0} c={colors.muted}>{cmd()}</T></If>
        <If when={long()}><View style={{ alignSelf: "flex-start" }}>
          <Button testID="log-expand" size={dense() ? "sm" : "md"} variant="ghost" label={open() ? L("Show less", "收起") : L("Show full command", "查看完整命令")} onPress={() => open.set(!open())} />
        </View></If>
      </V>
      <T t="foot" num c={colors.muted}>{props.stamp ?? timeOf(props.line.at)}</T>
    </H>
  );
}

export function TaskLog(props: { m: TaskModel }) {
  const m = props.m, task = () => m.task()!, groups = computed(() => runs(task()));
  const expanded = signal<Record<string, boolean>>({});
  const latest = (r: Run) => r === groups().at(-1) && (!task().runs?.length || r.index >= task().runs!.length - (m.active() ? 0 : 1));
  const plan = (r: Run, s: Section) => latest(r) ? m.plan().find((x) => x.text === s.title) : undefined;
  const open = (r: Run, s: Section) => expanded()[s.id] ?? (r === groups().at(-1) && s === r.groups.at(-1));
  const single = () => groups().length === 1 && groups()[0].index === 0;
  const scale = () => single() && groups()[0].groups.length <= 5 && groups()[0].groups.every((s) => s.lines.length * 6 >= m.steps());
  const time = () => task().started && (task().finished || m.active()) ? since(task().started, task().finished) : "";
  return (
    <V testID="task-log" gap={16}>
      <H gap={10} style={{ alignItems: "baseline" }}>
        <T t={dense() ? "title2" : "huge"} header num style={{ flex: 1 }}>{m.steps() ? stepCount(m.steps()) : L("Activity log", "运行记录")}</T>
        <If when={time()}><T t="subh" num c={colors.muted}>{m.active() ? L(`Running for ${time()}`, `已运行 ${time()}`) : time()}</T></If>
      </H>
      <If when={task().log_more}><T t="subh" c={colors.muted}>{L("Earlier steps are unavailable.", "更早的记录已不可用。")}</T></If>
      <If when={scale()}><Scale groups={groups()[0].groups} /></If>
      <Each of={groups()} key={(r) => r.index}>{(r) =>
        <Group title={single() ? undefined : L(`Run ${r().index + 1}`, `第 ${r().index + 1} 次`)} trailing={cliName(task().runs?.[r().index]?.cli ?? "")}>
          <Each of={r().groups} key={(s) => s.id}>{(s) =>
            <>
              <Row testID={`log-group-${s().id}`} title={s().title} w={600} lines={0} sub={stepCount(s().lines.length)}
                lead={<If when={plan(r(), s())} else={<Icon name="terminal" tint={colors.muted} size={17} />}>{(p) =>
                  <Mark state={p().state} failed={m.state() === "failed"} active={m.active()} />
                }</If>}
                end={<Icon name={open(r(), s()) ? "chevron-down" : "chevron"} size={16} tint={colors.muted} />}
                label={`${s().title} · ${stepCount(s().lines.length)} · ${open(r(), s()) ? L("Collapse", "收起") : L("Expand", "展开")}`}
                onPress={() => expanded.update((prev) => ({ ...prev, [s().id]: !open(r(), s()) }))} />
              <If when={open(r(), s())}><V style={{ paddingBottom: 8 }}><Each of={s().lines}>{(l) => <Line line={l()} />}</Each></V></If>
            </>
          }</Each>
          <If when={latest(r())}><Each of={m.plan().filter((p) => p.state === "todo" && !r().groups.some((s) => s.title === p.text))}>
            {(p) => <Row lead={<Mark active={false} failed={false} />} title={p().text} c={colors.muted} lines={0} />}
          </Each></If>
        </Group>
      }</Each>
      <If when={!groups().length && task().steps?.length}><Group><Each of={task().steps ?? []}>
        {(s) => <Line line={{ at: "", text: s().text }} stamp={[s().day, s().time].filter(Boolean).join(" ")} />}
      </Each></Group></If>
      <If when={!m.steps() && !task().log_more}><T c={colors.muted}>{L("No steps recorded yet.", "还没有运行记录。")}</T></If>
      <If when={m.active()}><Button icon="refresh" label={L("Refresh log", "刷新记录")} onPress={() => void m.read()} /></If>
    </V>
  );
}
