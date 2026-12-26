// What the task made and the choices behind it. Only an owner's press opens a link or puts a suggestion in the box.
import { computed, openUrl, signal, View } from "nsh";
import { type Block, readBlocks } from "../blocks";
import { attachmentName, isDoc } from "../files";
import { automationOf, cliName, isAsk, isHub, mediaUrl, type Pull, skillsOf } from "../hub";
import { L } from "../i18n";
import { clock } from "../parts";
import { firstLine } from "../rich";
import { Badge, Big, Card, colors, dense, Group, H, Row, T, Tries, V } from "../ui";
import type { TaskModel } from "./task-model";
import { asks } from "./today";

type Compare = Extract<Block, { type: "compare" }>;
function fraction(value: string | number) {
  const m = /^(\d{1,6})\s*\/\s*(\d{1,6})$/.exec(String(value));
  if (m && +m[2] > 0 && +m[1] <= +m[2]) return { ok: +m[1], of: +m[2] };
}
function Figures(props: { block: Compare }) {
  const row = props.block.rows[0];
  const values = [{ value: row.from, label: props.block.from }, { value: row.to, label: props.block.to }];
  const marks = !row.unit && values.every((v) => (fraction(v.value)?.of ?? Infinity) < 1000) && /通过|成功|passed|succeeded/i.test(row.label);
  const fits = values.every((v) => String(v.value).length <= 5 && v.label.length <= 10) && (row.unit?.length ?? 0) <= 3;
  const figure = (label: string, value: number | string) => {
    const f = marks ? fraction(value) : undefined;
    if (f || fits) return <Big label={label} n={String(f?.ok ?? value)} unit={f ? `/ ${f.of}` : row.unit} />;
    return <V gap={3}><T t="subh" c={colors.muted}>{label}</T><T t="title2" select>{[value, row.unit].filter(Boolean).join(" ")}</T></V>;
  };
  return (
    <Card testID="task-compare">
      <V gap={12} style={{ padding: dense() ? 18 : 16 }}>
        <If when={dense() && marks} else={
          <H gap={16} style={{ alignItems: "flex-start" }}>
            <Each of={values}>{(v, i) =>
              <V gap={12} style={{ flex: 1 }}>
                {figure(v().label, v().value)}
                <If when={marks}><H><Tries {...fraction(v().value)!} label={v().label} grid testID="task-tries" /></H></If>
              </V>
            }</Each>
          </H>
        }>
          <Each of={values}>{(v, i) =>
            <H gap={16}>
              <View style={{ width: 116 }}>{figure(v().label, v().value)}</View>
              <Tries {...fraction(v().value)!} label={v().label} quiet={!i()} />
            </H>
          }</Each>
        </If>
        <T t="foot" c={colors.muted}>{L(`${row.label} · Reported by Noob`, `${row.label} · Noob 报告的结果`)}</T>
      </V>
    </Card>
  );
}

/** The latest result may have the figures in its message, or on the question about it. */
export function Proof(props: { m: TaskModel }) {
  const m = props.m;
  const compare = computed(() => {
    const result = m.talk().findLast((e) => e.ref === m.id && e.from !== "owner" && !isHub(e.from));
    const sources = [result, ...m.waiting().map((w) => w.event)];
    for (const e of sources) if (e) {
      const c = readBlocks(e.blocks, isAsk(e)).blocks.find((b) => b.type === "compare");
      if (c) return c;
    }
  });
  return <If when={compare()}>{(c) => <Each of={[c()]} key={(b) => JSON.stringify(b)}>{(b) => <Figures block={b()} />}</Each>}</If>;
}

export function Next(props: { m: TaskModel; write: (line: string) => void }) {
  const m = props.m;
  const lines = computed(() => {
    const last = m.conversation().findLast((e) => e.ref === m.id && e.id !== `request:${m.id}`);
    if (!m.suggestions() || !last || isHub(last.from) || last.from === "owner" || isAsk(last)) return [];
    return readBlocks(last.blocks).blocks.flatMap((b) => b.type === "next" ? b.items : []);
  });
  return (
    <If when={lines().length}>
      <Group testID="block-next" title={L("What’s next", "接下来")} foot={L("Choose a suggestion to edit it before sending.", "点一下填进输入框，由你发送。")}>
        <Each of={lines()}>{(line) => <Row testID="next-say" icon="compose" title={line()} lines={0} onPress={() => props.write(line())} />}</Each>
      </Group>
    </If>
  );
}

const pullLabel = (state: Pull["state"]) => ({ draft: L("Draft", "草稿"), open: L("Open", "待合并"), merged: L("Merged", "已合并"), closed: L("Closed", "已关闭") })[state];
export function Products(props: { m: TaskModel }) {
  const m = props.m, d = m.d, all = signal(false);
  const changes = () => m.task()?.changes;
  const showChanges = () => changes() && (changes()!.files > 0 || m.state() !== "failed");
  const shown = () => all() ? m.outputs() : m.outputs().slice(0, 3);
  return (
    <If when={m.outputs().length || m.pulls().length || showChanges()}>
      <Group testID="task-outputs" title={L("Outputs", "产物")}>
        <Each of={shown()}>{(p) => {
          const name = attachmentName(p()), src = mediaUrl(d.hub.cfg.url, d.hub.cfg.token, p());
          return <Row testID="task-output" icon={isDoc(name) ? "document" : "download"} title={name.replace(/\.(md|markdown)$/i, "")} lines={2}
            sub={isDoc(name) ? L("Report", "报告") : undefined} go label={L(`Open ${name}`, `打开 ${name}`)}
            onPress={() => isDoc(name) ? d.read({ src, name, beside: true }) : void openUrl(src).catch(() => d.settings.toast.show(L("Couldn’t open the file", "文件没能打开")))} />;
        }}</Each>
        <If when={!all() && m.outputs().length > 3}>
          <Row testID="task-outputs-more" icon="chevron-down" title={L(`Show all ${m.outputs().length} files`, `显示全部 ${m.outputs().length} 个文件`)} onPress={() => all.set(true)} />
        </If>
        <Each of={m.pulls()} key={(p) => p.url}>{(p) =>
          <Row testID="task-pull" icon="merge" title={`PR #${p().number} · ${p().title.slice(0, 120)}`} lines={2} sub={p().repo} trail={pullLabel(p().state)} go
            beside={<If when={p().question}>{(w) => <View testID="task-waiting">
              <View role="button" testID="task-decision" accessibilityLabel={w().question} style={{ minHeight: dense() ? 32 : 44, justifyContent: "center" }}
                onPress={() => d.open({ name: "card", id: w().id })}><Badge variant="you" label={L("Your decision", "等你决定")} /></View>
            </View>}</If>}
            label={`${p().repo} #${p().number} · ${pullLabel(p().state)}`} onPress={() => void openUrl(p().url).catch(() => d.settings.toast.show(L("Couldn’t open the pull request", "PR 没能打开")))} />
        }</Each>
        <If when={showChanges() ? changes() : undefined}>{(c) =>
          <Row testID="task-changes" icon="layers" title={L(`${c().files} ${c().files === 1 ? "file" : "files"} changed`, `改动了 ${c().files} 个文件`)} end={
            <H gap={8}>
              <If when={c().added !== undefined}><T t="subh" c={colors.up} num>{`+${c().added}`}</T></If>
              <If when={c().removed !== undefined}><T t="subh" c={colors.down} num>{`−${c().removed}`}</T></If>
            </H>} />
        }</If>
      </Group>
    </If>
  );
}

export function Questions(props: { m: TaskModel }) {
  const m = props.m;
  const cards = () => m.waiting().filter((w) => !m.pulls().some((p) => p.question?.id === w.id));
  return (
    <If when={cards().length}><Group you testID="task-waiting">
      <Each of={cards()} key={(w) => w.id}>{(w) =>
        <Row you testID="task-decision" icon={asks(w()).icon} title={w().question || m.decisions().find((x) => x.ref === w().id)?.question || w().id} w={600} lines={3}
          sub={L(`${w().id} · Needs your decision`, `${w().id} · 等你决定`)} go onPress={() => m.d.open({ name: "card", id: w().id })} />
      }</Each>
    </Group></If>
  );
}
export function Updates(props: { m: TaskModel }) {
  const m = props.m;
  const items = () => m.decisions().filter((x) => !m.waiting().some((w) => w.id === x.ref));
  const last = () => m.task()?.runs?.at(-1);
  return (
    <If when={items().length}><Group testID="task-decisions" title={L("Decisions & updates", "决定与更新")}>
      <Each of={items()} key={(x) => x.ref}>{(x) =>
        <Row testID="task-decision" icon={x().answer === null ? "bubble" : "check"} title={x().question} lines={2} trail={clock(x().ts)}
          sub={[x().ref, x().answer ?? (!m.settled().has(x().ref) ? L("Needs your decision", "等你决定") : "")].filter(Boolean).join(" · ")} subLines={0} />
      }</Each>
      <If when={!m.active() && last()?.summary ? last() : null}>{(r) =>
        <Row testID="task-result" icon={r().status === "failed" ? "warning" : "document"} title={L("Result", "结果")} sub={firstLine(r().summary)} subLines={0} trail={clock(r().ts)} />
      }</If>
    </Group></If>
  );
}

export const runner = (m: TaskModel) => m.task()?.cli || m.task()?.runs?.at(-1)?.cli || "";
export const host = (m: TaskModel) => m.task()?.host || m.task()?.runs?.at(-1)?.host || "";
export function SkillsUsed(props: { m: TaskModel }) {
  const m = props.m;
  return <View testID="task-skills"><Each of={skillsOf(m.task()!)} key={(s) => `${s.id}@${s.version}`}>{(s) =>
    <Row icon="skill" title={`${s().id} v${s().version}`} lines={2} go onPress={() => m.d.open({ name: "skill", id: s().id })} />
  }</Each></View>;
}
export function Details(props: { m: TaskModel }) {
  const m = props.m, d = m.d, t = () => m.task()!, auto = () => automationOf(t());
  const skills = () => skillsOf(t()), model = () => t().activity?.model ?? t().model;
  const parent = () => t().source?.match(/^(?:approved:)?followup:(T-[A-Z]?\d{4,})$/)?.[1];
  return (
    <If when={host(m) || runner(m) || model() || skills().length || auto() || parent() || Number(t().attempt) > 1}>
      <Group title={L("Details", "详情")} testID="task-details">
        <If when={host(m)}><Row icon="machine" title={host(m)} trail={t().started ? L(`Started ${clock(t().started!)}`, `${clock(t().started!)} 开始`) : undefined} go onPress={() => d.open({ name: "host", host: host(m) })} /></If>
        <If when={runner(m) || model()}><Row icon="terminal" title={cliName(runner(m)) || model()} sub={runner(m) ? model() : undefined} go onPress={() => d.openSettings("claude")} /></If>
        <If when={skills().length}><SkillsUsed m={m} /></If>
        <If when={auto()}><Row icon="automation" title={auto()} go onPress={() => d.open({ name: "automation", id: auto()! })} /></If>
        <If when={parent()}><Row icon="layers" title={parent()} sub={L("Follow-up to this task", "来自这个任务")} go onPress={() => d.open({ name: "task", id: parent()! })} /></If>
        <If when={Number(t().attempt) > 1}><Row icon="refresh" title={L(`Attempt ${t().attempt}`, `第 ${t().attempt} 次`)} /></If>
      </Group>
    </If>
  );
}
