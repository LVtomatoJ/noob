// What the task made and the choices behind it. Only an owner's press opens a link or hands over a suggestion.
import { computed, openUrl, signal, View } from "nsh";
import { type Block, readBlocks } from "../blocks";
import { Next as Suggestion, ProofBlock } from "../blocks-view";
import { attachmentName, isDoc, isPage } from "../files";
import { automationOf, automationTitle, canAsk, cliName, isAsk, isHub, mediaUrl, type Pull, skillsOf, taskTitle } from "../hub";
import { L } from "../i18n";
import { roomOf, shortGitHubRefs } from "../message";
import { clock } from "../parts";
import { opensHere, recoveredName } from "../reader";
import { Badge, Big, Card, colors, dense, Group, H, Icon, Row, T, Tries, V } from "../ui";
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
        <T t="foot" c={colors.muted}>{row.label}</T>
      </V>
      <If when={props.block.rows.length > 1}>
        <ProofBlock block={{ ...props.block, rows: props.block.rows.slice(1) }} />
      </If>
    </Card>
  );
}

export function Proof(props: { m: TaskModel }) {
  return <Each of={props.m.proof()?.blocks ?? []} key={(b, i) => `${i}:${JSON.stringify(b)}`}>{(block) => {
    const b = block();
    return b.type === "compare" ? <Figures block={b} /> : <Card><ProofBlock block={b} detail /></Card>;
  }}</Each>;
}

/** What could follow, as Noob suggested it. `go` hands a line over; an older fleet gets it in the box (`write`). */
export function Next(props: { m: TaskModel; write: (line: string) => void; go: (line: string) => void }) {
  const m = props.m;
  // what was only asked since, and what was handed over from here, leaves the others standing
  const said = computed(() => m.conversation().findLast((e) => e.ref === m.id && e.id !== `request:${m.id}` && !e.re && !e.mode));
  const handed = (line: string) => m.conversation().some((e) => e.mode === "do" && e.text === line && e.ts > said()!.ts);
  const lines = computed(() => {
    const last = said();
    if (!m.suggestions() || !last || isHub(last.from) || last.from === "owner" || isAsk(last)) return [];
    return readBlocks(last.blocks).blocks.flatMap((b) => b.type === "next" ? b.items : []);
  });
  return (
    <If when={lines().length}>
      <If when={canAsk(m.d.hub.status())} else={
        <Group testID="block-next" title={L("What’s next", "接下来")} foot={L("Choose a suggestion to edit it before sending.", "点一下填进输入框，由你发送。")}>
          <Each of={lines()}>{(line) => <Row testID="next-say" icon="compose" title={line()} lines={0} onPress={() => props.write(line())} />}</Each>
        </Group>
      }>
        <Group testID="block-next" title={L("Could follow", "接着做")}>
          <Each of={lines()}>{(line) => <Row title={line()} lines={0} end={<Suggestion line={line()} handed={handed(line())} disabled={m.d.hub.offline()} onPress={() => props.go(line())} />} />}</Each>
        </Group>
      </If>
    </If>
  );
}

/** What an agent calls its files is the same in every task. */
const docName = (name: string) => ({ report: L("Report", "报告"), pr: L("PR description", "PR 说明"), "pr-body": L("PR description", "PR 说明"), changes: L("What changed", "改动说明"), resume: L("Notes to go on from", "接着做的笔记") } as Record<string, string>)[name.toLowerCase()] ?? name;
const pullLabel = (state: Pull["state"]) => ({ draft: L("Draft", "草稿"), open: L("Open", "待合并"), merged: L("Merged", "已合并"), closed: L("Closed", "已关闭") })[state];
export function Products(props: { m: TaskModel }) {
  const m = props.m, d = m.d, all = signal(false);
  const changes = () => m.task()?.changes;
  const showChanges = () => !!changes()?.files;
  const shown = () => all() ? m.outputs() : m.outputs().slice(0, 3);
  return (
    <If when={m.outputs().length || m.pulls().length || showChanges()}>
      <Group testID="task-outputs" title={L("Outputs", "产物")}>
        <Each of={shown()}>{(p) => {
          const name = attachmentName(p()), src = mediaUrl(d.hub.cfg.url, d.hub.cfg.token, p());
          const recovered = () => recoveredName(src, name, m.task()?.reportTitles?.[p()]);
          return <Row testID="task-output" icon={isPage(name) ? "sliders" : isDoc(name) ? "document" : "download"} title={recovered() ?? docName(name.replace(/\.(md|markdown|html?)$/i, ""))} sub={isPage(name) ? L("Interactive page", "互动页面") : undefined} lines={2} go label={L(`Open ${recovered() ?? name}`, `打开 ${recovered() ?? name}`)}
            onPress={() => opensHere(name) ? d.read({ src, name, beside: true }) : void openUrl(src).catch(() => d.settings.toast.show(L("Couldn’t open the file", "文件没能打开"), "danger"))} />;
        }}</Each>
        <If when={!all() && m.outputs().length > 3}>
          <Row testID="task-outputs-more" icon="chevron-down" title={L(`Show all ${m.outputs().length} files`, `显示全部 ${m.outputs().length} 个文件`)} onPress={() => all.set(true)} />
        </If>
        <Each of={m.pulls()} key={(p) => p.url}>{(p) =>
          <Row testID="task-pull" icon="merge" title={p().title.slice(0, 120) || `PR #${p().number}`} lines={2} sub={`${p().repo.split("/")[1]} #${p().number} · ${pullLabel(p().state)}`} go
            beside={<If when={p().question}>{(w) => <View testID="task-waiting">
              <View role="button" testID="task-decision" accessibilityLabel={w().question} style={{ minHeight: dense() ? 32 : 44, justifyContent: "center" }}
                onPress={() => d.open({ name: "card", id: w().id })}><Badge variant="you" label={L("Your decision", "等你决定")} /></View>
            </View>}</If>}
            label={`${p().repo} #${p().number} · ${pullLabel(p().state)}`} onPress={() => void openUrl(p().url).catch(() => d.settings.toast.show(L("Couldn’t open the pull request", "PR 没能打开"), "danger"))} />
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
        <Row you testID="task-decision" icon={asks(w()).icon} title={shortGitHubRefs(w().question ?? "") || m.decisions().find((x) => x.ref === w().id)?.question || w().id} w={600} lines={3}
          sub={L("Needs your decision", "等你决定")} go onPress={() => m.d.open({ name: "card", id: w().id })} />
      }</Each>
    </Group></If>
  );
}
/** What was asked while it ran, and what the owner said to it. An answer can be a whole instruction: its name here, all of it at a press. */
export function Updates(props: { m: TaskModel }) {
  const m = props.m, open = signal<string[]>([]);
  const items = () => m.decisions().filter((x) => !m.waiting().some((w) => w.id === x.ref));
  return (
    <If when={items().length}><Group testID="task-decisions" title={L("Your decisions", "你的决定")}>
      <Each of={items()} key={(x) => x.ref}>{(x) => {
        const all = () => open().includes(x().ref), more = () => roomOf(x().question) > 64 || x().whole !== x().answer || roomOf(x().answer ?? "") > 64;
        const flip = () => open.update((o) => all() ? o.filter((r) => r !== x().ref) : [...o, x().ref]);
        const past = () => x().answer === null && m.settled().has(x().ref);
        const history = () => m.d.open({ name: "card", id: x().ref, source: { event: x().event, answer: null } });
        return <Row testID="task-decision" icon={past() ? "clock" : x().answer === null ? "bubble" : "check"} title={x().question} lines={all() ? 0 : 2} subLines={all() ? 0 : 2} trail={dense() ? clock(x().ts) : undefined}
          sub={(all() ? x().whole : x().answer) ?? (past() ? L("View history", "查看记录") : L("Needs your decision", "等你决定"))} go={past()} onPress={past() ? history : more() ? flip : undefined}
          end={!past() && more() ? <Icon name={all() ? "chevron-up" : "chevron-down"} size={15} tint={colors.muted} /> : undefined} />;
      }}</Each>
    </Group></If>
  );
}

/** What it found on the way: the newest first while that is all there is, behind one row once the result says it. */
export function Findings(props: { m: TaskModel }) {
  const m = props.m, all = signal(false);
  const found = () => [...(m.task()?.findings ?? [])].reverse(), folded = () => m.state() === "done" && !!m.task()?.runs?.at(-1)?.summary;
  const shown = () => all() ? found() : folded() ? [] : found().slice(0, found().length > 4 ? 3 : 4);
  return (
    <If when={found().length}>
      <Group testID="task-findings" title={folded() ? undefined : m.active() ? L("Findings so far", "目前的结果") : L("Findings", "查到的结果")}>
        <If when={folded()}><Row testID="task-findings-more" icon="document" title={L(`${found().length} findings along the way`, `过程中查到的 ${found().length} 条`)} onPress={() => all.set(!all())}
          end={<Icon name={all() ? "chevron-up" : "chevron-down"} size={15} tint={colors.muted} />} /></If>
        <Each of={shown()}>{(x) => <Row title={shortGitHubRefs(x().text.slice(0, 1000))} lines={0} sub={dense() ? undefined : clock(x().at)} trail={dense() ? clock(x().at) : undefined} />}</Each>
        <If when={!folded() && shown().length < found().length}>
          <Row testID="task-findings-more" title={L(`Show all ${found().length}`, `显示全部 ${found().length} 条`)} c={colors.muted} end={<Icon name="chevron-down" size={15} tint={colors.muted} />} onPress={() => all.set(true)} />
        </If>
      </Group>
    </If>
  );
}

export const runner = (m: TaskModel) => m.task()?.cli || m.task()?.runs?.at(-1)?.cli || "";
/** The automation it is a run of, by the name the owner knows. */
export const automationName = (m: TaskModel) => {
  const id = automationOf(m.task() ?? {}), a = id && m.d.settings.view()?.effective?.routines.find((r) => r.name === id);
  return a ? automationTitle(a) : id;
};
/** Its title, as the lists show it. */
export const named = (m: TaskModel) => taskTitle(m.task() ?? {}, m.d.settings.view()?.effective?.routines);
/** The task it goes on from. */
export const parentOf = (m: TaskModel) => m.task()?.source?.match(/^(?:approved:)?followup:(T-[A-Z]?\d{4,})$/)?.[1];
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
  const parent = () => parentOf(m);
  return (
    <If when={host(m) || runner(m) || model() || skills().length || auto() || parent() || Number(t().attempt) > 1}>
      <Group title={L("Details", "详情")} testID="task-details">
        <If when={host(m)}><Row icon="machine" title={host(m)} trail={t().started ? L(`Started ${clock(t().started!)}`, `${clock(t().started!)} 开始`) : undefined} go onPress={() => d.open({ name: "host", host: host(m) })} /></If>
        <If when={runner(m) || model()}><Row icon="terminal" title={cliName(runner(m)) || model()} sub={runner(m) ? model() : undefined} go onPress={() => d.openSettings("claude")} /></If>
        <If when={skills().length}><SkillsUsed m={m} /></If>
        <If when={auto()}><Row icon="automation" title={automationName(m)!} go onPress={() => d.open({ name: "automation", id: auto()! })} /></If>
        <If when={parent()}><Row icon="layers" title={parent()} sub={L("Follow-up to this task", "来自这个任务")} go onPress={() => d.open({ name: "task", id: parent()! })} /></If>
        <If when={Number(t().attempt) > 1}><Row icon="refresh" title={L(`Attempt ${t().attempt}`, `第 ${t().attempt} 次`)} /></If>
      </Group>
    </If>
  );
}
