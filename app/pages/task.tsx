// One task. Phones separate live progress, talk and log. In a window they share the last column.
import { cleanup, Clipboard, computed, effect, type JSX, lifecycle, List, type ListRef, reduceMotion, Scroll, signal, untracked, View, type ViewStyle } from "nsh";
import { Menu } from "nsh/base";
import { Composer, composerNow } from "../composer";
import { Thinking, thinking } from "../conversation";
import type { Desk } from "../desk";
import { activityLine, automationOf, canAsk, cliName, dayLabel, doing, isQueued, needsWords, type Row as TalkRow, rows, type HubEvent, type TaskInfo, whyFailed } from "../hub";
import { L } from "../i18n";
import { askLine, longInstructions, Message, OwnerBubble, roomOf, shortGitHubRefs, under } from "../message";
import { EffortPick, ModelPick, ModelPicker } from "../model-pick";
import { jobModels, jobRunners } from "../job-model";
import { type Effort, type ModelChoice, findModel, parseModelId } from "../models";
import { ago, clock, stateText } from "../parts";
import { releaseKeyboard } from "../reader";
import {
  BarButton, Big, Button, Card, Code, colors, dense, Frame, Group, GroupHead, H, Icon, Live, menuBox, menuEnter, MenuPanel, MenuRow,
  MenuSep, Panel, Ring, Row, RowLine, Screen, Segmented, showAlert, size, T, tints, V,
} from "../ui";
import { lasted, Plan, stepCount, TaskLog, Track } from "./task-log";
import { type TaskModel, taskModel } from "./task-model";
import { automationName, Details, Findings, host, named, Next, parentOf, Products, Proof, Questions, runner, SkillsUsed, Updates } from "./task-result";

type Tab = "progress" | "talk" | "log";
const label = (state?: string) => state === "failed" ? L("Went wrong", "出了问题") : state === "done" ? L("Done", "已完成") : stateText(state) || L("Task", "任务");
const joined = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(" · ");
const cancelLabel = () => L("Cancel task", "取消任务");
const retryLabel = () => L("Try again", "再试一次");
const otherLabel = (models: number) => models ? L("Change model or runner", "换模型或运行器再试") : L("Try another runner", "换个运行器再试");
const awayLabel = () => L("Put away", "收起来");
const talkLabel = () => L("Conversation", "对话");
const logLabel = () => L("Activity log", "运行记录");
const detailsLabel = () => L("Task details", "任务详情");
const more = (open: boolean) => open ? L("Show less", "收起") : L("Show all", "看全文");

export async function confirmEndTask(id: string, done: boolean, running: boolean, away = false): Promise<boolean> {
  const r = await showAlert({
    title: away ? L("Put it away?", "收起这个任务？") : done ? L(`Mark ${id} as done?`, `把 ${id} 标记为完成？`) : L(`Cancel ${id}?`, `取消 ${id}？`),
    description: away ? L("It leaves Went wrong and won’t run again. You can restore it.", "它不再列在「出了问题」里，也不会再执行。之后还能恢复。") : done ? running ? L("Noob will stop and mark the task done.", "Noob 会马上停下，任务记为完成。") : L("The task will be marked done and won’t run again.", "任务记为完成，不再执行。")
      : running ? L("Noob will stop. Findings and changes already made will stay.", "Noob 会马上停下。已经查到的和做过的改动都会保留。") : L("This task won’t run again.", "这个任务不会再执行。"),
    actions: [
      { id: "keep", label: done || away ? L("Back", "返回") : L("Keep", "不取消"), role: "cancel" },
      { id: "end", label: away ? awayLabel() : done ? L("Mark as done", "标记完成") : cancelLabel() },
    ],
  });
  return r.action === "end";
}

function controls(m: TaskModel) {
  const frame = Frame();
  const tab = signal<Tab>("progress"), writing = signal(false), choose = signal(false), details = signal(false);
  const log = signal(false), brief = signal(false), sent = signal("");
  /** The run whose error text is shown. */
  const raw = signal("");
  const failed = () => m.state() === "failed";
  const canEnd = () => m.active() || failed() || isQueued(m.state()) || m.state() === "blocked" || m.state() === "proposed";
  const hasLog = () => !!(m.steps() || m.task()?.log_more);
  const phoneRun = () => !m.d.wide() && m.active();
  const alternatives = () => jobRunners(m.d.hub.status(), undefined, m.task()).filter((cli) => cli !== runner(m));
  const available = computed(() => jobModels(m.d.hub.status(), undefined, m.task()));
  const retryModel = signal<ModelChoice | undefined>(undefined);
  const selected = computed(() => findModel(available(), retryModel()?.id, retryModel()?.effort));
  const other = () => failed() && !m.noRetry() && !!(alternatives().length || available().length);
  effect(() => {
    if (!frame.top()) details.set(false);
    if (!frame.top() || !failed()) choose.set(false);
    if (!failed()) writing.set(false);
    if (m.active() && !m.d.wide()) log.set(false); // else its sheet comes back over the page when the run ends
    if (!m.active() || tab() === "log" && !hasLog()) tab.set("progress");
  });
  const write = (line = "") => {
    if (line) m.d.boxes.of(m.box).text.update((s) => under(s, line));
    if (phoneRun()) tab.set("talk");
    writing.set(true);
    composerNow()?.focus();
  };
  const onSent = (id: string) => {
    if (phoneRun()) tab.set("talk");
    sent.set(id);
  };
  async function end(done = false) {
    if (m.busy() || !canEnd()) return;
    // A machine may have started it while the question was open: the owner's word still holds.
    if (await confirmEndTask(m.id, done, m.active(), !done && failed()) && canEnd()) await m.act("cancel", done ? { done: true } : {});
  }
  async function retry(cli?: string, model?: string, effort?: Effort) {
    choose.set(false);
    if (failed() && !m.noRetry()) await m.act("retry", cli ? { cli, model, effort } : {});
  }
  const restore = () => void m.act("restore");
  return { m, tab, writing, choose, details, log, brief, raw, sent, failed, canEnd, hasLog, phoneRun, alternatives, available, retryModel, selected, other, write, onSent, end, retry, restore };
}
type Controls = ReturnType<typeof controls>;

export function TaskPage(props: { desk: Desk; id: string }) {
  const m = taskModel(props.desk, props.id), c = controls(m), d = m.d;
  const title = () => named(m) || m.id;
  const sub = () => d.wide() ? joined(m.id, m.active() && m.task()?.started ? L(`Running for ${lasted(m.task()!.started!)}`, `已运行 ${lasted(m.task()!.started!)}`) : ago(m.task()?.updated)) : title() === m.id ? "" : joined(m.id, project(m));
  let asked = false; // for the automation's name, once
  effect(() => { if (!asked && automationOf(m.task() ?? {})) { asked = true; if (!untracked(d.settings.view)) d.settings.load(); } });
  return (
    <View style={{ flex: 1 }}>
      <Screen head="small" testID="task-page" title={d.wide() ? label(m.state()) : title()} sub={sub()} actions={<If when={m.task()}><Actions c={c} /></If>}
        foot={<If when={m.task()}><Foot c={c} /></If>}
        fill={(u) => (
          <View style={{ flex: 1, minHeight: 0, paddingTop: u.top }} onTouchStartCapture={releaseKeyboard}>
            <If when={m.error()}><H gap={10} style={{ paddingHorizontal: 16, paddingVertical: 8 }}>
              <T t="subh" c={colors.warn} style={{ flex: 1 }}>{m.error()}</T>
              <Button label={L("Reload", "重新读取")} onPress={() => void m.read()} />
            </H></If>
            <If when={m.task()} else={<If when={!m.error()}><T c={colors.muted} style={{ padding: 24 }}>{L("Loading…", "读取中…")}</T></If>}>
              <Body c={c} bottom={u.bottom} />
            </If>
          </View>
        )} />
      <Panel testID="task-runners" open={c.choose() && c.failed()} title={c.available().length ? L("Retry options", "重试选项") : otherLabel(0)} onClose={() => c.choose.set(false)}>
        <If when={c.available().length}>
          <V gap={10}>
            <T t="subh" c={colors.muted}>{L("Choose a model for this run only. The next run uses the task’s settings again.", "只为这次重试选模型，之后继续跟随任务设置。")}</T>
            <H gap={8}>
              <H style={{ flex: 1 }}><ModelPicker testID="retry-model" separateEffort choices={c.available()} selected={c.selected()?.id} effort={c.selected()?.effort} onPick={c.retryModel.set} /></H>
              <Button testID="retry-selected" label={retryLabel()} variant="primary" disabled={!c.selected() || m.busy()} onPress={() => {
                const t = parseModelId(c.selected()?.id);
                if (t) void c.retry(t.cli, t.model, c.selected()?.effort);
              }} />
            </H>
            <If when={c.selected()}>{(pick) =>
              <EffortPick testID="retry-model-effort" compact choice={pick()} onPick={(effort) => c.retryModel.set({ ...pick(), effort })} />
            }</If>
          </V>
        </If>
        <Group title={c.available().length && c.alternatives().length ? L("Use a runner’s default", "用运行器的默认模型") : undefined}><Each of={c.alternatives()}>{(cli) =>
          <Row testID={`retry-${cli()}`} icon="refresh" title={L(`Try with ${cliName(cli())}`, `换 ${cliName(cli())} 再试一次`)} disabled={m.busy()} onPress={() => void c.retry(cli())} />
        }</Each></Group>
      </Panel>
      <Panel testID="task-info" open={c.details()} title={m.id} onClose={() => c.details.set(false)}>
        <T t="title2" select>{title()}</T>
        <If when={m.task()}><Details m={m} /></If>
      </Panel>
      <Panel testID="task-log-panel" open={c.log() && !d.wide() && !m.active() && c.hasLog()} title={logLabel()} tall onClose={() => c.log.set(false)}><TaskLog m={m} /></Panel>
    </View>
  );
}

function Actions(props: { c: Controls }) {
  const c = props.c, m = c.m;
  const menu = signal(false);
  const stop = () => m.d.wide() && c.canEnd() && !c.failed();
  const copy = () => void Clipboard.writeText(m.id).then(() => m.d.settings.toast.show(L("Task ID copied", "已复制任务编号")), () => m.d.settings.toast.show(L("Couldn’t copy", "复制失败"), "danger"));
  return <>
    <If when={stop()}><BarButton testID="cancel-task" text={cancelLabel()} label={cancelLabel()} icon="stop" disabled={m.busy()} onPress={() => void c.end()} /></If>
    <Menu open={menu()} onOpenChange={(e) => menu.set(e.open)} align="end" margin={8} popupStyle={menuBox()} popupStartingStyle={menuEnter()} trigger={<View><BarButton testID="task-more" icon="more" label={L("More", "更多")} selected={menu()} onPress={() => menu.set(true)} /></View>}>
      <MenuPanel>
        <MenuRow icon="copy" testID="copy-task" label={L("Copy task ID", "复制任务编号")} onSelect={copy} />
        <MenuRow icon="layers" label={detailsLabel()} onSelect={() => c.details.set(true)} />
        <If when={c.other()}><MenuRow icon="refresh" label={otherLabel(c.available().length)} disabled={m.busy()} onSelect={() => c.choose.set(true)} /></If>
        <If when={c.canEnd()}>
          <MenuSep />
          <MenuRow testID="finish-task" icon="check" label={L("Mark as done", "标记完成")} disabled={m.busy()} onSelect={() => void c.end(true)} />
          <If when={!stop()}><MenuRow testID="cancel-task" icon="stop" label={cancelLabel()} disabled={m.busy()} onSelect={() => void c.end()} /></If>
        </If>
      </MenuPanel>
    </Menu>
    <If when={m.d.wide()}><BarButton icon="compose" label={L("Hand over a job", "交代一件事")} onPress={() => m.d.ask()} /></If>
  </>;
}

function Foot(props: { c: Controls }) {
  const c = props.c, m = c.m;
  const actions = () => c.failed() && !m.d.wide() && !c.writing() && !m.noRetry();
  const hint = () => c.failed() ? L("Tell Noob what to try…", "说说接下来怎么做…") : canAsk(m.d.hub.status()) && !m.asking() ? L("Ask about this…", "问问这件事…") : m.state() === "done" ? L("Keep talking to reopen this task…", "继续说，这件事会重新开始…")
    : L("Add a note…", "补充一句…");
  return (
    <V gap={8}>
      <If when={m.note() || m.busy()}><T t="subh" c={m.note() ? colors.warn : colors.muted}>{m.note() || (m.away() ? L("The primary is offline. This happens when it is back.", "主控机离线，等它回来就会执行。") : L("Waiting for the machine…", "等机器回应…"))}</T></If>
      <If when={actions()} else={
        <If when={!(c.phoneRun() && c.tab() === "log")}>
          <If when={c.failed() && !m.d.wide() && !m.noRetry()}><Button label={L("Back to options", "先不说了")} onPress={() => c.writing.set(false)} /></If>
          <If when={m.state() === "cancelled" && !m.noRestore()}>
            <Button testID="restore-task" icon="refresh" label={L("Restore task", "恢复任务")} disabled={m.busy()} onPress={c.restore} />
          </If>
          <Composer desk={m.d} box={m.box} about={m.id} commands autoFocus={c.writing() && c.failed() && !m.d.wide()} placeholder={hint()}
            tools={<If when={!m.asking()}><ModelPick hub={m.d.hub} box={m.box} compact /></If>} send={(text, files) => c.onSent(m.say(text, files))} />
        </If>
      }>
        <Button size="lg" variant="primary" testID="retry-task" label={retryLabel()} onPress={() => void c.retry()} disabled={m.busy()} />
        <H gap={10}>
          <Button grow testID="write-task" label={L("Give instructions", "交代别的做法")} onPress={() => c.write()} />
          <Button grow testID="away-task" label={awayLabel()} onPress={() => void c.end()} disabled={m.busy()} />
        </H>
      </If>
    </V>
  );
}

function Body(props: { c: Controls; bottom: number }) {
  const c = props.c, m = c.m;
  const page = () => c.phoneRun() ? c.tab() : "all";
  return <>
    <If when={c.phoneRun()}>
      <View style={{ paddingHorizontal: 16, paddingVertical: 4 }}><Segmented<Tab> fill value={c.tab()} label={L("Task view", "查看任务")} onChange={(v) => c.tab.set(v)} options={[
        { value: "progress", label: L("Progress", "进度"), testID: "task-progress" },
        { value: "talk", label: L("Talk", "对话"), testID: "task-talk" },
        ...c.hasLog() ? [{ value: "log" as const, label: L("Log", "记录"), testID: "task-activity-toggle" }] : [],
      ]} /></View>
    </If>
    <Each of={[page()]}>{(view) => view() === "all" || view() === "talk" ? <Transcript c={c} bottom={props.bottom} alone={view() === "talk"} /> :
      <Scroll style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
        <V gap={22} style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: props.bottom + 18 }}>
          <If when={view() === "log"} else={<Summary c={c} />}><TaskLog m={m} /></If>
        </V>
      </Scroll>
    }</Each>
  </>;
}

const project = (m: TaskModel) => m.d.projects.list().find((c) => c.slug === m.task()?.channels?.[0])?.name;
const duration = (t: TaskInfo) => {
  const end = t.finished || (t.state === "failed" ? t.runs?.at(-1)?.ts : undefined);
  return end && t.started && Date.parse(end) >= Date.parse(t.started) ? lasted(t.started, end) : "";
};
function Elapsed(props: { started: string }) {
  const frame = Frame(), now = signal(Date.now());
  effect(() => {
    if (!frame.top() || lifecycle() !== "active") return;
    const timer = setInterval(() => now.set(Date.now()), 1000);
    cleanup(() => clearInterval(timer));
  });
  const s = () => Math.max(0, Math.floor((now() - Date.parse(props.started)) / 1000));
  const two = (n: number) => String(n).padStart(2, "0"), h = () => Math.floor(s() / 3600), min = () => Math.floor(s() / 60) % 60;
  return <T t="title3" num>{h() ? `${h()}:${two(min())}:${two(s() % 60)}` : `${min()}:${two(s() % 60)}`}</T>;
}

function Running(props: { c: Controls }) {
  const c = props.c, m = c.m, t = () => m.task()!, a = () => t().activity;
  const pos = () => m.plan().findIndex((p) => p.state === "active") + 1;
  const step = () => a() ? doing(a(), Date.parse(a()!.at)) : "";
  /** Minutes without a sign of life, once that is long. */
  const quiet = () => activityLine(a())?.quiet ? Math.floor((Date.now() - Date.parse(a()!.at)) / 60_000) : 0;
  const what = () => quiet() ? L(`Quiet for ${quiet()} min`, `${quiet()} 分钟没有动静`) : (a()?.step ? step() : "") || m.plan()[pos() - 1]?.text || label("active");
  const hero = () => (
    <V gap={14} style={m.d.wide() ? { padding: 20 } : undefined}>
      <H gap={8}>
        <If when={!m.d.wide()}><Ring size={17} /></If>
        <T t="subh" c={colors.muted} w={600} style={{ flex: 1 }}>{m.d.wide() ? L("Now", "现在") : pos() ? L(`Working on step ${pos()}`, `正在做第 ${pos()} 步`) : what() === label("active") ? "" : label("active")}</T>
        <If when={!m.d.wide() && t().started} else={<T t="subh" num c={colors.muted}>{quiet() ? "" : ago(a()?.at)}</T>}><Elapsed started={t().started!} /></If>
      </H>
      <V gap={4}>
        <H gap={14}>
          <If when={m.d.wide()}><Ring size={24} /></If>
          <Live testID="task-activity" t={roomOf(what()) > 18 ? "title2" : "huge"} lines={3} c={colors.text}>{what()}</Live>
        </H>
        <If when={quiet()}>
          <T t="subh" c={colors.warn}>{[a()?.step ? L(`Last step: ${step()}.`, `最后一步：${step()}。`) : "", L("After 20 min it is stopped and run again.", "满 20 分钟会自动中止，再接着做。")].filter(Boolean).join(L(" ", ""))}</T>
        </If>
      </V>
      <If when={m.plan().length}><Track items={m.plan()} /></If>
    </V>
  );
  return (
    <If when={m.d.wide()} else={<>{hero()}<If when={m.plan().length}><Plan m={m} /></If></>}>
      <RunCard c={c}>{hero()}<If when={m.plan().length}><Plan m={m} /></If></RunCard>
    </If>
  );
}

/** Keep the log next to its row, wherever the current run puts the card. Phones use a tab or a sheet. */
function RunCard(props: { c: Controls; children?: JSX.Element }) {
  const c = props.c, inline = () => c.m.d.wide() && c.hasLog();
  return (
    <V gap={12}>
      <Card>{props.children}<If when={inline()}><Toggle c={c} /></If></Card>
      <If when={inline() && c.log()}><TaskLog m={c.m} /></If>
    </V>
  );
}

function Toggle(props: { c: Controls }) {
  const c = props.c, wide = c.m.d.wide;
  return <Row testID="task-activity-toggle" icon="terminal" title={logLabel()} trail={c.m.steps() && !(wide() && c.log()) ? stepCount(c.m.steps()) : undefined} go={!wide()} expanded={wide() ? c.log() : undefined}
    end={wide() ? <Icon name={c.log() ? "chevron-up" : "chevron-down"} size={15} tint={colors.muted} /> : undefined} onPress={() => c.log.set(!c.log())} />;
}

/** The first sentence of a result, or what it says before a colon, when that is short enough to stand large; and the rest. */
export function headlineOf(result: string): { head: string; rest: string } {
  const text = result.trim(), first = text.split("\n")[0];
  const [, before, after] = /^((?:https:\/\/[^\s：]+?(?=[\s：]|:\s|$)|[^:：。\n]){2,40}?)(?:：|:\s+)\s*(\S[\s\S]*)$/.exec(text) ?? [], lead = shortGitHubRefs(before ?? "");
  if (lead && roomOf(lead) <= 40 && !/https?:/.test(lead) && (/\p{Script=Han}/u.test(lead) || /\s/.test(lead))) return { head: askLine(lead), rest: after };
  const said = /^(.+?)(?:[。！]|[.!](?=\s|$))\s*/.exec(first), head = shortGitHubRefs(said?.[1] ?? first);
  if (roomOf(head) > 56 || /\]\(|https?:/.test(head)) return { head: "", rest: text };
  return { head: askLine(head), rest: text.slice(said?.[0].length ?? first.length).trim() };
}

const LINK = /https?:\/\//;
/** What a program printed when a run broke off, behind a press. */
function RawText(props: { c: Controls; run: string; text: string; style?: ViewStyle }) {
  const c = props.c, open = () => c.raw() === props.run;
  return <>
    <If when={open()}><If when={LINK.test(props.text)} else={<Code testID="task-raw">{props.text}</Code>}><View testID="task-raw">{c.m.d.rich(props.text)}</View></If></If>
    <View style={{ alignSelf: "flex-start", marginLeft: dense() ? -12 : -14, marginBottom: -8, ...(open() ? {} : props.style) }}><Button testID="task-raw-toggle" size={dense() ? "sm" : "md"} variant="ghost" label={open() ? L("Hide the error text", "收起报错原文") : L("Show the error text", "看报错原文")} onPress={() => c.raw.set(open() ? "" : props.run)} /></View>
  </>;
}

function Summary(props: { c: Controls }) {
  const c = props.c, m = c.m, t = () => m.task()!, wide = m.d.wide;
  const done = () => m.state() === "done", result = () => { const r = t().runs?.at(-1)?.summary || t().summary || ""; return whyFailed(r).text ? r : ""; };
  const parts = () => !wide() && done() && result() ? headlineOf(result()) : { head: "", rest: result() };
  const title = () => parts().head || label(m.state());
  const stopped = () => m.plan().findIndex((x) => x.state === "active") + 1;
  const end = () => t().finished ?? t().runs?.at(-1)?.ts ?? t().updated;
  const took = () => { const s = duration(t()); return s && L(`Took ${s}`, `用时 ${s}`); };
  const machine = () => joined(project(m), automationName(m) === named(m) ? undefined : automationName(m), m.active() && t().started ? L(`Started ${clock(t().started!)}`, `${clock(t().started!)} 开始`) : took(), host(m), cliName(runner(m)));
  const when = () => { const at = end() ? clock(end()!) : ""; return !at ? "" : done() ? L(`Finished ${at}`, `${at} 完成`) : c.failed() ? L(`Stopped ${at}`, `${at} 停下`) : m.state() === "cancelled" ? L(`Cancelled ${at}`, `${at} 取消`) : L(`Updated ${at}`, `${at} 更新`); };
  const why = (): ReturnType<typeof whyFailed> => result() ? whyFailed(result()) : { text: L("No reason was recorded.", "没有留下原因。") };
  /** Not a reason, but what the agent said last before the run ended without a result. */
  const last = () => !!result() && why().raw === undefined && why().text !== result();
  // a title has no links: a reason with one stands below it
  const headline = () => c.failed() && result() && !last() && !LINK.test(why().text) && why().text.length <= 120 && !why().text.includes("\n") ? why().text : "";
  return (
    <V testID="task-head" gap={22}>
      <If when={wide()}>
        <H gap={16} style={{ alignItems: "flex-start" }}>
          <If when={c.failed()}><View style={{ padding: 10, backgroundColor: tints.warn, borderRadius: 14 }}><Icon name="warning" tint={colors.warn} size={24} /></View></If>
          <V gap={6} style={{ flex: 1 }}>
            <T t="title" header select testID="task-title">{headline() || named(m) || m.id}</T>
            <If when={headline()}><T t="body" select testID="task-name">{named(m)}</T></If>
            <T t="body" c={colors.muted} select>{machine()}</T>
          </V>
        </H>
      </If>
      {/* the bar of a phone cuts a long title */}
      <If when={!wide() && m.active() && roomOf(named(m)) > 24}><T t="subh" c={colors.muted} lines={3} testID="task-title" style={{ marginBottom: -12 }}>{named(m)}</T></If>
      <If when={m.active()}><Running c={c} /></If>
      <If when={!wide() && !m.active()}>
        <V gap={7}>
          <H gap={8}>
            <Icon name={c.failed() ? "warning" : done() ? "check" : m.state() === "cancelled" ? "close" : "clock"} tint={c.failed() ? colors.warn : colors.muted} size={19} />
            <T t="subh" w={600} c={colors.muted} style={{ flex: 1 }}>{c.failed() && stopped() ? L(`Stopped at step ${stopped()}`, `停在第 ${stopped()} 步`) : when() || m.id}</T>
            <T t="title3" num>{c.failed() && stopped() ? end() ? clock(end()!) : "" : done() || c.failed() ? duration(t()) : ""}</T>
          </H>
          <If when={roomOf(named(m)) > 24}><T t="subh" c={colors.muted} lines={3} testID="task-title">{named(m)}</T></If>
          <T t={roomOf(title()) > 18 ? "title" : "huge"} testID="task-state" header select>{title()}</T>
          <If when={c.failed() && m.plan().length}><V style={{ paddingTop: 11 }}><Track items={m.plan()} failed /></V></If>
        </V>
      </If>
      <If when={c.failed()}>
        <RunCard c={c}>
          <If when={!wide() || !headline() || why().raw}>
            <V gap={6} style={{ padding: 16 }}>
              <If when={!wide() || !headline()}>
                <T t="foot" w={600} c={colors.warn}>{last() ? L("It stopped without a result. The last it said:", "没有交出结果就停下了。它最后说的是：") : L("Why", "为什么")}</T>
                <If when={LINK.test(why().text)} else={<T t={roomOf(why().text) > 160 ? "body" : "title3"} select>{why().text.slice(0, 1800)}</T>}>{m.d.rich(why().text.slice(0, 1800))}</If>
              </If>
              <If when={why().raw}>{(raw) => <RawText c={c} run="last" text={raw()} style={{ marginTop: wide() && headline() ? -8 : 0 }} />}</If>
            </V>
          </If>
          <If when={t().changes?.files === 0}>
            <If when={wide()} else={<Row icon="shield" title={L("No files changed", "没有改动文件")} />}>
              <H gap={36} style={{ padding: 18 }}>
                <Big label={L("Files changed", "改动的文件")} n="0" />
                <If when={t().pulls}><Big label={L("Pull requests", "开出的 PR")} n={String(t().pulls?.length)} /></If>
              </H>
            </If>
          </If>
          <If when={dense() && m.plan().length}><Plan m={m} /></If>
          <If when={wide() && t().skills}><SkillsUsed m={m} /></If>
        </RunCard>
        <If when={!dense() && m.plan().length}><Plan m={m} /></If>
        <If when={wide() || c.other()}>
          <Group title={L("What now?", "接下来怎么办")}>
            <If when={wide() && !m.noRetry()}><Row testID="retry-task" icon="refresh" title={retryLabel()} onPress={() => void c.retry()} disabled={m.busy()} /></If>
            <If when={c.other()}><Row testID="retry-other" icon="replace" title={otherLabel(c.available().length)} go disabled={m.busy()} onPress={() => c.choose.set(true)} /></If>
            <If when={wide()}><Row testID="away-task" icon="archive" title={awayLabel()} sub={L("Remove from Went wrong", "不再列在「出了问题」里")} disabled={m.busy()} onPress={() => void c.end()} /></If>
          </Group>
        </If>
      </If>
      <If when={m.state() === "nohost"}>
        <Group testID="task-nohost"><Row icon="clock" title={t().needs ? L(`Waiting for ${needsWords(t().needs)}`, `等 ${needsWords(t().needs)}`) : label("nohost")} lines={0}
          sub={L("It starts automatically when a machine that can do this comes online.", "符合条件的机器上线后，任务会自动开始。")} subLines={0} /></Group>
      </If>
      <If when={m.state() === "blocked" && !m.waiting().length && !m.decisions().length}>
        <T c={colors.warn}>{L("Stopped, with no open question to answer", "停下了，但没有待回答的问题")}</T>
      </If>
      <If when={!m.active() && !c.failed() && parts().rest}>
        <View testID="task-summary">{m.d.rich(parts().rest.slice(0, 1800))}</View>
      </If>
      <If when={done()}><Proof m={m} /></If>
      <Questions m={m} />
      <If when={m.active() || c.failed()}><Findings m={m} /></If>
      <Products m={m} />
      <Next m={m} write={c.write} go={(line) => c.onSent(m.say(line, [], true))} />
      <Updates m={m} />
      <If when={!m.active() && !c.failed()}><Findings m={m} /></If>
      <If when={wide()} else={
        <Group>
          <If when={!m.active() && c.hasLog()}><Toggle c={c} /></If>
          <Row testID="task-details-open" icon="layers" title={detailsLabel()} trail={joined(host(m), cliName(runner(m)))} go onPress={() => c.details.set(true)} />
        </Group>
      }>
        <If when={!m.active() && !c.failed() && c.hasLog()}><RunCard c={c} /></If>
        <If when={!c.failed() && t().skills}><Group title={L("Skills used", "用到的 Skill")}><SkillsUsed m={m} /></Group></If>
      </If>
    </V>
  );
}

/** What was asked for, by its first lines. */
function Brief(props: { c: Controls; text: string }) {
  const c = props.c, long = longInstructions(props.text);
  const flat = () => shortGitHubRefs(props.text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|`|^#+ /gm, "").replace(/\s+/g, " ").trim());
  return (
    <V testID="task-brief" gap={6} style={{ paddingHorizontal: dense() ? 14 : 16, paddingTop: 12, paddingBottom: long ? 6 : 14 }}>
      <RowLine />
      <If when={long && !c.brief()} else={c.m.d.rich(props.text)}><T lines={4}>{flat()}</T></If>
      <If when={long}><View style={{ alignSelf: "flex-start", marginLeft: dense() ? -12 : -14 }}><Button testID="task-brief-toggle" size={dense() ? "sm" : "md"} variant="ghost" label={more(c.brief())} onPress={() => c.brief.set(!c.brief())} /></View></If>
    </V>
  );
}

type Item = TalkRow | { key: "head"; head: true } | { key: "talk"; talk: true } | { key: "now"; now: true } | { key: string; thinking: string };
function Transcript(props: { c: Controls; bottom: number; alone: boolean }) {
  const c = props.c, m = c.m, d = m.d;
  const thinks = thinking(d.hub, m.conversation);
  const items = computed(() => {
    // the page's head already gives the last result
    const last = (m.task()?.runs?.length ?? 0) - 1, said = `run:${m.id}:${last}:`, whole = (m.task()?.runs?.[last]?.summary.length ?? 0) <= 1800;
    const lines = rows(props.alone || m.active() || !whole ? m.conversation() : m.conversation().filter((e) => !e.id.startsWith(said)));
    if (lines.filter((l) => "day" in l).length === 1) lines.shift();
    const out: Item[] = [];
    if (!props.alone) {
      out.push({ key: "head", head: true });
      if (lines.length) out.push({ key: "talk", talk: true });
    }
    out.push(...lines);
    if (thinks()) out.push({ key: thinks(), thinking: thinks() });
    if (props.alone && m.active()) out.push({ key: "now", now: true });
    return out;
  });
  let list: ListRef | undefined;
  const request = `request:${m.id}`, talked = computed(() => items().some((x) => "event" in x && x.event.id !== request));
  // what an automation or an earlier task wrote is not the owner's word; a long brief is folded, whoever wrote it
  const auto = () => automationOf(m.task()!), parent = () => parentOf(m);
  const folded = (e: HubEvent) => e.id === request && !e.attachments?.length && !!(auto() || parent() || roomOf(e.text) > 400);
  // Short conversations sit on the box. Leave any spare room between the summary and the conversation; a folded brief alone is none.
  const viewport = signal(0), content = signal(0);
  const space = () => content() && items().some((x) => "event" in x && !folded(x.event)) ? Math.max(0, Math.floor(viewport() - content())) : 0;
  const position = d.wide() ? d.workspace.scroll(m.box) : undefined;
  let restore = position?.initialY ?? 0;
  const atEnd = signal(props.alone);
  const last = computed(() => { const e = m.conversation().at(-1); return e?.client_id ?? e?.id; }); // the same before and after the hub has it
  effect(() => {
    const sent = c.sent(), id = last();
    if (!id || !(untracked(atEnd) || sent === id)) return;
    const timer = setTimeout(() => list?.scrollToEnd({ animated: sent === id && !reduceMotion() }), 40);
    cleanup(() => clearTimeout(timer));
  });
  const row = (item: Item): JSX.Element => {
    if ("head" in item) return <Summary c={c} />;
    if ("talk" in item) return <View style={{ paddingTop: space() }}><GroupHead testID="task-talk-head" title={talked() ? talkLabel() : L("The job", "交代的内容")} /></View>;
    if ("day" in item) return <T t="foot" align="center" c={colors.muted}>{dayLabel(item.day)}</T>;
    if ("thinking" in item) return <Thinking text={item.thinking} />;
    if ("now" in item) {
      const a = () => m.task()?.activity;
      return <H gap={10}><Ring size={17} /><Live lines={2}>{doing(a()) || label("active")}</Live></H>;
    }
    const e = item.event;
    if (folded(e)) return <Group>
      <If when={auto()}><Row testID="task-origin" icon="automation" title={automationName(m)} sub={L("Started automatically", "自动开始")} trail={m.task()?.created ? clock(e.ts) : undefined} go onPress={() => d.open({ name: "automation", id: auto()! })} /></If>
      <If when={parent()}><Row testID="task-origin" icon="layers" title={L(`Goes on from ${parent()}`, `接着 ${parent()} 做`)} sub={L("Written by Noob", "Noob 写的")} trail={m.task()?.created ? clock(e.ts) : undefined} go onPress={() => d.open({ name: "task", id: parent()! })} /></If>
      <Brief c={c} text={e.text.length >= 1200 ? `${e.text}…` : e.text} />
    </Group>;
    if (e.from === "owner") {
      const out = () => d.sender.outbox().find((o) => o.id === e.id);
      return <V gap={4}>
        <OwnerBubble hub={d.hub} event={e} out={out()} onRetry={() => d.sender.resend(e.id)} onRecall={() => d.sender.undo(e.id)} />
        <If when={m.active() && m.task()?.activity?.heard === e.id}><T testID="task-heard" align="right" c={colors.muted} t="foot">{L("Seen by Noob", "Noob 已看到")}</T></If>
      </V>;
    }
    const why = e.id.startsWith("run:") ? whyFailed(e.text) : { text: e.text };
    return <><Message hub={d.hub} event={{ ...e, text: why.text }} answered={m.settled} among={m.conversation} goesOn proofShown={!props.alone && m.proof()?.id === e.id}
      onDo={canAsk(d.hub.status()) ? (line) => c.onSent(m.say(line, [], true)) : undefined}
      onAnswer={(ref, choice) => { if (!m.settled().has(ref)) c.onSent(d.sender.send({ text: `${ref} ${choice}`, ref, box: m.box })); }}
      onReply={(ref, note) => {
        const box = d.boxes.of(m.box);
        box.ref.set(ref === m.id ? null : ref);
        box.note.set(ref === m.id ? null : note ?? ref);
        c.write();
      }} />
      <If when={why.raw}>{(raw) => <RawText c={c} run={e.id} text={raw()} />}</If>
    </>;
  };
  const pad = () => d.wide() ? 32 : 16;
  return (
    <List testID="task-conversation" each={items()} keyExtractor={(x) => x.key} estimatedItemSize={115} ref={(r) => { list = r; }}
      onLayout={({ bounds }) => viewport.set(bounds.size.height)}
      onContentSizeChange={({ size }) => {
        content.set(size.height - (items()[1]?.key === "talk" ? space() : 0));
        if (restore && list && size.height >= restore + viewport()) {
          list.scrollToOffset({ offset: restore, animated: false });
          restore = 0;
        }
      }}
      onTouchStartCapture={() => { restore = 0; }}
      alignment={props.alone ? "bottom" : "top"} maintainVisibleContentPosition={props.alone ? { autoscrollToBottomThreshold: 24 } : undefined}
      onScroll={(e) => {
        atEnd.set(e.contentSize.height - e.offset.y - e.size.height <= 24);
        if (!restore) position?.onScroll(e.offset.y);
      }} scrollEventThrottle={100}
      style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentStyle={{ paddingBottom: props.bottom + 18 }}>
      {(item) => <View selectable style={{ alignSelf: "center", width: "100%", maxWidth: size.column + pad() * 2, paddingHorizontal: pad(), paddingTop: "head" in item() || "talk" in item() ? d.wide() ? 24 : 16 : dense() ? 12 : 18 }}>
        <Each of={[item()]} key={(x) => x.key}>{(x) => row(x())}</Each>
      </View>}
    </List>
  );
}
