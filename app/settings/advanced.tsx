// These are fleet defaults. The daemon, not the app, resolves machine overrides and live pressure.
import { computed, signal } from "nsh";
import type { Desk } from "../desk";
import { executionFields, executionProblem, executionSettings, normalSlots, type Section } from "../execution";
import { L } from "../i18n";
import { Button, colors, Group, H, Input, NumberField, Row, Segmented, Switch, T, V } from "../ui";
import { NotRead } from "./parts";

type Draft = Partial<Record<Section, Record<string, unknown>>>;
type Pane = "resources" | "timing" | "idle";
type FieldId = { [G in Section]: `${G}.${keyof typeof executionFields[G] & string}` }[Section];

function problemText(problem?: string) {
  switch (problem) {
    case undefined: return "";
    case "load_mid must be below load_high": return L("The half-load threshold must be below the high-load threshold.", "减半阈值要低于高负载阈值。");
    case "checkpoint_minutes must leave five minutes for work": return L("Leave at least 5 minutes for work or turn off recovery time.", "请给任务留出至少 5 分钟，或将恢复预留设为 0。");
    case "invalid idle.quiet_hours": return L("Enter two different times in 24-hour format, e.g. 23:30 and 08:30.", "请输入两个不同的 24 小时时间，例如 23:30 和 08:30。");
    default: return L("Check the edited numbers and their limits.", "请检查改动的数字是否在允许范围内。");
  }
}

/** One save for dependent thresholds, even when edited in either order. Do not write back untouched defaults. */
export function advancedForm(d: Desk) {
  const settings = d.settings, pane = signal<Pane>("resources");
  const draft = signal<Draft>({}), saving = signal(false);
  const base = () => settings.view()?.effective.execution;
  const values = computed(() => executionSettings(draft(), base()));
  const problem = () => problemText(executionProblem(draft(), base()));
  const dirty = () => Object.keys(draft()).length > 0;
  function set(group: Section, field: string, value: unknown) {
    if (saving()) return;
    const next = { ...draft() }, row = { ...next[group] };
    if ((base()?.[group] as Record<string, unknown> | undefined)?.[field] === value) delete row[field];
    else row[field] = value;
    if (Object.keys(row).length) next[group] = row;
    else delete next[group];
    draft.set(next);
  }
  const discard = () => { draft.set({}); settings.error.set(""); };
  const save = async () => {
    if (!base() || saving() || !dirty() || problem()) return;
    saving.set(true);
    await settings.save(draft());
    if (!settings.error()) draft.set({});
    saving.set(false);
  };
  return { pane, values, problem, dirty, saving, set, save, discard };
}
type Form = ReturnType<typeof advancedForm>;

export function AdvancedActions(props: { form: Form }) {
  const f = props.form;
  return <V gap={8}>
    <If when={f.problem()}><T t="subh" c={colors.warn} testID="advanced-error">{f.problem()}</T></If>
    <H gap={8} style={{ justifyContent: "flex-end" }}>
      <Button label={L("Discard changes", "放弃改动")} variant="ghost" disabled={f.saving()} testID="advanced-discard" onPress={f.discard} />
      <Button label={L("Save changes", "保存改动")} variant="primary" disabled={!!f.problem()} loading={f.saving()} testID="advanced-save" onPress={f.save} />
    </H>
  </V>;
}

function Setting(props: { form: Form; field: FieldId; title: string; unit?: string; note?: string; step?: number }) {
  const f = props.form, [section, field] = props.field.split(".") as [Section, string];
  const [initial, min, max] = (executionFields[section] as Record<string, readonly [number | null, number, number]>)[field];
  const scale = max <= 1 ? 100 : 1; // a CPU fraction in config, percentage points in the app
  const value = () => (f.values()[section] as Record<string, unknown>)[field] as number | null;
  return <Row title={props.title} sub={props.note} lines={0} subLines={0} end={
    <H gap={6}>
      <NumberField testID={`${section}-${field}`} accessibilityLabel={props.unit && !props.title.endsWith(props.unit) ? `${props.title} ${props.unit}` : props.title}
        value={Math.round((value() ?? initial ?? 0) * scale)} min={Math.round(min * scale)} max={Math.round(max * scale)} step={props.step}
        disabled={f.saving()} onChange={(n) => f.set(section, field, n / scale)} />
      <If when={props.unit}><T t="subh" c={colors.muted}>{props.unit}</T></If>
    </H>
  } />;
}

const minutes = () => L("min", "分钟");
function Resources(props: { form: Form; desk: Desk }) {
  const f = props.form, r = () => f.values().resources;
  const global = () => props.desk.settings.view()?.effective.max_parallel;
  const estimates = () => (props.desk.hub.status()?.hosts ?? []).flatMap((h) => {
    const s = h.stats;
    if (!s?.cores) return [];
    const n = normalSlots({ cores: s.cores, memTotalGB: s.memTotalGB }, null, r());
    return [L(`${h.host} ${n}`, `${h.host} ${n} 件`)];
  });
  const note = () => global() == null
    ? L("Each machine uses the smaller of the two estimates, rounded down, with the minimum below.", "CPU 和内存分别估算，取较小值向下取整，再应用保底值。")
    : L(`The fleet default is fixed at ${global()}. Only machines set to automatic use these estimates.`, `全局固定为 ${global()} 件。以下估算只用于选择自动的机器。`);
  return <>
    <Group title={L("Automatic concurrency", "自动并发")} foot={note()}>
      <Setting form={f} field="resources.cores_per_agent" title={L("CPU per task", "每件估算核数")} unit={L("cores", "核")} />
      <Setting form={f} field="resources.mem_per_agent_gb" title={L("Memory per task", "每件估算内存")} unit="GB" />
      <Setting form={f} field="resources.min_parallel" title={L("Minimum slots", "并发保底")} unit={L("slots", "件")} note={L("Choose 1 for small machines", "小内存机器可设为 1")} />
      <If when={estimates().length}>
        <Row testID="slot-preview" title={L("Estimated limits in auto mode", "自动模式试算")} lines={0}
          sub={estimates().slice(0, 3).join(" · ") + (estimates().length > 3 ? L(` and ${estimates().length - 3} more`, " 等") : "")} subLines={0} />
      </If>
    </Group>
    <Group title={L("Resource limits", "负载保护")} foot={L("Applies to fixed limits too. A busy CPU reduces new work. Low memory or disk space stops new tasks until the machine recovers.", "固定并发也受保护。高负载时不再加任务，空闲机器仍可启动一件。内存或磁盘低于下限时暂停接单。")}>
      <Setting form={f} field="resources.load_mid" title={L("Halve slots above CPU usage", "并发减半的 CPU 阈值")} unit="%" step={5} />
      <Setting form={f} field="resources.load_high" title={L("High CPU load", "CPU 高负载阈值")} unit="%" step={5} />
      <Setting form={f} field="resources.mem_min_pct" title={L("Minimum free memory", "可用内存下限")} unit="%" />
      <Setting form={f} field="resources.disk_hard_min_gb" title={L("Minimum free disk", "可用磁盘下限")} unit="GB" />
    </Group>
    <Group title={L("Heavy tasks", "重任务")} foot={L(`After this wait, the extra memory and task-count checks relax. CPU load must still be below ${Math.round(r().heavy_max_load * 100)}%.`, `等待期满后放宽额外的内存和在跑数量要求，CPU 负载仍需低于 ${Math.round(r().heavy_max_load * 100)}%。`)}>
      <Setting form={f} field="resources.heavy_max_load" title={L("Start below CPU load", "CPU 低于此值才启动")} unit="%" step={5} />
      <Setting form={f} field="resources.heavy_wait_minutes" title={L("Wait for headroom", "等待放宽条件")} unit={minutes()} step={5} />
    </Group>
    <Group title={L("Disk cleanup", "磁盘清理")} foot={L("Below either limit, the machine cleans up caches and temporary files under its existing rules. The folders are set locally.", "剩余空间低于任一阈值时，按已有规则清理缓存和临时文件。清理目录仍由本机指定。")}>
      <Setting form={f} field="resources.disk_min_gb" title={L("Free space", "剩余空间")} unit="GB" step={5} />
      <Setting form={f} field="resources.disk_min_pct" title={L("Free percentage", "剩余占比")} unit="%" />
    </Group>
  </>;
}

function Timing(props: { form: Form }) {
  const f = props.form, c = () => f.values().clis, router = () => f.values().router;
  const reserve = () => c().timeout_minutes >= 30 ? 10 : 0;
  return <>
    <Group title={L("Task timeouts", "任务超时")} foot={L("Recovery time comes out of the task limit. Use 0 to turn it off.", "恢复时间从任务总时限里预留，设为 0 则不预留。")}>
      <Setting form={f} field="clis.timeout_minutes" title={L("Time per attempt", "单次运行时限")} unit={minutes()} step={5} />
      <Setting form={f} field="clis.stall_minutes" title={L("Stop after no output", "无输出多久算卡住")} unit={minutes()} />
      <Row title={L("Automatic recovery time", "自动预留恢复时间")} lines={0} sub={c().checkpoint_minutes == null ? L(`${reserve()} min at this time limit`, `按当前时限预留 ${reserve()} 分钟`) : undefined}
        end={<Switch testID="auto-checkpoint" label={L("Automatic recovery time", "自动预留恢复时间")} checked={c().checkpoint_minutes == null} disabled={f.saving()}
          onChange={(v) => f.set("clis", "checkpoint_minutes", v ? null : reserve())} />} />
      <If when={c().checkpoint_minutes != null}><Setting form={f} field="clis.checkpoint_minutes" title={L("Recovery time", "预留时间")} unit={minutes()} /></If>
    </Group>
    <Group title={L("Dispatch and retries", "调度与重试")} foot={L("A full or paused machine never holds up the queue. A task pinned to one machine always waits for it.", "机器满位或暂停接单时，其他机器可直接接手。指定机器的任务仍等该机器。")}>
      <Setting form={f} field="fleet.max_attempts" title={L("Attempts per task", "最多尝试")} note={L("Includes the first run", "含第一次运行")} unit={L("runs", "次")} />
      <Setting form={f} field="fleet.prefer_wait_minutes" title={L("Wait for a preferred machine", "等优先机器")} unit={minutes()} />
      <Setting form={f} field="fleet.plan_wait_minutes" title={L("Wait for a plan", "等任务规划")} unit={minutes()} />
    </Group>
    <Group title={L("Model timeouts", "模型超时")}>
      <Row title={L("Adaptive chat timeout", "自动调整对话超时")} lines={0} subLines={0} sub={L("45 s normally, 180 s for longer reasoning", "通常 45 秒，长推理 180 秒")}
        end={<Switch testID="auto-router" label={L("Adaptive chat timeout", "自动调整对话超时")} checked={router().timeout_seconds == null} disabled={f.saving()}
          onChange={(v) => f.set("router", "timeout_seconds", v ? null : 45)} />} />
      <If when={router().timeout_seconds != null}><Setting form={f} field="router.timeout_seconds" title={L("Chat and planning", "对话与规划")} unit={L("sec", "秒")} step={5} /></If>
      <Setting form={f} field="judge.timeout_minutes" title={L("Decision review", "决策审核")} unit={minutes()} />
    </Group>
  </>;
}

function Idle(props: { form: Form; desk: Desk }) {
  const f = props.form, idle = () => f.values().idle;
  const hours = () => idle().quiet_hours.split("-");
  const change = (start: string, end: string) => f.set("idle", "quiet_hours", start + "-" + end);
  const tz = () => props.desk.settings.view()?.effective.tz ?? L("primary time", "主控机时间");
  const mode = () => idle().explore ? L("Find and start work", "空闲时自主找任务") : L("Suggest next steps", "空闲时建议下一步");
  return <>
    <Group title={L("When the queue is empty", "队列空闲时")} foot={idle().explore
        ? L("The primary is configured to start follow-up tasks on its own. Changing this switch keeps that behavior.", "主控机已配置自主探索。开启后会自行派生任务。")
        : L("Noob sends suggestions for you to choose from. Scheduled automations keep running when this is off.", "Noob 会发来建议供你选择。关闭后，定时自动化照常运行。")}>
      <Row title={mode()} lines={0} end={<Switch testID="idle-enabled" label={mode()} checked={idle().enabled} disabled={f.saving()} onChange={(v) => f.set("idle", "enabled", v)} />} />
      <If when={idle().enabled}>
        <Setting form={f} field="idle.after_minutes" title={L("Idle for", "空闲多久后触发")} unit={minutes()} step={5} />
        <Setting form={f} field="idle.cooldown_minutes" title={L("Cooldown", "冷却时间")} unit={minutes()} step={15} />
        <Setting form={f} field="idle.max_open_cards" title={L("Pause at open cards", "待决策达到几张时暂停")} note={L("0 means no limit", "0 表示不限")} unit={L("cards", "张")} />
      </If>
    </Group>
    <If when={idle().enabled}>
      <Group title={L("Quiet hours", "静默时段")} foot={L(`Uses ${tz()}. Only idle activity pauses. Tasks and notification preferences stay as they are.`, `按主控机时区（${tz()}）计算。只暂停空闲行为，任务和通知设置不受影响。`)}>
        <Row title={L("Pause at these times", "定时暂停")} end={<Switch checked={!!idle().quiet_hours} testID="idle-quiet" label={L("Pause at these times", "定时暂停")}
          disabled={f.saving()} onChange={(v) => f.set("idle", "quiet_hours", v ? "23:30-08:30" : "")} />} />
        <If when={idle().quiet_hours}>
          <Row title={L("From", "从")} end={<Input autoComplete="off" testID="idle-start" accessibilityLabel={L("Start time", "开始时间")} style={{ width: 112 }} value={hours()[0] ?? ""} placeholder="23:30" readonly={f.saving()}
            onChange={(v) => change(v, hours()[1] ?? "")} />} />
          <Row title={L("Until", "到")} end={<Input autoComplete="off" testID="idle-end" accessibilityLabel={L("End time", "结束时间")} style={{ width: 112 }} value={hours()[1] ?? ""} placeholder="08:30" readonly={f.saving()}
            onChange={(v) => change(hours()[0] ?? "", v)} />} />
        </If>
      </Group>
    </If>
  </>;
}

export function AdvancedSettings(props: { desk: Desk; form: Form }) {
  const f = props.form, st = props.desk.settings;
  return <If when={st.view()} else={<NotRead settings={st} />}>
    <If when={st.view()?.effective.execution} else={<T c={colors.muted}>{L("Update the primary to use advanced settings.", "更新主控机后可以使用高级设置。")}</T>}>
      <Segmented fill label={L("Advanced settings", "高级设置")} value={f.pane()} onChange={f.pane.set} options={[
        { value: "resources", label: L("Resources", "资源"), testID: "advanced-resources" },
        { value: "timing", label: L("Timing", "超时与重试"), testID: "advanced-timing" },
        { value: "idle", label: L("Idle", "空闲行为"), testID: "advanced-idle" },
      ]} />
      <If when={f.pane() === "resources"}><Resources desk={props.desk} form={f} /></If>
      <If when={f.pane() === "timing"}><Timing form={f} /></If>
      <If when={f.pane() === "idle"}><Idle desk={props.desk} form={f} /></If>
    </If>
  </If>;
}
