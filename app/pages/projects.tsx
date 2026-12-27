// Projects are channels on the wire. The list uses the pushed status and the projects the sidebar already has.
import { cleanup, computed, effect, type JSX, signal, untracked, View } from "nsh";
import { readBlocks } from "../blocks";
import type { Channel } from "../channels";
import { Composer } from "../composer";
import { cardFor, Conversation } from "../conversation";
import type { Desk, Route } from "../desk";
import { dayKey, doing, isQueued, needsLabel, type TaskInfo } from "../hub";
import { L } from "../i18n";
import { askLine, shortGitHubRefs } from "../message";
import { ModelPick } from "../model-pick";
import { ago, Empty, failure, Problem, since, stateText } from "../parts";
import { isRead } from "../read";
import { BarButton, Big, Button, Card, colors, corner, dense, Dot, focusRing, Group, H, Icon, ListColumn, ListRow, Live, Nothing, Ring, Row, Screen, SearchField, Segmented, size, soft, T, touch, V, well } from "../ui";
import { Details, type Form, newProject, ProjectForm, validDate } from "./project-about";
import { asks } from "./today";

/** With more projects than this in work, a phone lists them as rows, so that all are seen at once. */
const FEW = 3;
/** The open tasks a phone shows before the rest is asked for. */
const OPEN = 5;
const ORDER = ["blocked", "proposed", "active", "waiting", "parked", "nohost", "inbox"];
const byState = (t: TaskInfo) => ORDER.indexOf(t.state ?? "");
const byTime = (a: TaskInfo, b: TaskInfo) => (b.updated ?? "").localeCompare(a.updated ?? "");
const weekday = (day: number) => L(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][day], "周" + "日一二三四五六"[day]);

/** Compare local calendar days, not the number of hours until midnight. */
function deadline(due?: string) {
  if (!due || !validDate(due)) return null;
  const now = new Date(), days = (Date.parse(due) - Date.parse(dayKey(now.toISOString()))) / 86400000;
  const text = days < 0 ? L(`${-days} ${days === -1 ? "day" : "days"} overdue`, `已过 ${-days} 天`) : days ? L(`${days} ${days === 1 ? "day" : "days"} left`, `还有 ${days} 天`) : L("Due today", "今天到期");
  return { text, days, start: now.getDay(), week: days > 0 && days <= 6 };
}
type Deadline = NonNullable<ReturnType<typeof deadline>>;

function Days(props: { end: Deadline }) {
  const e = () => props.end;
  return (
    <H testID="due-week" style={{ padding: 3, borderRadius: 18, ...well() }}>
      <Each of={Array.from({ length: e().days + 1 }, (_, i) => i)}>{(i) => {
        const last = () => i() === e().days;
        return (
          <V gap={4} style={{ flex: 1, minHeight: dense() ? 56 : 50, alignItems: "center", justifyContent: "center", borderRadius: 15, ...(last() ? soft() : {}) }}>
            <T t="cap" w={last() || !i() ? 600 : 400} c={i() && !last() ? colors.muted : colors.text}>{!dense() && !i() ? L("Today", "今天") : weekday((e().start + i()) % 7)}</T>
            <View style={{ height: 16, justifyContent: "center" }}>
              <If when={last()} else={<If when={dense() && !i()} else={<Dot size={i() ? 4 : 8} c={i() ? colors.faint : colors.text} />}><T t="cap">{L("Today", "今天")}</T></If>}>
                <Icon name="flag" size={15} tint={colors.text} weight={2} />
              </If>
            </View>
          </V>
        );
      }}</Each>
    </H>
  );
}

function work(d: Desk, c: Channel) {
  const s = d.hub.status(), refs = new Set(c.refs ?? c.items.map((i) => i.id));
  const tasks = new Map<string, TaskInfo>();
  // a project's items name the folder a task is in, and cancelled ones are filed under "rejected"
  for (const i of c.items) if (i.kind === "task") tasks.set(i.id, { ...i, state: i.state === "rejected" ? "cancelled" : i.state, agent: "" });
  for (const t of [...(s?.recent ?? []), ...(s?.active ?? []).map((t) => ({ ...t, state: "active" }))]) {
    if (t.channels?.includes(c.slug) ?? refs.has(t.id)) tasks.set(t.id, t);
  }
  const all = [...tasks.values()].sort(byTime);
  const running = all.filter((t) => t.state === "active"), queued = all.filter((t) => isQueued(t.state));
  const done = all.filter((t) => t.state === "done");
  const waits = d.waiting().filter((w) => refs.has(w.id) || refs.has(w.task ?? "") || w.event?.channel === c.slug);
  // a card that waits is said to wait, not to be unread as well
  const unread = Math.max(0, d.projects.unread(c) - waits.filter((w) => w.event && !isRead(w.event, d.reads.state()) && (refs.has(w.id) || w.event.channel === c.slug)).length);
  // the server lists only the latest of a long history: the finished ones among those are no number of the project's
  const n = [running.length, queued.length, ...(c.count > c.items.length ? [] : [done.length])];
  const words = {
    waiting: waits.length ? L(`${waits.length} waiting for you`, `${waits.length} 件等你决定`) : "",
    running: n[0] ? L(`${n[0]} running`, `${n[0]} 件在做`) : "", queued: n[1] ? L(`${n[1]} in line`, `${n[1]} 件排队`) : "", done: n[2] ? L(`${n[2]} done`, `${n[2]} 件做完了`) : "",
    unread: unread ? L(`${unread} unread`, `${unread} 条未读`) : "",
  };
  return { all, running, done, waits, numbers: n, words, end: deadline(c.due) };
}
type Work = ReturnType<typeof work>;

const stated = (w: Work) => [w.words.running, w.words.queued, w.words.done].filter(Boolean);
/** A title without the project's own name in front, where every row beside it would begin the same. */
const bare = (title: string, name: string) => (title.toLowerCase().startsWith(name.toLowerCase()) && title.slice(name.length).match(/^\s*[:：]\s*(\S.*)$/s)?.[1]) || title;

/** Only a result's own comparison, with bars only for two nonnegative numbers in the same unit. */
function comparison(d: Desk, slug: string, id: string) {
  const e = d.hub.events().findLast((e) => e.ref === id && !e.thread && (!e.channel || e.channel === slug) && e.kind === "notice" && e.blocks);
  const b = readBlocks(e?.blocks).blocks.find((b) => b.type === "compare");
  if (!b) return null;
  const r = b.rows[0], values = [r.from, r.to];
  const max = values.every((v) => typeof v === "number" && v >= 0) ? Math.max(Number(r.from), Number(r.to)) : 0;
  return { label: r.label, rows: values.map((v, i) => ({ name: i ? b.to : b.from, text: [v, r.unit].filter((s) => s !== undefined).join(" "), pct: max ? Number(v) / max * 100 : null })) };
}

function Figures(props: { data: NonNullable<ReturnType<typeof comparison>> }) {
  const rows = () => props.data.rows;
  return (
    <V testID="project-figures" gap={6} style={{ marginTop: 10 }}>
      <Each of={rows()}>{(r, i) => (
        <H gap={12} style={{ flexDirection: dense() && r().pct !== null ? "row-reverse" : "row" }}>
          <If when={r().pct !== null} else={<T t="subh" c={colors.muted} style={{ flex: 1 }}>{r().name}</T>}>
            <View style={{ flex: 1, height: dense() ? 10 : 16, borderRadius: corner.item, overflow: "hidden", ...(i() ? well() : {}) }}>
              <View style={{ width: `${r().pct ?? 0}%`, height: "100%", borderRadius: corner.item, backgroundColor: i() ? colors.text : colors.press }} />
            </View>
          </If>
          <T t={dense() ? "huge" : "subh"} label={`${props.data.label} · ${r().name} ${r().text}`} w={i() ? 700 : 400} num align="right" c={i() ? colors.text : colors.muted} style={{ minWidth: dense() ? 110 : 66, maxWidth: "55%" }}>{r().text}</T>
        </H>
      )}</Each>
    </V>
  );
}

function Result(props: { desk: Desk; project: Channel; task: TaskInfo; figures: ReturnType<typeof comparison> }) {
  const t = () => props.task, f = () => props.figures;
  return (
    <Row testID="project-result" label={[t().title, f()?.label, ...(f()?.rows.map((r) => `${r.name} ${r.text}`) ?? [])].filter(Boolean).join(" · ")}
      onPress={() => props.desk.open({ name: "task", id: t().id })} title={<V style={{ paddingVertical: 5 }}>
        <H gap={10}>
          <If when={props.desk.wide()}><Icon name="check" size={16} tint={colors.muted} /></If>
          <T t="row" lines={2} style={{ flex: 1 }}>{bare(t().title, props.project.name)}</T>
          <T t="subh" num c={colors.muted}>{[ago(t().updated), props.desk.wide() ? t().host : ""].filter(Boolean).join(" · ")}</T>
          <If when={props.desk.wide()}><Icon name="chevron" size={15} tint={colors.faint} /></If>
        </H>
        <If when={f()}>{(data) => <Figures data={data()} />}</If>
      </V>} />
  );
}

function Running(props: { desk: Desk; project: Channel; task: TaskInfo; big?: boolean }) {
  const d = props.desk, t = () => props.task, title = () => bare(t().title, props.project.name);
  const duration = () => since(t().started), number = () => duration().match(/^\d+/)?.[0];
  const where = () => [duration().slice(number()?.length ?? 0).trim(), t().host ? L(`on ${t().host}`, `在 ${t().host} 上`) : ""].filter(Boolean).join(L(" ", "，"));
  const ring = () => <Ring size={dense() ? 17 : 20} />;
  return (
    <Row testID="task-row" lead={props.big ? undefined : ring()} go={!props.big} onPress={() => d.open({ name: "task", id: t().id })}
      label={[t().title, duration(), t().host, doing(t().activity)].filter(Boolean).join(" · ")}
      title={props.big ? <H gap={12}>
        <V style={{ width: 28, alignItems: "center" }}>{ring()}</V>
        <T t="title2" lines={2} style={{ flex: 1 }}>{title()}</T>
        <Icon name="chevron" size={18} tint={colors.faint} />
      </H> : <T t="row" lines={2}>{title()}</T>} minHeight={props.big ? 136 : dense() ? 54 : 66}
      trail={props.big ? undefined : [dense() ? t().host : "", duration()].filter(Boolean).join(" · ")}
      below={<V gap={3} style={{ marginLeft: props.big ? 40 : 0 }}>
        <If when={props.big && (number() || where())}>
          <H gap={10} style={{ alignItems: "baseline", marginTop: 4 }}>
            <If when={number()}><T t="huge" num>{number()}</T></If>
            <T t="subh" c={colors.muted} lines={2} style={{ flex: 1 }}>{where()}</T>
          </H>
        </If>
        <If when={doing(t().activity)}>{(s) => <Live lines={props.big ? 3 : 1}>{s()}</Live>}</If>
      </V>} />
  );
}

const waitingLine = (m: Work) => <If when={m.words.waiting}><T t="subh" w={600} c={colors.youText}>{m.words.waiting}</T></If>;

/** `brief`: one of many on a phone, as a row. */
function ProjectCard(props: { desk: Desk; project: Channel; brief?: boolean }) {
  const d = props.desk, c = () => props.project, m = computed(() => work(d, c()));
  const route = (): Route => ({ name: c().status === "archived" ? "about" : "project", slug: c().slug });
  const pick = () => d.pick(route());
  const label = () => [c().name, m().words.waiting, c().goal, m().end?.text, ...stated(m()), m().words.unread].filter(Boolean).join(" · ");
  if (c().status === "archived") return (
    <Row testID={`project-${c().slug}`} title={c().name} label={label()} sub={<>{waitingLine(m())}<If when={m().words.running || c().goal}>{(s) => <T t="subh" c={colors.muted} lines={1}>{s()}</T>}</If></>}
      trail={ago(c().last_activity)} go onPress={pick} />
  );
  const first = () => m().running[0], last = () => m().done[0];
  const figures = computed(() => last() && comparison(d, c().slug, last().id));
  const rest = () => [m().words.queued, m().words.unread, m().end?.text].filter(Boolean).join(" · ");
  if (props.brief) return (
    <Row testID={`project-${c().slug}`} label={label()} onPress={pick} minHeight={64}
      title={<V gap={1} style={{ paddingVertical: 3 }}>
        <H gap={8}>
          <T t="row" w={600} lines={1} style={{ flex: 1 }}>{c().name}</T>
          <T t="subh" c={colors.muted} num>{ago(c().last_activity)}</T>
          <Icon name="chevron" size={16} weight={2.4} tint={colors.faint} />
        </H>
        {waitingLine(m())}
        <If when={first()} else={<If when={last() ? L(`Last done: ${bare(last().title, c().name)}`, `刚做完：${bare(last().title, c().name)}`) : c().goal}>{(s) => <T t="subh" c={colors.muted} lines={1}>{s()}</T>}</If>}>
          <H gap={7}><Ring size={14} /><T t="subh" lines={1} style={{ flex: 1 }}>{m().running.map((t) => bare(t.title, c().name)).join(L(", ", "、"))}</T></H>
        </If>
        <If when={rest()}><T t="subh" c={colors.muted} lines={1} num>{rest()}</T></If>
      </V>} />
  );
  if (d.wide()) return (
    <Card>
      <ListRow testID={`project-${c().slug}`} selected={d.selected(route())} label={label()} onPress={pick}
        title={<V gap={3} style={{ padding: 4 }}>
          <H gap={8}>
            <T t="head" lines={2} style={{ flex: 1 }}>{c().name}</T>
            <T t="subh" c={colors.muted} num>{ago(c().last_activity)}</T>
          </H>
          {waitingLine(m())}
          <If when={c().goal}><T t="subh" c={colors.muted} lines={2}>{c().goal}</T></If>
          <If when={first() || rest()}>
            <H gap={6} style={{ flexWrap: "wrap", marginTop: 6 }}>
              <If when={first()}><Ring size={14} /><T t="cap" style={{ marginRight: 6 }}>{m().words.running}</T></If>
              <If when={m().words.queued}><Icon name="clock" size={14} tint={colors.muted} /><T t="cap" style={{ marginRight: 6 }}>{m().words.queued}</T></If>
              <If when={m().words.unread}><T t="cap" c={colors.muted}>{m().words.unread}</T></If>
              <If when={m().end}>{(e) => <T t="cap" w={600} num align="right" style={{ flex: 1 }}>{e().text}</T>}</If>
            </H>
          </If>
        </V>} />
    </Card>
  );
  return (
    <V gap={18}>
      <Card>
        <Row testID={`project-${c().slug}`} label={label()} onPress={pick}
          title={<V gap={3} style={{ paddingVertical: 7 }}>
            <H gap={8}><T t="title" lines={2} style={{ flex: 1 }}>{c().name}</T><Icon name="chevron" size={18} tint={colors.faint} weight={2.4} /></H>
            {waitingLine(m())}
            <H gap={10}>
              <T t="subh" c={colors.muted} lines={2} style={{ flex: 1 }}>{c().goal}</T>
              <If when={m().end}>{(e) => <T t="subh" num w={600}>{e().text}</T>}</If>
            </H>
            <If when={m().words.unread}><T t="subh" c={colors.muted} num>{m().words.unread}</T></If>
            <If when={m().end?.week}><View style={{ paddingTop: 12 }}><Days end={m().end!} /></View></If>
          </V>} />
        <Each of={m().running} key={(t) => t.id}>{(t) => <Running desk={d} project={c()} task={t()} />}</Each>
        <If when={stated(m()).length}><Row label={stated(m()).join(" · ")} onPress={pick} minHeight={54} title={<H testID={`counts-${c().slug}`}>
          <Each of={m().numbers}>{(n, i) => (
            <H gap={6} style={{ flex: 1, justifyContent: "center", alignItems: "baseline", borderLeftWidth: i() ? 0.75 : 0, borderLeftColor: colors.line }}>
              <T t="title2" num>{String(n())}</T>
              <T t="subh" c={colors.muted} style={{ flexShrink: 1 }}>{[L("running", "在做"), L("in line", "排队"), L("done", "做完")][i()]}</T>
            </H>
          )}</Each>
        </H>} /></If>
      </Card>
      <If when={last()}>{(t) => (
        <Group testID={`last-${c().slug}`} title={L("Last done", "刚做完")}>
          <Result desk={d} project={c()} task={t()} figures={figures()} />
        </Group>
      )}</If>
    </V>
  );
}

export const firstProject = (d: Desk): Route | null => {
  const c = d.projects.list().find((c) => c.status === "active");
  return c ? { name: "project", slug: c.slug } : null;
};

export function ProjectsPage(props: { desk: Desk }) {
  const d = props.desk, form = signal<Form | null>(null), query = signal(""), expanded = signal(false);
  const asked = () => query().trim().toLowerCase();
  const found = (status: Channel["status"]) => d.projects.list().filter((c) => c.status === status && `${c.name}\n${c.goal}`.toLowerCase().includes(asked()));
  const active = computed(() => found("active")), archived = computed(() => found("archived"));
  const show = () => expanded() || !!asked();
  const many = () => !d.wide() && active().length > 0 && d.projects.list().filter((c) => c.status === "active").length > FEW; // a search does not change the look
  const title = () => L("Projects", "项目"), create = () => L("New project", "新建项目");
  const make = () => { d.settings.load(); form.set(newProject()); };
  const bar = () => <BarButton testID="new-project" icon="plus" label={create()} onPress={make} />;
  const big = () => {
    const n = active().length;
    return n ? L(`${n} active ${n === 1 ? "project" : "projects"}`, `${n} 个项目在做`) : title();
  };
  const sub = () => {
    const at = ago(active()[0]?.last_activity);
    return at ? L(`${weekday(new Date().getDay())} · Active ${at}`, `${weekday(new Date().getDay())} · ${at}有动静`) : undefined;
  };
  const body = () => <>
    <If when={d.projects.list().length > 8 || query()}>
      <SearchField testID="project-search" value={query()} onChange={query.set} onSubmit={() => {}} onClear={() => query.set("")} placeholder={L("Search by name or goal", "搜索名称或目标")} clearLabel={L("Clear search", "清除搜索")} />
    </If>
    <If when={!d.projects.list().length && d.projects.error() !== ""} else={
      <>
        <V testID="projects-active" gap={d.wide() ? 12 : 22}>
          <If when={many()} else={<Each of={active()} key={(c) => c.slug}>{(c) => <ProjectCard desk={d} project={c()} />}</Each>}>
            <Card><Each of={active()} key={(c) => c.slug}>{(c) => <ProjectCard desk={d} project={c()} brief />}</Each></Card>
          </If>
          <If when={!active().length && !(asked() && archived().length)}>
            <Nothing title={asked() ? L("No project matches", "没有匹配的项目") : archived().length ? L("No active projects", "没有在做的项目") : L("No projects yet", "还没有项目")}
              text={asked() ? undefined : L("Keep the goal, notes and tasks of a longer job together.", "长期的事分开管，各有目标、说明和任务。")} />
          </If>
        </V>
        <If when={!d.wide() || archived().length}>
          <Group testID="projects-archived">
            <If when={!asked()}>
              <Row testID="show-archived" icon="archive" title={L("Archived", "已归档")} trail={archived().length ? String(archived().length) : L("None", "没有")}
                end={<Icon name={expanded() ? "chevron-up" : "chevron-down"} size={16} tint={colors.muted} />} onPress={() => expanded.update((v) => !v)} />
            </If>
            <If when={show()}>
              <Each of={archived()} key={(c) => c.slug}>{(c) => <ProjectCard desk={d} project={c()} />}</Each>
              <If when={!archived().length && !asked()}><Row title={L("Archive a finished project in About. You can restore it here.", "做完的项目可以在资料里归档，随时可以在这里恢复。")} c={colors.muted} lines={0} /></If>
            </If>
          </Group>
        </If>
      </>
    }>
      <If when={d.projects.error()} else={<T c={colors.muted}>{L("Loading…", "读取中…")}</T>}><Problem text={d.projects.error()!} again={d.projects.load} /></If>
    </If>
    <If when={d.wide()}><ListRow testID="make-project" icon="plus" title={create()} c={colors.muted} onPress={make} /></If>
    <ProjectForm desk={d} form={form()} onChange={form.set} onSaved={(slug) => d.pick({ name: "about", slug })} />
  </>;
  return (
    <If when={d.wide()} else={<Screen testID="projects" title={title()} root head="huge" heading={big()} sub={sub()} actions={bar()} gap={16}>{body()}</Screen>}>
      <ListColumn testID="projects-list" title={title()} big={big()} sub={L("Each project has its own goal, notes and tasks.", "长期的事分开管，各有目标、说明和任务。")} bar={bar()}>{body()}</ListColumn>
    </If>
  );
}

export function NoProject(props: { desk: Desk }) {
  return <Screen title={L("Projects", "项目")}><If when={props.desk.projects.error() === ""}><Nothing icon="project" title={L("Choose a project or create one", "选择或新建项目")} /></If></Screen>;
}

// ---------------------------------------------------------------- one project

/** The state of a project in a window: what waits, else how long it has, else what is under way. */
function Summary(props: { desk: Desk; project: Channel; work: Work }) {
  const c = () => props.project, m = () => props.work, ask = () => m().waits[0];
  const state = () => stated(m()).join(L(", ", "，")), days = () => (ask() ? undefined : m().end);
  return (
    <H gap={16} style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
      <V gap={4} style={{ flexGrow: 999, flexShrink: 1, flexBasis: 240 }}>
        <If when={days()} else={
          <>
            <If when={ask()} else={<T t="huge" num header>{state() || L("Nothing under way", "没有在做的事")}</T>}>
              {(w) => <View role="button" testID="project-waits" onPress={() => props.desk.open({ name: "card", id: w().id })} activeStyle={{ opacity: 0.7 }} focusStyle={focusRing()} style={{ alignSelf: "flex-start", borderRadius: corner.item }}>
                <T t="huge" num c={colors.youText}>{m().words.waiting}</T>
              </View>}
            </If>
            <If when={c().goal}><T t="body" c={colors.muted} lines={2}>{c().goal}</T></If>
          </>
        }>{(e) => <Big label={c().goal || c().name} n={e().text} />}</If>
        <If when={(ask() || days()) && state()}><T t="body" c={colors.muted} num>{[ask() && m().end?.text, state()].filter(Boolean).join(L(", ", "，"))}</T></If>
        <If when={c().stale}><T t="subh" testID="channel-stale" c={colors.muted}>{L("Quiet for over a week", "一周多没有动静了")}</T></If>
      </V>
      <If when={m().end?.week}>
        <V style={{ flexBasis: 272, flexGrow: 1, flexShrink: 1 }}><Days end={m().end!} /></V>
      </If>
    </H>
  );
}

type Tab = "activity" | "tasks" | "about";
function Project(props: { desk: Desk; project: Channel }) {
  const d = props.desk, c = () => props.project, slug = c().slug;
  const tab = signal<Tab>("activity"), scrolled = signal(false);
  const m = computed(() => work(d, c()));
  const tabs = () => (
    <View style={touch ? { width: 218 } : undefined}>
      <Segmented<Tab> label={L("Project", "项目")} value={tab()} onChange={tab.set}
        options={[{ value: "activity", label: L("Activity", "动态") }, { value: "tasks", label: L("Tasks", "任务") }, { value: "about", label: L("About", "资料") }]} />
    </View>
  );
  const phone = () => (
    <V gap={18} style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
      <V gap={2}>
        <T t="huge" header>{c().name}</T>
        <If when={c().goal}><T t="subh" c={colors.muted} lines={3}>{c().goal}</T></If>
        <If when={c().stale}><T t="subh" testID="channel-stale" c={colors.muted}>{L("Quiet for over a week", "一周多没有动静了")}</T></If>
      </V>
      <If when={m().waits.length}>
        <Group you testID="project-waits">
          <Each of={m().waits} key={(w) => w.id}>{(w) => <Row you testID={`waits-${w().id}`} icon={asks(w()).icon} title={asks(w()).title} w={600} lines={2} minHeight={64} go onPress={() => d.open({ name: "card", id: w().id })} />}</Each>
        </Group>
      </If>
      <Tasks desk={d} project={c()} work={m()} />
    </V>
  );
  const box = `project:${slug}`;
  const composer = () => <Composer desk={d} box={box} channel={slug} commands tools={<ModelPick hub={d.hub} box={box} compact />} placeholder={L(`Message “${c().name}”…`, `在「${c().name}」里说…`)}
    send={(text, files) => d.sender.send({ box, channel: slug, text, files, ref: d.boxes.of(box).ref() ?? cardFor(text, files) })} />;
  const column = (children: JSX.Element) => <V gap={16} style={{ width: "100%", maxWidth: size.column + 64, alignSelf: "center", paddingHorizontal: 32, paddingTop: 18 }}>{children}</V>;
  const last = () => m().done[0];
  const figures = computed(() => last() && comparison(d, slug, last().id));
  const current = () => column(<>
    <If when={figures()}>{(f) => <Card><Result desk={d} project={c()} task={last()} figures={f()} /></Card>}</If>
    <If when={m().running[0]}>{(t) => <Card><Running desk={d} project={c()} task={t()} /></Card>}</If>
  </>);
  return (
    <If when={d.wide() && tab() === "about"} else={
      <If when={d.wide() && tab() === "tasks"} else={
        <Screen testID="channel-page" title={d.wide() || scrolled() ? c().name : ""} head="small"
          actions={<If when={d.wide()} else={<BarButton testID="project-details" text={L("About", "资料")} label={L("About", "资料")} onPress={() => d.open({ name: "about", slug })} />}>{tabs()}</If>}
          foot={composer()} fill={(under) => <>
            <If when={d.wide()}><View style={{ paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: colors.line }}>{column(<Summary desk={d} project={c()} work={m()} />)}</View></If>
            <Conversation desk={d} slug={slug} under={under} header={d.wide() ? undefined : phone} scrolled={d.wide() ? undefined : scrolled} footer={d.wide() ? current : undefined} />
          </>} />
      }>
        <Screen title={c().name} actions={tabs()}>
          <Summary desk={d} project={c()} work={m()} />
          <Tasks desk={d} project={c()} work={m()} />
        </Screen>
      </If>
    }>
      <Details desk={d} project={c()} actions={tabs()} />
    </If>
  );
}

function TaskRow(props: { desk: Desk; project: Channel; task: TaskInfo; /** The only one that runs: a phone shows it large. */ alone?: boolean }) {
  const d = props.desk, t = () => props.task, state = () => t().state ?? "", wide = d.wide();
  const done = () => state() === "done", failed = () => state() === "failed";
  const result = () => t().summary || t().runs?.at(-1)?.summary || "";
  const figures = computed(() => done() && wide ? comparison(d, props.project.slug, t().id) : null);
  const inLine = () => state() === "inbox";
  // a phone's title takes the whole row, so the time goes under it
  const sub = () => {
    const what = state() === "nohost" ? needsLabel(t().needs) : done() || (inLine() && wide) ? "" : stateText(state());
    const summary = inLine() || state() === "nohost" ? "" : bare(shortGitHubRefs(askLine(result())), props.project.name).slice(0, 240);
    return [what, wide || inLine() ? "" : ago(t().updated), summary].filter(Boolean).join(" · ");
  };
  return (
    <If when={state() === "active"} else={
      <Row testID="task-row" title={bare(t().title, props.project.name)} lines={2} sub={sub()} subLines={2}
        icon={done() ? "check" : failed() ? "warning" : state() === "cancelled" ? "close" : "clock"} iconTint={failed() ? colors.warn : colors.text}
        trail={!wide ? undefined : inLine() ? L("In line", "排队") : ago(t().updated)} go onPress={() => d.open({ name: "task", id: t().id })}
        below={<If when={figures()}>{(f) => <Figures data={f()} />}</If>} />
    }><Running desk={d} project={props.project} task={t()} big={props.alone && !wide} /></If>
  );
}

const PAGE = 30, MOST = 200;
function Tasks(props: { desk: Desk; project: Channel; work: Work }) {
  const d = props.desk, slug = props.project.slug;
  const rows = signal<TaskInfo[]>([]);
  const total = signal<number | null>(null);
  const error = signal("");
  const loading = signal(false);
  let asked = 0;
  const unavailable = signal(false);
  const load = async (more: boolean) => {
    if (more && loading()) return;
    const mine = ++asked, have = untracked(rows);
    loading.set(true);
    const r = await d.hub.api("GET", `/api/tasks?channel=${encodeURIComponent(slug)}&limit=${more ? PAGE : Math.min(MOST, Math.max(PAGE, have.length))}&offset=${more ? have.length : 0}`);
    if (mine !== asked) return;
    loading.set(false);
    const page = (r.data.tasks ?? []) as TaskInfo[];
    // an older server does not know `channel` and answers with every task
    const all = page.some((t) => !t.channels?.includes(slug));
    if (all || r.status === 404) { unavailable.set(true); error.set(""); return; }
    if (!r.ok) { error.set(failure(r)); return; }
    unavailable.set(false);
    error.set("");
    // a task that started meanwhile moves the rest down a row
    rows.set(more ? [...have, ...page.filter((t) => !have.some((x) => x.id === t.id))] : page);
    total.set(Number(r.data.total ?? 0));
  };
  const live = () => props.work.all;
  const paged = signal(d.wide());
  const open = computed(() => {
    const known = new Map(live().map((t) => [t.id, t]));
    for (const t of rows()) if (byState(t) >= 0 && !known.has(t.id)) known.set(t.id, t);
    return [...known.values()].filter((t) => byState(t) >= 0).sort((a, b) => byState(a) - byState(b));
  });
  const past = computed(() => {
    const data = (!d.wide() && total() === null) || unavailable() ? live() : rows();
    return data.filter((t) => byState(t) < 0 && !open().some((o) => o.id === t.id));
  });
  // A phone has the project's own recent items already. Only ask for older ones on demand.
  const change = computed(() => live().filter((t) => byState(t) >= 0).map((t) => `${t.id} ${t.state}`).sort().join("\n"));
  effect(() => {
    if (!paged() || unavailable()) return;
    change();
    const timer = setTimeout(() => void load(false), 150);
    cleanup(() => clearTimeout(timer));
  });
  cleanup(() => { asked++; });
  const left = () => (total() ?? 0) - rows().length;
  const limit = signal(d.wide() ? Infinity : 3);
  const more = () => past().length > limit() || left() > 0 || (!paged() && props.project.count > props.project.items.length);
  const expand = () => {
    if (past().length > limit()) limit.update((n) => n + PAGE);
    else if (!paged()) { limit.set(Infinity); paged.set(true); }
    else void load(true);
  };
  const group = (items: () => TaskInfo[]) => <Each of={items()} key={(t) => t.id}>{(t) => <TaskRow desk={d} project={props.project} task={t()} alone={props.work.running.length === 1} />}</Each>;
  const all = signal(d.wide()), few = () => (all() || open().length <= OPEN + 1 ? open() : open().slice(0, OPEN));
  // of a long history only the latest are here: how many there are is known once they were asked for
  const ended = () => (total() !== null && !unavailable() ? String(Math.max(past().length, total()! - open().length)) : more() ? undefined : String(past().length));
  return (
    <V testID="project-tasks" gap={18}>
      <If when={open().length}>
        <Group testID="project-open" title={L("Open", "未完成")} trailing={String(open().length)}>
          {group(few)}
          <If when={few().length < open().length}><Row testID="project-open-all" title={L(`Show all ${open().length}`, `看全部 ${open().length} 件`)} c={colors.muted} end={<Icon name="chevron-down" size={16} tint={colors.muted} />} onPress={() => all.set(true)} /></If>
        </Group>
      </If>
      <If when={error()}>
        <Problem testID="project-tasks-error" text={L(`Couldn’t load the tasks. ${error()}`, `任务没读出来。${error()}`)} again={() => load(false)} busy={loading()} />
      </If>
      <If when={past().length}>
        <Group testID="project-past" title={L("History", "历史")} trailing={ended()}>{group(() => past().slice(0, limit()))}</Group>
      </If>
      <If when={unavailable()}><T testID="project-history-unavailable" t="subh" c={colors.muted}>{L("Full project history isn’t available here.", "这里暂时没有完整的项目历史。")}</T></If>
      <If when={!open().length && !past().length && !error() && !unavailable()}>
        <T t="subh" c={colors.muted}>{paged() && total() === null ? L("Loading…", "读取中…") : L("No tasks yet. Send a message here to get started.", "还没有任务。在这里交代一件事吧。")}</T>
      </If>
      <If when={more() && !error() && !unavailable()}>
        <Button testID="project-tasks-more" loading={loading()} label={left() > 0 ? L(`Load more (${left()} left)`, `加载更多（还有 ${left()} 个）`) : L("Show more tasks", "查看更多任务")} onPress={expand} />
      </If>
    </V>
  );
}
export function ProjectPage(props: { desk: Desk; slug: string; about?: boolean }) {
  const d = props.desk, slug = props.slug;
  if (!slug) {
    d.settings.load();
    const form = signal<Form | null>(newProject());
    return <ProjectForm desk={d} form={form()} onChange={(f) => { form.set(f); if (!f) d.back(); }} onSaved={d.openProject} />;
  }
  const project = () => d.projects.list().find((c) => c.slug === slug);
  return (
    <If when={project()} else={
      <Screen title={L("Project", "项目")}>
        <If when={d.projects.error()} else={<Empty text={L("The project hasn’t arrived yet.", "项目资料还没到。")} />}><Problem text={d.projects.error()!} again={d.projects.load} /></If>
      </Screen>
    }>{(c) => props.about ? <Details desk={d} project={c()} /> : <Project desk={d} project={c()} />}</If>
  );
}
