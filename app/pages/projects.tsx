// 项目: topics of work, each kept apart. The list of them, one project's tasks, and everything the owner sets for it.
// A project is a "channel" in files and code.
import { cleanup, computed, effect, signal, untracked, View } from "nsh";
import { type Channel } from "../channels";
import { type Desk } from "../desk";
import { activityLine, needsLabel, type TaskInfo } from "../hub";
import { L } from "../i18n";
import { ago, Block, Empty, failure, Head, Line, Page, Problem, TaskLine } from "../parts";
import { Details, type Form, newProject, ProjectForm } from "./project-about";
import { Button, Indicator, Screen, SearchField } from "../ui";

/** What stands in a block's place while it has nothing to list: why it could not be read, that it is on its way, or what will appear. */
const Nothing = (props: { loaded: boolean; error: string; none: string; again?: () => unknown }) => (
  <If when={!props.loaded && props.error} else={<Empty text={props.loaded ? props.none : L("Loading…", "读取中…")} />}>
    <Problem text={props.error} again={props.again} />
  </If>
);
// ---------------------------------------------------------------- the list

/** A list this long gets a search field. */
const SEARCH_FROM = 8;

function ProjectLine(props: { desk: Desk; project: Channel }) {
  const d = props.desk, c = () => props.project;
  const mine = computed(() => new Set(c().refs ?? c().items.map((i) => i.id)));
  const waiting = () => d.waiting().filter((w) => mine().has(w.id) || mine().has(w.task ?? "")).length;
  const running = () => (d.hub.status()?.active ?? []).filter((t) => mine().has(t.id)).length;
  const unread = () => d.projects.unread(c());
  const archived = () => c().status === "archived";
  const going = () => [
    waiting() ? L(`${waiting()} waiting for you`, `${waiting()} 件等你决定`) : "",
    running() ? L(`${running()} running`, `${running()} 个进行中`) : "",
    unread() ? L(`${unread()} unread`, `${unread()} 条未读`) : "",
  ].filter(Boolean).join(" · ");
  return (
    <Line testID={`project-${c().slug}`} title={c().name} end={ago(c().last_activity)} dim={archived()}
      detail={[going(), c().goal].filter(Boolean).join("\n")} label={[c().name, going(), c().goal].filter(Boolean).join(L(", ", "，"))}
      mark={<Indicator status={waiting() ? "waiting" : running() ? "running" : "idle"} />}
      onPress={() => d.pick({ name: archived() ? "about" : "project", slug: c().slug })} />
  );
}

export function ProjectsPage(props: { desk: Desk }) {
  const d = props.desk;
  d.settings.load(); // the names of the automations, for a new project
  const form = signal<Form | null>(null);
  const query = signal("");
  const showArchived = signal(false);
  const asked = () => query().trim().toLowerCase();
  const found = (status: Channel["status"]) => d.projects.list().filter((c) => c.status === status && `${c.name}\n${c.goal}`.toLowerCase().includes(asked()));
  const active = computed(() => found("active")), archived = computed(() => found("archived"));
  return (
    <Page testID="projects" wide={d.wide()}>
      <Head detail={L("One for each long-running piece of work: its goal, notes and tasks.", "长期的事分开管：各有目标、说明和任务。")}
        aside={<Button testID="new-project" icon="plus" label={L("New project", "新建项目")} onPress={() => form.set(newProject())} />} />
      <If when={d.projects.list().length > SEARCH_FROM}>
        <SearchField testID="project-search" value={query()} onChange={query.set} onSubmit={() => {}} onClear={() => query.set("")} placeholder={L("Search by name or goal", "搜索名称或目标")} clearLabel={L("Clear search", "清除搜索")} />
      </If>
      <View testID="projects-active">
        <Each of={active()} key={(c) => c.slug}>{(c) => <ProjectLine desk={d} project={c()} />}</Each>
        <If when={!active().length}>
          <If when={d.projects.list().length} else={<Nothing loaded={d.projects.error() === ""} error={d.projects.error() ?? ""} again={d.projects.load} none={L("No projects yet. Make one for work that goes on for a while: its runs then know the goal, the repositories and your notes.", "还没有项目。给一件要做一阵子的事建一个，之后每次运行都知道目标、仓库和你的说明。")} />}>
            <Empty text={asked() ? L("No project matches", "没有匹配的项目") : L("No project is under way.", "没有进行中的项目。")} />
          </If>
        </If>
      </View>
      <If when={archived().length}>
        <Block testID="projects-archived" title={L("Archived", "已归档")} count={archived().length}
          aside={<If when={!asked()}><Button testID="show-archived" size="sm" variant="ghost" label={showArchived() ? L("Hide", "收起") : L("Show", "展开")} onPress={() => showArchived.set(!showArchived())} /></If>}>
          <If when={showArchived() || asked()}><View><Each of={archived()} key={(c) => c.slug}>{(c) => <ProjectLine desk={d} project={c()} />}</Each></View></If>
        </Block>
      </If>
      <ProjectForm desk={d} form={form()} onChange={form.set} onSaved={(slug) => d.pick({ name: "about", slug })} />
    </Page>
  );
}

// ---------------------------------------------------------------- one project's tasks

const PAGE = 30, MOST = 200; // the server's largest page
/** What needs the owner first, then what runs, then what waits its turn. */
const ORDER = ["blocked", "proposed", "active", "waiting", "parked", "nohost", "inbox"];

/** One line on how a task stands: its agent's last step, the machine it waits for, or its latest result. */
const latest = (t: TaskInfo) => (t.activity ? activityLine(t.activity)?.text : t.state === "nohost" ? needsLabel(t.needs) : t.summary ?? t.runs?.at(-1)?.summary?.split("\n")[0]);

/** The sidebar moves the shown page from one project to another: each gets a page of its own, with its own state. */
export function ProjectTasks(props: { desk: Desk; slug: string }) {
  return <Each of={[props.slug]} key={(s) => s}>{(s) => <Tasks desk={props.desk} slug={s()} />}</Each>;
}

function Tasks(props: { desk: Desk; slug: string }) {
  const d = props.desk, slug = untracked(() => props.slug);
  const rows = signal<TaskInfo[]>([]);
  const total = signal<number | null>(null);
  const error = signal("");
  const loading = signal(false);
  let asked = 0;
  const load = async (more: boolean) => {
    const mine = ++asked, have = untracked(rows);
    loading.set(true);
    const r = await d.hub.api("GET", `/api/tasks?channel=${encodeURIComponent(slug)}&limit=${more ? PAGE : Math.min(MOST, Math.max(PAGE, have.length))}&offset=${more ? have.length : 0}`);
    if (mine !== asked) return;
    loading.set(false);
    const page = (r.data.tasks ?? []) as TaskInfo[];
    // an older server does not know `channel` and answers with every task
    const all = page.some((t) => !t.channels?.includes(slug));
    if (!r.ok || all) { error.set(failure(all ? { status: 404 } : r)); return; }
    error.set("");
    // a task that started meanwhile moves the rest down a row
    rows.set(more ? [...have, ...page.filter((t) => !have.some((x) => x.id === t.id))] : page);
    total.set(Number(r.data.total ?? 0));
  };
  // the pushed status holds every open task, however old, but those that wait for approval: it only counts them, they come with the list
  const live = computed(() => [...(d.hub.status()?.active ?? []), ...(d.hub.status()?.recent ?? [])].filter((t) => t.channels?.includes(slug)));
  const open = computed(() => [...live(), ...rows().filter((t) => t.state === "proposed" && !live().some((l) => l.id === t.id))].filter((t) => ORDER.includes(t.state ?? "")).sort((a, b) => ORDER.indexOf(a.state!) - ORDER.indexOf(b.state!)));
  const past = computed(() => rows().filter((t) => !open().some((o) => o.id === t.id)));
  // every read goes through all tasks on the server: only a task of this project that starts, moves on or ends asks for one
  const change = computed(() => [d.hub.status()?.tasks.proposed ?? 0, ...live().filter((t) => ORDER.includes(t.state ?? "")).map((t) => `${t.id} ${t.state}`).sort()].join("\n"));
  let timer: ReturnType<typeof setTimeout> | undefined;
  effect(() => { change(); clearTimeout(timer); timer = setTimeout(() => void load(false), 150); });
  cleanup(() => { clearTimeout(timer); asked++; });
  const left = () => (total() ?? 0) - rows().length;
  const line = (t: () => TaskInfo) => <TaskLine task={{ ...t(), summary: latest(t()) }} onPress={(id) => d.open({ name: "task", id })} />;
  return (
    <Page testID="project-tasks" wide={d.wide()}>
      <If when={open().length}>
        <Block testID="project-open" title={L("Open", "未完成")} count={open().length}>
          <View><Each of={open()} key={(t) => t.id}>{(t) => line(t)}</Each></View>
        </Block>
      </If>
      <If when={error()}>
        <Problem testID="project-tasks-error" text={L(`Couldn’t load the tasks: ${error()}`, `任务没读出来：${error()}`)} again={() => load(false)} busy={loading()} />
      </If>
      <If when={past().length} else={
        <If when={!error() && !open().length}><Empty text={total() === null ? L("Loading…", "读取中…") : L("No tasks yet. Say what you need under Activity: the work and what came of it show here.", "还没有任务。在「动态」里交代一件事，任务和结果会出现在这里。")} /></If>
      }>
        <Block testID="project-past" title={L("History", "历史")}>
          <View><Each of={past()} key={(t) => t.id}>{(t) => line(t)}</Each></View>
        </Block>
      </If>
      <If when={left() > 0 && !error()}>
        <View style={{ alignSelf: "flex-start" }}>
          <Button testID="project-tasks-more" loading={loading()} label={L(`Load more (${left()} left)`, `加载更多（还有 ${left()} 个）`)} onPress={() => void load(true)} />
        </View>
      </If>
    </Page>
  );
}

export function ProjectAbout(props: { desk: Desk; slug: string }) {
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
    }>{(c) => <Details desk={d} project={c()} />}</If>
  );
}
