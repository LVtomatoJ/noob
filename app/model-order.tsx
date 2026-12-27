// One editor for a model fallback chain or an area's ordered list of allowed runners.
// Editing a model alone leaves inherited runner order intact.
import { computed, signal, untracked, View } from "nsh";
import { cliName, type SettingsView } from "./hub";
import { L } from "./i18n";
import { ModelPicker } from "./model-pick";
import { AGENT_CLIS, type AgentCli, type ModelMap, type ModelSettings, inheritedModel, isAgentCli, modelCatalog, modelChoice, orderPatch, parseModelId, validModelId } from "./models";
import { Button, colors, dense, Group, H, IconButton, Input, Panel, Row, RowLine, Segmented, T, V } from "./ui";
import { ModelIcon, ModelTrigger } from "./ui/model-picker";

type Kind = "router" | "tasks" | "judge";
type OrderProps = {
  view: SettingsView; kind: Kind; area?: string; project?: string; own?: string[] | null;
  warning?: (cli: AgentCli) => string | undefined;
  save: (patch: Record<string, unknown>) => unknown; testID: string; full?: boolean;
};
const title = (kind: Kind) => kind === "tasks" ? L("Task execution", "任务执行")
  : kind === "router" ? L("Chat & planning", "对话与规划") : L("Decision review", "决策审核");
const provider = (id: string) => id.split(":")[0] as AgentCli;
const display = (id: string) => isAgentCli(id) ? cliName(id) : modelChoice(id).name;
const defaults = () => L("Runner default", "运行器默认");
const ownOrder = (p: OrderProps, m: ModelSettings) => p.own ?? m.orders[p.area ?? "general"];
const inheritedOrder = (p: OrderProps, m: ModelSettings) =>
  ((p.project && m.orders[p.project]) || p.view.effective.clis || AGENT_CLIS).filter(isAgentCli);
const target = (m: ModelSettings, cli: AgentCli, area: string, project?: string) =>
  m.areas[area]?.[cli] ?? inheritedModel(m, cli, area, project);
const withName = (cli: AgentCli, model?: string | null) => model ? `${cli}:${model}` : cli;

export function ModelOrder(props: OrderProps) {
  const open = signal(false);
  const settings = () => props.view.effective.models!;
  const area = () => props.area ?? "general";
  const order = computed(() => {
    const m = settings();
    if (props.kind !== "tasks") return m[props.kind];
    return (ownOrder(props, m) ?? inheritedOrder(props, m)).filter(isAgentCli)
      .map((c) => withName(c, m.fixed?.includes(c) ? null : target(m, c, area(), props.project)));
  });
  const follows = () => props.kind === "tasks" && area() !== "general" && !ownOrder(props, settings()) && !Object.values(settings().areas[area()] ?? {}).some(Boolean);
  const fullOrder = () => order().map(display).join(" → ");
  const issue = () => order().length ? props.warning?.(provider(order()[0])) : undefined;
  const summary = () => {
    const [first, ...rest] = order().map(display);
    if (issue()) return [first, issue()].join(" · ");
    return rest.length > 1 ? L(`${first} · ${rest.length} backups`, `${first} · ${rest.length} 个候补`) : [first, ...rest].join(" → ");
  };
  const brief = () => {
    const first = display(order()[0] ?? ""), more = order().length - 1;
    return [follows() ? (props.project ? L("Project", "跟随项目") : L("Default", "跟随默认")) : "", first + (more > 0 ? ` +${more}` : "")].filter(Boolean).join(" · ");
  };
  return <>
    <If when={props.full} else={
      <ModelTrigger testID={props.testID} label={`${title(props.kind)} · ${fullOrder()}`} name={brief()} cli={provider(order()[0] ?? "")} open={open()} onPress={() => open.set(true)} />
    }>
      <Row testID={props.testID} icon={props.kind === "router" ? "chat" : props.kind === "tasks" ? "terminal" : "gauge"}
        title={title(props.kind)} label={[title(props.kind), fullOrder(), issue()].filter(Boolean).join(" · ")} sub={summary()} subLines={2} go onPress={() => open.set(true)} />
    </If>
    <If when={open()}><OrderEditor {...props} initial={order()} close={() => open.set(false)} /></If>
  </>;
}

function OrderEditor(props: OrderProps & { initial: string[]; close: () => void }) {
  const id = props.testID, kind = props.kind, tasks = kind === "tasks", area = props.area ?? "general";
  const m = untracked(() => props.view.effective.models!);
  const base = untracked(() => inheritedOrder(props, m));
  const original = untracked(() => tasks ? props.initial.map(provider) : [...props.initial]);
  const start = (tasks && m.areas[area]) || {};
  const order = signal(original), picks = signal<ModelMap>({ ...start });
  const reset = signal(false), adding = signal(false), custom = signal(""), cli = signal<AgentCli>(provider(original[0] ?? "claude"));
  const catalog = computed(() => {
    const entries = modelCatalog(m);
    const ids = tasks ? AGENT_CLIS.map((c) => withName(c, picks()[c])) : order();
    for (const key of ids) if (parseModelId(key) && !entries.some((e) => e.id === key)) entries.push(modelChoice(key));
    return entries;
  });
  const name = (runner: AgentCli) => {
    const model = inheritedModel(m, runner, area, props.project);
    return model ? display(withName(runner, model)) : defaults();
  };
  const choice = (item: string) => tasks ? withName(provider(item), picks()[provider(item)]) : item;
  const setOrder = (next: string[]) => { reset.set(false); order.set(next); };
  const move = (from: number, by: number) => {
    const next = [...order()], to = from + by;
    if (to < 0 || to >= next.length) return;
    [next[from], next[to]] = [next[to], next[from]];
    setOrder(next);
  };
  const set = (runner: AgentCli, model: string | null) => picks.update((p) => ({ ...p, [runner]: model }));
  const replace = (item: string, next: string) => {
    if (tasks) set(provider(item), parseModelId(next)?.model ?? null);
    else setOrder(order().map((c) => c === item ? next : c));
  };
  const remove = (item: string) => {
    if (order().length === 1) return;
    setOrder(order().filter((c) => c !== item));
    if (tasks) set(provider(item), null);
  };
  const inherit = () => { order.set([...base]); picks.set({}); reset.set(true); };
  const follow = () => props.project ? L("Follow project", "跟随项目") : L("Follow task defaults", "跟随任务默认设置");
  const patch = () => {
    if (kind !== "tasks") return orderPatch(kind, order());
    const change = Object.fromEntries(AGENT_CLIS.filter((c) => (start[c] ?? null) !== (picks()[c] ?? null)).map((c) => [c, picks()[c] ?? null]));
    const changed = order().join(",") !== original.join(",");
    return { clis: {
      ...(changed || reset() ? { areas: { [area]: reset() ? null : order() } } : {}),
      ...(Object.keys(change).length ? { models: { [area]: change } } : {}),
    } };
  };
  const dirty = () => reset() || order().join(",") !== original.join(",") || AGENT_CLIS.some((c) => (start[c] ?? null) !== (picks()[c] ?? null));
  const save = () => { if (dirty() && order().length) { props.save(patch()); props.close(); } };
  const available = (item?: string) => catalog().filter((c) => tasks ? provider(c.id) === item : c.id === item || !order().includes(c.id));
  const missing = () => AGENT_CLIS.filter((c) => !order().includes(c));
  const manual = () => withName(cli(), custom().trim());
  const valid = () => validModelId(custom().trim()) && (tasks ? !m.fixed?.includes(cli()) : !order().includes(manual()));
  const use = () => {
    if (!valid()) return;
    if (tasks) {
      if (!order().includes(cli())) setOrder([...order(), cli()]);
      set(cli(), custom().trim());
    } else setOrder([...order(), manual()]);
    custom.set(""); adding.set(false);
  };
  const intro = () => tasks
    ? L("Try accounts on the first runner, then the next runner. Only runners on this list can take the work.", "先用第一项的可用账号，都不能用时再试下一项。只有列表里的运行器能接手。")
    : kind === "router" ? L("The first model answers by default and plans new jobs. The rest step in if it fails. A chat can use a different model.", "首选模型负责默认对话和新任务规划。失败时依次尝试候补。单个对话可以另选模型。")
    : L("Applies to automatic reviews. Your approval rules stay in effect.", "用于自动审核。需要你本人批准的事项仍会交给你。");
  return <Panel testID={`${id}-panel`} open title={title(kind)} fields width={510} onClose={props.close}
    foot={<H gap={8}>
      <If when={tasks && area !== "general"}><Button testID={`${id}-inherit`} variant="ghost" label={follow()} onPress={inherit} /></If>
      <View style={{ flex: 1 }} />
      <Button testID={`${id}-save`} variant="primary" label={L("Save", "保存")} disabled={!dirty() || !order().length || adding()} onPress={save} />
    </H>}>
    <T t="subh" c={colors.muted}>{intro()}</T>
    <Group>
      <Each of={order()} key={(key) => key}>{(item, index) => {
        const runner = () => provider(item());
        const fixed = () => tasks && m.fixed?.includes(runner());
        const key = () => `${id}-${item()}`;
        const current = () => choice(item());
        const issue = () => props.warning?.(runner());
        const label = () => isAgentCli(current()) ? (tasks ? name(runner()) : defaults()) : display(current());
        return <V>
          <If when={index() > 0}><RowLine /></If>
          <H gap={7} style={{ paddingHorizontal: dense() ? 12 : 9, paddingVertical: dense() ? 7 : 8 }}>
            <ModelIcon cli={runner()} size={dense() ? 19 : 22} />
            <V style={{ flex: 1, minWidth: 0 }}>
              <T t="cap" w={600} c={colors.muted} lines={1} style={{ paddingHorizontal: 4 }}>
                {`${index() ? L("Backup", "候补") + " " + index() : L("First", "首选")} · ${cliName(runner())}`}
              </T>
              <If when={!fixed()} else={<T t="subh">{L("Custom command", "自定义启动命令")}</T>}>
                <ModelPicker testID={`${key()}-pick`} compact prominent choices={available(item())} label={label()} selected={isAgentCli(current()) ? undefined : current()}
                  defaultId={tasks ? withName(runner(), inheritedModel(m, runner(), area, props.project)) : undefined}
                  onPick={(c) => replace(item(), c.id)} onReset={tasks ? () => set(runner(), null) : undefined}
                  resetLabel={L(`Inherit · ${name(runner())}`, `跟随上级 · ${name(runner())}`)} />
              </If>
              <If when={issue()}><T t="cap" c={colors.warn} style={{ paddingHorizontal: 4 }}>{issue()}</T></If>
            </V>
            <H>
              <IconButton testID={`${key()}-up`} icon="arrow-up" label={L(`Move ${label()} up`, `上移 ${label()}`)} disabled={!index()} onPress={() => move(index(), -1)} />
              <IconButton testID={`${key()}-down`} icon="arrow-down" label={L(`Move ${label()} down`, `下移 ${label()}`)} disabled={index() === order().length - 1} onPress={() => move(index(), 1)} />
              <IconButton testID={`${key()}-remove`} icon="minus" label={L(`Remove ${label()}`, `移除 ${label()}`)} disabled={order().length < 2} onPress={() => remove(item())} />
            </H>
          </H>
        </V>;
      }}</Each>
    </Group>
    <If when={tasks} else={
      <If when={available().length && order().length < 32}>
        <ModelPicker testID={`${id}-add`} choices={available()} label={L("Add a backup model", "添加候补模型")} onPick={(c) => setOrder([...order(), c.id])} />
      </If>
    }>
      <If when={missing().length}>
        <H gap={6} style={{ flexWrap: "wrap" }}><Each of={missing()}>{(c) =>
          <Button testID={`${id}-add-${c()}`} icon="plus" label={cliName(c())} onPress={() => setOrder([...order(), c()])} />
        }</Each></H>
      </If>
    </If>
    <If when={adding()} else={<Button variant="ghost" label={L("Enter a model ID", "输入模型 ID")} disabled={!tasks && order().length >= 32} testID={`${id}-manual`} onPress={() => adding.set(true)} />}>
      <V gap={10}>
        <Segmented fill value={cli()} onChange={cli.set} options={AGENT_CLIS.map((c) => ({ value: c, label: cliName(c), testID: `${id}-manual-${c}` }))} />
        <Input autoComplete="off" testID={`${id}-input`} value={custom()} onChange={custom.set} autoFocus placeholder={L("Model ID", "模型 ID")} onSubmit={use} />
        <T t="cap" c={custom() && !valid() ? colors.warn : colors.muted}>{L("Enter a model your runner supports. Use letters, digits, dots, underscores and hyphens.", "请填运行器支持的模型 ID，可用字母、数字、点、下划线和短横线。")}</T>
        <H gap={6}><Button grow label={L("Cancel", "取消")} onPress={() => adding.set(false)} />
          <Button grow label={L("Use model", "使用模型")} testID={`${id}-use`} disabled={!valid()} onPress={use} /></H>
      </V>
    </If>
  </Panel>;
}
