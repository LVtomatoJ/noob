// 今天: decisions and problems first. In a window the task table narrows into a picker when a detail is open.
import { computed, effect, platform, signal, untracked, View } from "nsh";
import { BigCap } from "../big-cap";
import { amount, type Block, checkCounts, readBlocks } from "../blocks";
import { bare } from "../channels";
import { Composer, written } from "../composer";
import type { Desk, Route, Waiting } from "../desk";
import { automationTitle, cardText, cliName, dateTimeOf, dayKey, doing, everyLabel, isQueued, type TaskInfo, timeOf, weekday } from "../hub";
import { L } from "../i18n";
import { jobModel, JobModelPick } from "../job-model";
import { briefly, answersHere, askLine, isHeadline, shortGitHubRefs } from "../message";
import { ago, since } from "../parts";
import type { TaskGroup } from "../workspace";
import { fleetClock } from "./automation-time";
import { nextBy } from "./automations";
import { TaskPick, TaskSteps } from "./related-tasks";
import { pendingCardBody } from "./skills-common";
import { type FollowUp, headline, type Problem, problems, results } from "../today";
import { BarButton, Button, Card, colors, Count, dense, focusRing, Group, GroupHead, H, Icon, IconButton, type IconName, ListColumn, ListGroup, ListRow, Live, Ring, Row, Screen, Segmented, T, V } from "../ui";

/** The first line of a card without its key and its id, which stand elsewhere. */
export const firstWords = (text: string) => askLine(text).replace(/^\u{1f511}\s*/u, "").replace(/^[DLP]-[A-Z]?\d{4,}\s*·\s*/, "");
const KIND: Record<string, IconName> = { decision: "today", menu: "noob", proposals: "noob", login: "lock" };
/** What a waiting card asks, in one line, and a second line where it says more. */
export function asks(w: Waiting): { title: string; sub: string; icon: IconName } {
  const e = w.event, items = e?.items ?? [];
  const icon = /\bPR\b|pull request/i.test(w.question ?? "") ? "merge" : KIND[e?.kind ?? w.kind ?? "decision"] ?? "today";
  if (items.length) return { icon: "noob", title: L(`Noob would like to do ${items.length === 1 ? "this" : `these ${items.length} things`}`, `Noob 想做这 ${items.length} 件事`), sub: items.map((i) => i.title).join(L(", ", "，")) };
  const text = cardText(e?.text ?? ""), lines = text.split("\n").map(askLine).filter(Boolean);
  if (e?.kind === "login") return { icon, title: firstWords(text) || w.id, sub: L("The link to sign in works for 30 minutes", "登录链接 30 分钟内有效") };
  const asked = (w.question ?? "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|`/g, "").trim(), title = (asked && !isHeadline(asked) ? asked : lines.find((l) => !isHeadline(l))) || asked || lines[0] || w.id;
  return { icon, title: shortGitHubRefs(title), sub: shortGitHubRefs(lines.find((l) => l !== title && !title.startsWith(l) && !isHeadline(l) && !/^\*?[DLP]-/.test(l)) ?? "") };
}
const model = (d: Desk) => {
  const s = d.hub.status;
  const wrong = () => problems(s());
  const queued = () => (s()?.recent ?? []).filter((t) => isQueued(t.state));
  const running = () => s()?.active ?? [];
  const done = () => results(s());
  const today = () => (s()?.recent ?? []).filter((t) => t.state === "done" && new Date(t.finished ?? t.updated ?? 0).toDateString() === new Date().toDateString()).length;
  const top = () => headline(d.waits(), wrong().length);
  const sub = () => [weekday(new Date()), running().length ? L(`${running().length} running`, `${running().length} 件在做`) : "", queued().length ? L(`${queued().length} in line`, `${queued().length} 件排队`) : ""].filter(Boolean).join(" · ");
  return { s, wrong, queued, running, done, today, title: () => (s() ? top() : L("Loading…", "读取中…")), sub };
};
export const skillLine = (n: number) => L(`${n} skill ${n === 1 ? "change waits" : "changes wait"} for your word`, `${n} 条 Skill 改动等你确认`);
/** The change to a skill that has waited longest, and what it says. */
export const change = (d: Desk) => {
  const s = d.skills.list()?.find((x) => x.pending);
  if (!s) return s;
  d.skills.peek(s.id, s.pending!);
  const brief = d.skills.pendingBriefs()[s.id];
  return { route: { name: "change", id: s.id, version: s.pending } as Route, sub: brief?.headline && !brief.removal ? `${s.name}${L(": ", "：")}${brief.headline}` : pendingCardBody(s, brief) };
};
const warn = (p: Problem) => <Icon name="warning" size={dense() ? 18 : 23} weight={2} tint={p.tone === "danger" ? colors.danger : colors.warn} />;
const ring = () => <Ring size={dense() ? 17 : 20} />;
const mark = (name: IconName) => <Icon name={name} size={dense() ? 17 : 20} weight={2} tint={colors.muted} />;

/** So many jobs in line are rows of their own. A longer line is one row that says how long it is. */
const LINE = 3;
const line = (n: number) => ({ testID: "queue", lead: mark("clock"), title: L(`${n} in line`, `${n} 件排队`) });
const WAITING: Route = { name: "tasks", state: "waiting" };

// ---------------------------------------------------------------- a phone

/** Only what fits above an answer, in Today and the tray. */
export function cardProof(raw: unknown) {
  const { blocks } = readBlocks(raw, true);
  return blocks.find((b) => b.type === "compare") ?? blocks.find((b) => b.type === "stats") ?? blocks.find((b) => b.type === "checks");
}
export function checkLine(checks: Extract<Block, { type: "checks" }>) {
  const n = checkCounts(checks);
  if (n.failed) return L(`${n.failed} failed`, `${n.failed} 项没过`);
  if (n.skipped) return L(`${n.skipped} skipped`, `${n.skipped} 项没测`);
  return L(n.passed === 1 ? "1 passed" : `All ${n.passed} passed`, `${n.passed} 项都通过`);
}
/** The first thing that waits, opened up: the question large, the proof as figures, the answer under the thumb. `settled`: it has stood there long enough for a press to be meant for it. */
function First(props: { desk: Desk; w: Waiting; settled: () => boolean }) {
  const d = props.desk, a = () => asks(props.w);
  const e = () => props.w.event;
  const answers = computed(() => (e() ? answersHere(e()!) : []));
  const best = () => answers().find((a) => a.best);
  const panel = d.wide(), ink = () => panel ? colors.text : colors.onYou, secondary = () => panel ? colors.muted : colors.onYou;
  const button = (a: () => ReturnType<typeof answersHere>[number], testID: string) => <Button testID={testID} size={!panel && a().id === answers()[0]?.id ? "lg" : "md"}
    variant={panel ? (a().best ? "you" : "secondary") : (a().best ? "onYou" : "youLine")} grow={!panel} label={a().label} accessibilityLabel={[a().whole, a().best ? L("Recommended", "推荐") : ""].filter(Boolean).join(L(", ", "，"))}
    onPress={() => { if (props.settled() && d.card(props.w.id)?.id === e()?.id && !d.answered().has(props.w.id)) d.answer(props.w.id, a().id); }} />;
  const figures = computed(() => cardProof(e()?.blocks));
  const route = (): Route => ({ name: "card", id: props.w.id });
  return (
    <View testID={`first-${props.w.id}`} style={panel ? { gap: 12, padding: 14 } : { gap: 14, paddingTop: 18, paddingHorizontal: 16, paddingBottom: 16 }}>
      <View role="button" testID="first-open" onPress={() => d.pick(route())} activeStyle={{ opacity: 0.8 }} focusStyle={focusRing()} style={{ gap: panel ? 5 : 12 }}>
        <H gap={10} style={{ alignItems: "flex-start" }}>
          <T t={panel ? "title3" : "title2"} c={ink()} lines={4} style={{ flex: 1 }}>{a().title}</T>
          <View style={{ height: panel ? 24 : 28, justifyContent: "center" }}><Icon name="chevron" size={panel ? 14 : 17} weight={2.4} tint={secondary()} /></View>
        </H>
        <If when={figures()} else={<If when={a().sub}><T t="subh" c={secondary()} lines={3}>{a().sub}</T></If>}>{(f) => <Figures of={f()} panel={panel} />}</If>
        <If when={best()?.says}>{(says) => <T testID="first-more" t="subh" c={ink()}>{says()}</T>}</If>
      </View>
      <If when={answers()[0]} else={<H><Button testID="first-look" size={panel ? "md" : "lg"} variant={panel ? "you" : "onYou"} grow={!panel} label={panel ? L("View details", "查看详情") : L("Take a look", "看看")} onPress={() => d.pick(route())} /></H>}>{(a) => panel ? (
        <H gap={8} style={{ flexWrap: "wrap" }}>
          {button(a, "first-yes")}
          <Each of={answers().slice(1)} key={(x) => x.id}>{(x) => button(x, `first-${x().id}`)}</Each>
        </H>
      ) : (
        <V gap={10}>
          <H>{button(a, "first-yes")}</H>
          <If when={answers().length > 1}><H gap={10} style={{ flexWrap: "wrap" }}><Each of={answers().slice(1)} key={(a) => a.id}>{(a) => button(a, `first-${a().id}`)}</Each></H></If>
        </V>
      )}</If>
    </View>
  );
}
/** "50 / 50" as the number to show large and what follows it. */
export const figure = (v: string | number, unit?: string) => { const text = typeof v === "number" ? amount(v) : v, [, n, rest] = text.match(/^([\d.,%+-]+)\s*(.*)$/) ?? ["", text, ""]; return { n, rest: [rest, unit].filter(Boolean).join(" ") }; };
function Figures(props: { of: NonNullable<ReturnType<typeof cardProof>>; panel: boolean }) {
  const b = props.of, ink = () => props.panel ? colors.text : colors.onYou;
  if (b.type === "checks") return <T t="subh" c={ink()}>{checkLine(b)}</T>;
  const one = (v: string | number, label: string, unit?: string, dim?: boolean) => {
    const f = figure(v, unit);
    return (
      <H gap={7} style={{ alignItems: "baseline", flexShrink: 1, maxWidth: "100%" }}>
        <T w={700} num lines={1} fit c={ink()} t="large" style={{ ...(!props.panel && { fontSize: 40, lineHeight: 44, letterSpacing: -1 }), opacity: dim ? 0.86 : 1, maxWidth: "75%" }}>{f.n}</T>
        <T t="subh" c={ink()} lines={1} style={{ flexShrink: 1 }}>{[f.rest, label].filter(Boolean).join(" ")}</T>
      </H>
    );
  };
  const title = b.type === "compare" ? [b.title, b.rows[0].label].filter(Boolean).join(" · ") : b.title;
  return (
    <V gap={4}>
      <H style={{ alignItems: "baseline", flexWrap: "wrap", columnGap: 24, rowGap: 4 }}>
        {b.type === "stats" ? b.items.slice(0, 2).map((x) => one(x.value, x.label, x.unit)) : <>{one(b.rows[0].from, b.from, b.rows[0].unit, true)}{one(b.rows[0].to, b.to, b.rows[0].unit)}</>}
      </H>
      <If when={title}><T t="subh" c={ink()}>{title}</T></If>
    </V>
  );
}

export function WaitingGroup(props: { desk: Desk; more?: boolean }) {
  const d = props.desk;
  const skills = () => props.more && d.skills.list() ? d.skills.list()!.filter((x) => x.pending).length : d.skills.pending();
  const count = () => d.waiting().length + skills();
  const first = () => d.waiting()[0]?.event?.kind === "decision" ? d.waiting()[0] : null;
  const rest = () => d.waiting().slice(first() ? 1 : 0);
  const panel = d.wide();
  // The next card takes the place of the one just answered: the second press of a double tap is not meant for it.
  let at = 0, shown: string | undefined;
  effect(() => { const id = first()?.id; if (shown !== undefined && id !== shown) at = Date.now(); shown = id; });
  return (
    <If when={count()}>
      <Group you={!panel} testID={props.more ? "still-waiting" : "needs-you"} title={props.more ? L(`${count()} still waiting for you`, `还有 ${count()} 件等你`) : panel ? L("Needs you", "等你决定") : undefined}
        trailing={panel ? <Count value={count()} /> : undefined}>
        <If when={first()}>{(w) => <Each of={[w()]} key={(x) => x.event!.id}>{(x) => <First desk={d} w={x()} settled={() => Date.now() - at > 500} />}</Each>}</If>
        <Each of={rest()} key={(w) => w.id}>
          {(w) => <Row you={!panel} testID={`waits-${w().id}`} lines={panel ? 2 : 1} go={panel} icon={asks(w()).icon} title={asks(w()).title} w={600} sub={asks(w()).sub} minHeight={64} onPress={() => d.pick({ name: "card", id: w().id })} />}
        </Each>
        <If when={skills()}><Row you={!panel} testID="skill-changes" lines={panel ? 2 : 1} go={panel} icon="skill" title={skillLine(skills())} w={600} sub={change(d)?.sub} minHeight={64} onPress={() => d.pick(change(d)?.route ?? { name: "skills" })} /></If>
      </Group>
    </If>
  );
}

/** The keys of a suggestion: they stand beside the row, which opens the task it came from, where every word of it stands. What cannot be read here is handed over only there. */
const nextKeys = (d: Desk, f: FollowUp) => (
  <H gap={2} style={{ flexShrink: 0, marginRight: -6 }}>
    <If when={briefly(f.line)} else={<Button testID={`next-look-${f.task.id}`} size="sm" label={L("Look", "看看")} accessibilityLabel={L(`Look: ${f.line}`, `看看：${f.line}`)} onPress={() => d.pick({ name: "task", id: f.task.id })} />}>
      <Button testID={`next-go-${f.task.id}`} size="sm" disabled={d.hub.offline()} label={L("Do it", "去做")} accessibilityLabel={L(`Do it: ${f.line}`, `去做：${f.line}`)} onPress={() => d.next.go(f)} />
    </If>
    <IconButton testID={`next-away-${f.task.id}`} icon="close" size="sm" tint={colors.muted} label={L(`Not now: ${f.line}`, `先不做：${f.line}`)} onPress={() => d.next.putAway(f)} />
  </H>
);
const nextTitle = () => L("Could follow", "可以接着做");

function Attention(props: { desk: Desk; model: ReturnType<typeof model> }) {
  const d = props.desk, m = props.model;
  return (
    <>
      <WaitingGroup desk={d} />
      <If when={m.wrong().length}>
        <Group title={L("Went wrong", "出了问题")} testID="problems">
          <Each of={m.wrong()} key={(p) => p.id}>{(p) => <Row testID={`problem-${p().id}`} lead={warn(p())} title={p().title} sub={p().detail} lines={d.wide() ? 2 : 1} subLines={d.wide() ? 3 : 1} go={!!p().route} onPress={p().route && (() => d.pick(p().route!))} />}</Each>
        </Group>
      </If>
      <If when={d.next.list().length}>
        <Group title={nextTitle()} testID="could-follow">
          <Each of={d.next.list()} key={(f) => f.id}>{(f) => <Row testID={`next-${f().task.id}`} title={briefly(f().line) || f().line} lines={2} sub={f().task.title} beside={nextKeys(d, f())} onPress={() => d.pick({ name: "task", id: f().task.id })} />}</Each>
        </Group>
      </If>
    </>
  );
}

export function TodayPage(props: { desk: Desk }) {
  const d = props.desk, m = model(d);
  effect(() => { if (d.skills.pending()) d.skills.open(); });
  const queued = () => <If when={m.queued().length > LINE} else={<Each of={m.queued()} key={(t) => t.id}>{(t) => <Row testID={`queued-${t().id}`} lead={mark("clock")} title={t().title} lines={2} trail={L("in line", "排队")} go onPress={() => d.pick({ name: "task", id: t().id })} />}</Each>}><Row {...line(m.queued().length)} go onPress={() => d.open(WAITING)} /></If>;
  return (
    <Screen testID="today" root head="huge" title={L("Today", "今天")} heading={m.title()} sub={m.sub()} actions={<><BarButton testID="search" icon="search" label={L("Search", "搜索")} onPress={d.search} /><If when={platform.os === "web"}><BarButton testID="settings" icon="settings" label={L("Settings", "设置")} onPress={() => d.openSettings()} /></If></>}>
      <Attention desk={d} model={m} />
      <If when={m.running().length || m.queued().length}>
        <View testID="under-way" style={{ gap: 10 }}>
          <If when={!d.waits() && !m.wrong().length && !d.next.list().length && m.running().length}><View style={{ position: "absolute", right: 20, top: -34 }}><BigCap size={78} paper /></View></If>
          <If when={!d.waits() && asTiles(m.running())} else={
            <Group title={L("Under way", "进行中")}>
              <Each of={m.running()} key={(t) => t.id}>{(t) => runningRow(d, t())}</Each>
              {queued()}
            </Group>
          }>
            <GroupHead title={L("Under way", "进行中")} />
            <Running d={d} tasks={m.running()} />
            <If when={m.queued().length}><Group>{queued()}</Group></If>
          </If>
        </View>
      </If>
      <If when={m.s()}>
        <Group title={L("Done", "已完成")} trailing={m.today() ? L(`${m.today()} today`, `今天 ${m.today()}`) : undefined} testID="results">
          <Each of={m.done().slice(0, 3)} key={(t) => t.id}>{(t) => <Row testID={`done-${t().id}`} lead={mark("check")} title={t().title} lines={2} sub={!d.waits() ? t().summary || t().runs?.at(-1)?.summary : undefined} trail={ago(t().updated)} go onPress={() => d.pick({ name: "task", id: t().id })} />}</Each>
          <Row testID="open-tasks" icon="layers" title={L("All tasks", "全部任务")} go onPress={() => d.open({ name: "tasks" })} />
          <Row testID="open-reports" icon="document" title={L("Reports", "报告")} go onPress={() => d.open({ name: "reports" })} />
        </Group>
      </If>
    </Screen>
  );
}

// ---------------------------------------------------------------- desktop

type Today = ReturnType<typeof model>;
function taskTable(d: Desk, m: Today) {
  const jobs = computed(() => ({
    running: m.running(),
    queued: m.queued(),
    done: results(m.s(), Infinity),
  }));
  const group = () => d.workspace.group() ?? (jobs().running.length ? "running" : jobs().queued.length ? "queued" : jobs().done.length ? "done" : "running");
  const rows = () => jobs()[group()];
  const projects = computed(() => {
    const names = new Map<string, string>(), refs = new Map<string, string>();
    for (const c of d.projects.list()) {
      names.set(c.slug, c.name);
      for (const id of c.refs ?? c.items.map((i) => i.id)) if (!refs.has(id)) refs.set(id, c.name);
    }
    return { names, refs };
  });
  const project = (t: TaskInfo) => {
    const slug = t.channels?.[0];
    return (slug ? projects().names.get(slug) ?? slug : projects().refs.get(t.id)) ?? "";
  };
  const title = (t: TaskInfo) => project(t) ? bare(t.title, project(t)) : t.title;
  const trail = (t: TaskInfo) => group() === "running" ? since(t.started) : group() === "queued" ? ago(t.created ?? t.updated) : ago(t.finished ?? t.updated);
  const lead = () => group() === "running" ? ring() : mark(group() === "queued" ? "clock" : "check");
  const pick = (t: TaskInfo) => {
    d.workspace.group.set(group());
    d.pick({ name: "task", id: t.id });
  };
  return { d, jobs, rows, group, project, title, trail, lead, pick };
}
type Table = ReturnType<typeof taskTable>;

function TaskTabs(props: { table: Table; compact?: boolean }) {
  const t = props.table, compact = props.compact;
  const count = (key: TaskGroup) => compact ? undefined : t.jobs()[key].length;
  const choose = (key: TaskGroup) => {
    t.d.workspace.group.set(key);
    const first = t.jobs()[key][0];
    if (compact && first && t.d.top().name === "task") t.pick(first);
  };
  return (
    <Segmented<TaskGroup> label={L("Task status", "任务状态")} fill={compact} value={t.group()} onChange={choose}
      options={[
        { value: "running", testID: "today-running", label: L("Running", "进行中"), count: count("running") },
        { value: "queued", testID: "today-queued", label: L("Queued", "排队"), count: count("queued") },
        { value: "done", testID: "today-done", label: L("Done", "已完成"), count: count("done") },
      ]} />
  );
}
function TaskRows(props: { table: Table; compact?: boolean; narrow?: boolean }) {
  const x = props.table, d = x.d;
  const blank = () => x.group() === "running" ? L("Nothing running", "没有进行中的任务") : x.group() === "queued" ? L("Nothing in line", "没有排队的任务") : L("No recent results", "最近没有完成的任务");
  const rows = () => (
    <Each of={x.rows()} key={(t) => t.id}>{(t) => props.compact ? (
      <TaskPick testID={`${x.group()}-${t().id}`} lead={x.lead()} title={x.title(t())} lines={2} sub={x.project(t()) || t().host || t().id} trail={x.trail(t())}
        selected={d.selected({ name: "task", id: t().id })} onPress={() => x.pick(t())} />
    ) : (
      <Row testID={`${x.group()}-${t().id}`} lead={x.lead()} title={x.title(t())} lines={2} minHeight={46}
        end={<H gap={props.narrow ? 0 : 10} style={props.narrow ? { flexDirection: "column", alignItems: "flex-end" } : {}}>
          <T t="subh" lines={1} c={colors.muted} align={props.narrow ? "right" : undefined} style={{ width: 80 }}>{x.project(t()) || t().host || ""}</T>
          <T t="subh" num align="right" lines={1} c={colors.muted} style={{ width: 72 }}>{x.trail(t())}</T>
        </H>} go onPress={() => x.pick(t())} />
    )}</Each>
  );
  return (
    <If when={x.rows().length} else={<T t="subh" c={colors.muted} align="center" style={{ paddingVertical: 22 }}>{blank()}</T>}>
      {props.compact ? <ListGroup>{rows()}</ListGroup> : <Card>{rows()}</Card>}
    </If>
  );
}

/** Only while something is open. Back leads to the same status and scroll position in the overview. */
export function TodayList(props: { desk: Desk }) {
  const d = props.desk, m = model(d), x = taskTable(d, m);
  effect(() => { if (d.skills.pending()) d.skills.open(); });
  const row = (r: Route) => ({ selected: d.selected(r), onPress: () => d.pick(r) });
  // A queued task can start or finish while its page is open. Keep the selection with it.
  const selectedGroup = computed(() => {
    const current = d.top();
    if (current.name !== "task" || !d.selected(current)) return;
    return (["running", "queued", "done"] as const).find((key) => x.jobs()[key].some((t) => t.id === current.id));
  });
  effect(() => { const group = selectedGroup(); if (group) d.workspace.group.set(group); });
  const selected = () => x.rows().find((t) => d.selected({ name: "task", id: t.id }))?.id;
  return (
    <ListColumn testID="today-list" title={L("Today", "今天")} {...d.workspace.scroll("today-list")}
      bar={<>
        <TaskSteps desk={d} rows={x.rows()} id={selected()} pick={x.pick} />
        <BarButton testID="search" icon="search" label={L("Search", "搜索")} shortcut="⌘K" onPress={d.search} />
      </>}>
      <If when={d.waits()}>
        <ListGroup you testID="needs-you">
          <Each of={d.waiting()} key={(w) => w.id}>{(w) => <ListRow you testID={`waits-${w().id}`} icon={asks(w()).icon} title={asks(w()).title} sub={asks(w()).sub} {...row({ name: "card", id: w().id })} />}</Each>
          <If when={d.skills.pending()}><ListRow you testID="skill-changes" icon="skill" title={skillLine(d.skills.pending())} sub={change(d)?.sub} {...row(change(d)?.route ?? { name: "skills" })} /></If>
        </ListGroup>
      </If>
      <If when={m.wrong().length}>
        <ListGroup title={L("Went wrong", "出了问题")} testID="problems">
          <Each of={m.wrong()} key={(p) => p.id}>{(p) => <ListRow testID={`problem-${p().id}`} lead={warn(p())} title={p().title} sub={p().detail} {...(p().route ? row(p().route!) : {})} />}</Each>
        </ListGroup>
      </If>
      <If when={d.next.list().length}>
        <ListGroup title={nextTitle()} testID="could-follow">
          <Each of={d.next.list()} key={(f) => f.id}>{(f) => <ListRow testID={`next-${f().task.id}`} title={briefly(f().line) || f().line} lines={2} sub={f().task.title} beside={nextKeys(d, f())} {...row({ name: "task", id: f().task.id })} />}</Each>
        </ListGroup>
      </If>
      <If when={m.s()}>
        <TaskTabs table={x} compact />
        <TaskRows table={x} compact />
        <ListGroup>
          <ListRow testID="open-tasks" icon="layers" title={L("All tasks", "全部任务")} w={400} {...row({ name: "tasks" })} />
          <ListRow testID="open-reports" icon="document" title={L("Reports", "报告")} w={400} {...row({ name: "reports" })} />
        </ListGroup>
      </If>
    </ListColumn>
  );
}
/** Open a waiting decision directly. Ordinary tasks only open on request. */
export const firstToday = (d: Desk): Route | null => {
  // The feed can arrive first and still contain questions the primary has withdrawn.
  if (!d.hub.status() || untracked(() => written(d.boxes.of("today")))) return null;
  const w = d.waiting()[0];
  if (w) return { name: "card", id: w.id };
  return d.skills.pending() ? change(d)?.route ?? null : null;
};

/** Later leaves the question open and goes on to the one after it, from the last to the first. After an answer a window takes the first waiting item. */
export function nextToday(d: Desk, except: string) {
  if (!d.wide() || !d.selected(d.top())) return d.back();
  const all = [...d.waiting().map((w) => ({ name: "card", id: w.id }) as const), ...(d.skills.list() ?? []).filter((s) => s.pending).map((s) => ({ name: "change", id: s.id, version: s.pending }) as const)];
  const next = all[(all.findIndex((x) => x.id === except) + 1) % all.length];
  if (next && next.id !== except) d.pick(next);
  else d.back();
}

/** One or two jobs have room for a card each; more would leave cards of different sizes and cut titles, so they are rows. */
const asTiles = (tasks: TaskInfo[]) => tasks.length > 0 && tasks.length <= 2;
const runningRow = (d: Desk, t: TaskInfo) => <Row testID={`running-${t.id}`} lead={ring()} title={t.title} lines={2} sub={doing(t.activity) ? <Live>{doing(t.activity)}</Live> : t.host} trail={since(t.started)} go onPress={() => d.pick({ name: "task", id: t.id })} />;
function Running(props: { d: Desk; tasks: TaskInfo[] }) {
  const d = props.d;
  return (
    <H gap={10} style={{ flexWrap: "wrap", alignItems: "stretch" }}>
      <Each of={props.tasks} key={(x) => x.id}>{(t) => {
        const live = () => doing(t().activity);
        const time = () => since(t().started).split(" ");
        const host = () => [t().host, t().cli && cliName(t().cli!)].filter(Boolean).join(" · ");
        return (
          <View testID={`running-${t().id}`} role="button" accessibilityLabel={[t().title, host(), since(t().started), live()].filter(Boolean).join(" · ")}
            onPress={() => d.pick({ name: "task", id: t().id })} hoverStyle={{ opacity: 0.86 }} activeStyle={{ opacity: 0.7 }} focusStyle={focusRing()}
            style={{ flexGrow: 1, flexBasis: "46%", minWidth: 0 }}>
            <Card testID="running-card" style={{ flexGrow: 1 }}>
              <V gap={dense() ? 12 : 8} style={{ padding: 16 }}>
                <H gap={8}>{ring()}
                  <T t="foot" c={colors.muted} align="right" lines={1} style={{ flex: 1 }}>{t().host}</T>
                </H>
                <If when={t().started}><H gap={5} style={{ alignItems: "baseline" }}>
                  <T t={/^\d+$/.test(time()[0]) ? "huge" : "title2"} num>{time()[0]}</T>
                  <T t="subh" c={colors.muted}>{time().slice(1).join(" ")}</T>
                </H></If>
                <T t="head" lines={2}>{t().title}</T>
                <If when={live()}><Live t={dense() ? "title3" : "subh"}>{live()}</Live></If>
              </V>
            </Card>
          </View>
        );
      }}</Each>
    </H>
  );
}

export function TodaySummary(props: { desk: Desk }) {
  const d = props.desk;
  return (
    <If when={d.top().name === "today"}>
      <If when={d.hub.status()} else={<Screen title={L("Today", "今天")}><T c={colors.muted}>{L("Loading…", "读取中…")}</T></Screen>}><Summary d={d} /></If>
    </If>
  );
}

function Summary(props: { d: Desk }) {
  const d = props.d, m = model(d), box = "today", job = jobModel(d.hub.status, d.boxes.of(box).runModel);
  effect(() => { if (!untracked(d.settings.view)) d.settings.load(); });
  effect(() => { if (d.skills.pending()) d.skills.open(); });
  const x = taskTable(d, m);
  const online = () => (m.s()?.hosts ?? []).filter((h) => !h.primary || m.s()?.hub?.online !== false).length;
  const next = computed(() => {
    const now = Date.now(), starts = nextBy(d, fleetClock(d.settings.view()?.effective.tz), now);
    return (d.settings.view()?.effective.routines ?? []).filter((x) => x.task !== false).map((x) => ({ ...x, at: starts(x) ?? 0 })).filter((x) => x.at > now)
      .sort((x, y) => x.at - y.at).slice(0, 3).map((x) => ({ ...x, next: new Date(x.at).toISOString() }));
  });
  const when = (iso: string) => {
    const minutes = Math.ceil((Date.parse(iso) - Date.now()) / 60_000);
    if (minutes < 60) return L(`In ${minutes} min`, `${minutes} 分钟后`);
    if (dayKey(iso) === dayKey(new Date().toISOString())) return L(`Today ${timeOf(iso)}`, `今天 ${timeOf(iso)}`);
    if (dayKey(iso) === dayKey(new Date(Date.now() + 86400000).toISOString())) return L(`Tomorrow ${timeOf(iso)}`, `明天 ${timeOf(iso)}`);
    return dateTimeOf(iso);
  };
  // Measure the workspace, which also changes when the sidebar folds. Keep one composer and one task
  // list mounted as the window changes size, so a draft and the current selection stay in place.
  const width = signal(0);
  const attention = () => d.waits() || m.wrong().length || d.next.list().length;
  const split = () => width() >= 748 && !!(attention() || next().length);
  const upcoming = () => (
    <If when={next().length}>
      <Group title={L("Upcoming automations", "即将运行的自动化")} testID="up-next">
        <Each of={next()} key={(x) => x.name}>{(x) =>
          <Row testID={`next-${x().name}`} title={automationTitle(x())} lines={2} sub={everyLabel(x().every)} trail={when(x().next!)}
            label={`${when(x().next!)} · ${automationTitle(x())} · ${everyLabel(x().every)}`} onPress={() => d.open({ name: "automation", id: x().name })} />}</Each>
      </Group>
    </If>
  );
  return (
    <Screen testID="today-summary" width={1120} title={L("Today", "今天")} sub={weekday(new Date())} {...d.workspace.scroll("today")}
      actions={<>
        <T t="subh" c={colors.muted} num>{L(`${online()} ${online() === 1 ? "machine" : "machines"} online`, `${online()} 台机器在线`)}</T>
        <BarButton testID="search" icon="search" label={L("Search", "搜索")} shortcut="⌘K" onPress={d.search} />
      </>}>
      <View onLayout={({ bounds }) => width.set(bounds.size.width)} style={{ width: "100%" }}>
        <View style={{ width: "100%", maxWidth: split() ? "100%" : 740, alignSelf: "center", gap: 22, flexDirection: split() ? "row-reverse" : "column" }}>
          <If when={split() || attention()}>
            <V testID="today-context" gap={20} style={split() ? { width: "33%", minWidth: 256, maxWidth: 336 } : {}}>
              <Attention desk={d} model={m} />
              <If when={split()}>{upcoming()}</If>
            </V>
          </If>
          <V testID="today-work" gap={20} style={split() ? { flex: 1 } : {}}>
            <Composer desk={d} box={box} commands placeholder={L("Hand over a job…", "交代一件事…")}
              runModel={job.value()} tools={<JobModelPick job={job} testID="today-model" />} />
            <V gap={10}>
              <H gap={8} style={{ flexWrap: "wrap", justifyContent: "space-between" }}>
                <TaskTabs table={x} />
                <H gap={6}>
                  <BarButton testID="open-tasks" text={L("All tasks", "全部任务")} label={L("All tasks", "全部任务")} onPress={() => d.open({ name: "tasks" })} />
                  <BarButton testID="open-reports" icon="document" label={L("Reports", "报告")} onPress={() => d.open({ name: "reports" })} />
                </H>
              </H>
              <TaskRows table={x} narrow={split() && width() < 820} />
            </V>
            <If when={!split()}>{upcoming()}</If>
          </V>
        </View>
      </View>
    </Screen>
  );
}
