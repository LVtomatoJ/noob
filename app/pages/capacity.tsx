// Assignment controls shared by machine cards, the phone's assignment sheet and the machine page.
import { signal } from "nsh";
import type { Desk } from "../desk";
import { MAX_PARALLEL, normalSlots, parallelFor, type HostLimit } from "../execution";
import { patches, type HostInfo } from "../hub";
import { L } from "../i18n";
import { Dropdown } from "../parts";
import { Button, colors, dense, Group, H, NumberField, Row, RowLine, Segmented, T, V } from "../ui";

const fixed = (n: number) => L(`Fixed at ${n}`, `固定 ${n} 件`);
const auto = () => L("Automatic", "自动估算");
export const changeHint = () => L("Running tasks finish normally. Local settings take precedence.", "调整并发或暂停接单不影响正在做的任务。本机配置优先。");
const paused = () => L("Paused", "暂停接单");
const nameOf = (n: number | null) => n == null ? auto() : n === 0 ? paused() : fixed(n);
const mode = (n: HostLimit) => n == null ? "follow" : n === "auto" ? "auto" : n === 0 ? "pause" : "fixed";
const bound = (n: number) => Math.min(MAX_PARALLEL, Math.max(1, n));

export function capacityReason(h: HostInfo): string {
  switch (h.capacity?.reason) {
    case "memory": return L("Low memory", "可用内存不足");
    case "disk": return L("Low disk space", "磁盘空间不足");
    case "cpu": return L("Limited by CPU load", "CPU 负载较高，已降并发");
    case "account": return L("No available account", "没有可用账号");
    case "exclusive": return L("Exclusive task running", "独占任务运行中");
    case "bench": return L("Benchmark in progress", "正在测量性能");
    case "draining": return L("Waiting to restart", "等待重启");
    case "paused": return paused();
    case "full": return L("At capacity", "已满");
    default: return "";
  }
}

/** Switching from automatic to a single fixed number can affect very different machines. Preview it before applying. */
export function GlobalCapacity(props: { desk: Desk }) {
  const st = props.desk.settings;
  const value = () => st.view()?.effective.max_parallel;
  const resources = () => st.view()?.effective.execution?.resources;
  const label = () => L("Tasks per machine", "每台同时做几件");
  const remembered = signal(bound(value() || 2)), setting = signal(false);
  const number = () => setting() ? remembered() : value();
  const choose = (key: string) => {
    if (key === "fixed") { setting.set(true); return; }
    setting.set(false);
    if (value() != null) { remembered.set(bound(value() || 2)); void st.save(patches.maxParallel(null)); }
  };
  const change = (n: number) => {
    if (bound(n) !== n || n === number()) return;
    if (setting()) remembered.set(n);
    else void st.save(patches.maxParallel(n));
  };
  const apply = async () => {
    await st.save(patches.maxParallel(remembered()));
    if (!st.error()) setting.set(false);
  };
  return (
    <If when={resources()} else={
      <Row title={label()} lines={0} subLines={0}
        sub={value() == null ? L("Not set: each machine uses its CPU and memory.", "还没设置，各机器按 CPU 和内存估算。") : undefined}
        end={<NumberField testID="parallel" accessibilityLabel={label()} value={value() ?? 2} min={1} max={MAX_PARALLEL} onChange={change} />} />
    }>
      <Row title={L("Fleet default", "全局并发")} lines={0} end={
        <V style={{ width: dense() ? 132 : 150 }}>
          <Segmented fill label={L("Fleet concurrency", "全局并发")} value={number() == null ? "auto" : "fixed"} onChange={choose} options={[
            { value: "auto", label: L("Auto", "自动"), testID: "parallel-auto" },
            { value: "fixed", label: L("Fixed", "固定"), testID: "parallel-fixed" },
          ]} />
        </V>
      } />
      <If when={number() != null} else={
        <T t="subh" c={colors.muted} style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
          {L(`Each machine uses its CPU and memory, starting at ${resources()?.min_parallel}.`, `各机按 CPU 和内存估算，常规上限至少 ${resources()?.min_parallel} 件。`)}
        </T>
      }>
        <Row title={L("Limit per machine", "每台上限")} lines={0} end={<NumberField testID="parallel" accessibilityLabel={label()} value={number()!} min={1} max={MAX_PARALLEL} onChange={change} />} />
        <If when={setting()}><H gap={8} style={{ paddingHorizontal: 14, paddingBottom: 12 }}>
          <T t="subh" c={colors.muted} style={{ flex: 1 }}>{L("Applies to machines using the fleet default.", "只影响跟随全局的机器。")}</T>
          <Button testID="parallel-apply" label={L("Apply", "应用")} disabled={!!st.saving()} onPress={apply} />
        </H></If>
      </If>
    </If>
  );
}

export function MachineCapacity(props: { desk: Desk; name: string; h?: HostInfo; row?: boolean; one?: boolean }) {
  const st = props.desk.settings, effective = () => st.view()?.effective;
  const name = () => props.name, id = () => `capacity-${name()}`;
  const data = () => effective()?.execution;
  const own = (): HostLimit => data()?.fleet.host_parallel[name()] ?? null;
  const current = () => props.h?.capacity;
  const global = () => effective()?.max_parallel ?? null;
  const next = () => parallelFor(name(), global(), data()?.fleet.host_parallel);
  const local = () => current()?.source === "local";
  const legacy = () => props.h && !current();
  const pending = () => current() && !local() && (current()!.source !== next().source || current()!.limit !== next().limit);
  const estimate = () => {
    const s = props.h?.stats;
    return s?.cores ? normalSlots({ cores: s.cores, memTotalGB: Number(s.memTotalGB) }, null, data()?.resources) : undefined;
  };
  const seed = () => bound(props.h?.slots || global() || estimate() || 2);
  const title = () => props.one ? L("Assignment", "接单方式") : props.row ? name() : L("Concurrency", "单机并发");
  const follow = () => L("Use default", "跟随全局");
  const value = () => own() == null ? follow() : own() === "auto" ? auto() : own() === 0 ? paused() : L("Fixed", "固定上限");
  const save = (n: HostLimit) => void st.save(patches.hostParallel(name(), n));
  const detail = () => {
    const h = props.h;
    if (!h) return props.row ? L("Offline · applies on return", "离线，重新连接后生效") : "";
    if (legacy()) return L("Update this machine first", "升级这台机器后可单独设置");
    if (local()) return L("Set in config.local.toml", "由本机 config.local.toml 指定");
    if (pending()) return L(`Awaiting sync · now ${nameOf(current()!.limit)}`, `等待同步 · 当前${nameOf(current()!.limit)}`);
    if (!props.row || props.one) return "";
    const reason = capacityReason(h);
    if (h.worker_disabled) return h.busy ? L(`${h.busy} finishing`, `等 ${h.busy} 件做完`) : L("No new tasks", "不接新任务");
    return [h.slots != null ? L(`${h.busy ?? 0} / ${h.slots} running`, `${h.busy ?? 0} / ${h.slots} 在做`) : "", reason || (h.free != null ? L(`${h.free} free`, `还能接 ${h.free} 件`) : "")].filter(Boolean).join(" · ");
  };
  return (
    <If when={data()}>
      <V style={props.row ? { paddingHorizontal: 16 } : undefined}>
        <RowLine />
        <H gap={8} style={{ minHeight: dense() ? 42 : 54, paddingVertical: dense() ? 5 : 9 }}>
          <V gap={1} style={{ flex: 1 }}>
            <T t="row" lines={2}>{title()}</T>
            <If when={detail()}><T t="subh" c={colors.muted} testID={`${id()}-note`}>{detail()}</T></If>
          </V>
          <If when={local()} else={<If when={!legacy()}>
            <Dropdown hideLabel testID={id()} label={L(`Concurrency for ${name()}`, `${name()} 的并发`)} value={value()} selected={mode(own())}
              options={[
                { id: "follow", testID: `${id()}-follow`, label: follow(), detail: nameOf(global()) },
                { id: "auto", testID: `${id()}-auto`, label: auto(), detail: estimate() ? L(`About ${estimate()} on this machine`, `按本机配置估算，约 ${estimate()} 件`) : L("Based on CPU and memory", "按本机 CPU 和内存估算") },
                { id: "fixed", testID: `${id()}-fixed`, label: L("Fixed limit", "固定上限"), detail: L(`Start at ${seed()}, adjustable from 1 to ${MAX_PARALLEL}`, `先设为 ${seed()} 件，可调至 1–${MAX_PARALLEL} 件`) },
                { id: "pause", testID: `${id()}-pause`, label: L("Pause new tasks", "暂停接单"), detail: L("Running tasks finish normally", "正在做的任务会继续完成") },
              ]} onPick={(k) => save(k === "follow" ? null : k === "pause" ? 0 : k === "fixed" ? seed() : "auto")} />
          </If>}>
            <T t="subh" c={colors.muted}>{nameOf(current()!.limit)}</T>
          </If>
        </H>
        <If when={!local() && !legacy() && mode(own()) === "fixed"}>
          <H gap={6} style={{ paddingBottom: 8 }}>
            <T t="subh" c={colors.muted} style={{ flex: 1 }}>{L("Task limit", "同时最多")}</T>
            <NumberField testID={`${id()}-number`} accessibilityLabel={L(`Limit for ${name()}`, `${name()} 的并发上限`)}
              value={Number(own())} min={1} max={MAX_PARALLEL} onChange={(n) => { if (bound(n) === n && own() !== n) save(n); }} />
          </H>
        </If>
      </V>
    </If>
  );
}

export function MachineLimits(props: { desk: Desk; names: string[]; online: HostInfo[] }) {
  return <If when={props.desk.settings.view()?.effective.execution && props.names.length}>
    <Group title={L("Machine limits", "单机并发")} foot={changeHint()}>
      <Each of={props.names} key={(n) => n}>{(n) => <MachineCapacity desk={props.desk} name={n()} h={props.online.find((h) => h.host === n())} row />}</Each>
    </Group>
  </If>;
}
