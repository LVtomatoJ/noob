// 项目: topics of work, each kept apart. The list of them, one project's tasks, and everything the owner sets for it.
// A project is a "channel" in files and code.
import { cleanup, computed, effect, signal, Text, untracked, View } from "nsh";
import { type Channel, slugify } from "../channels";
import { type Desk, keepsWriting, sameRoute } from "../desk";
import { activityLine, areaAutonomy, areaClis, automationTitle, dayKey, dayLabel, everyLabel, needsLabel, type TaskInfo } from "../hub";
import { L } from "../i18n";
import { ago, AutonomyPick, Block, Empty, failure, Field, FieldHint, FormDialog, giveUp, Head, Line, MONO, Page, Problem, RunnerPick, showAlert, TaskLine, TextArea } from "../parts";
import { skillSummary } from "../skills";
import { Badge, Button, colors, Indicator, SearchField } from "../ui";

/** What stands in a block's place while it has nothing to list: why it could not be read, that it is on its way, or what will appear. */
const Nothing = (props: { loaded: boolean; error: string; none: string; again?: () => unknown }) => (
  <If when={!props.loaded && props.error} else={<Empty text={props.loaded ? props.none : L("Loading…", "读取中…")} />}>
    <Problem text={props.error} again={props.again} />
  </If>
);
const notSaved = () => L("Not saved. Check the connection and try again, or update Noob on the primary and the Worker.", "没有保存成功。检查网络后再试一次；还不行就先更新主控机和 Worker。");

// ---------------------------------------------------------------- name, goal and repositories, of a new project or an old one

type Form = { /** null: a new project. */ slug: string | null; name: string; goal: string; repos: string };

const clean = (repo: string) => repo.trim().replace(/^https:\/\/github\.com\//, "").replace(/(?:\.git)?\/?$/, "");
const GOAL_MAX = 500, REPOS_MAX = 20; // what the server keeps (cloud/src/tools.ts channelEdit)
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

function ProjectForm(props: { desk: Desk; form: Form | null; onChange: (form: Form | null) => void; onSaved?: (slug: string) => void }) {
  const d = props.desk;
  const error = signal("");
  const busy = signal(false);
  const open = computed(() => !!props.form); // steady while typing: a dialog told again that it is open takes the focus from the field
  let before: Form | null = null;
  effect(() => { before = open() ? untracked(() => props.form) : null; });
  const fresh = () => !props.form?.slug;
  const edit = (patch: Partial<Form>) => { error.set(""); props.onChange({ ...props.form!, ...patch }); };
  let saves = 0;
  const close = () => { saves++; busy.set(false); error.set(""); props.onChange(null); };
  // Esc and a tap beside the dialog come here too
  let asking = false;
  const leave = async () => {
    const f = props.form, typed = !!f && !!before && (f.name !== before.name || f.goal !== before.goal || f.repos !== before.repos);
    if (asking) return;
    asking = true;
    const go = !typed || (await giveUp());
    asking = false;
    if (go) close();
  };
  const save = async () => {
    const f = props.form, name = oneLine(f?.name ?? "");
    if (!f || !name || busy()) return;
    const repos = f.repos.split("\n").map(clean).filter(Boolean), goal = oneLine(f.goal);
    // the server cuts and drops without a word what it does not take, and a new project whose file exists writes over it
    if (goal.length > GOAL_MAX) { error.set(L(`The goal has ${goal.length} characters, at most ${GOAL_MAX} are kept. Put the rest in the notes.`, `目标有 ${goal.length} 字，最多存 ${GOAL_MAX} 字，其余的写进说明。`)); return; }
    if (repos.length > REPOS_MAX) { error.set(L(`At most ${REPOS_MAX} repositories, there are ${repos.length}`, `最多 ${REPOS_MAX} 个仓库，现在有 ${repos.length} 个`)); return; }
    const bad = repos.find((r) => !/^[\w.~/-]{1,200}$/.test(r));
    if (bad) { error.set(L(`“${bad}” is not a repository: write owner/name, or its path on the machine`, `「${bad}」不是仓库：写成 owner/name，或机器上的路径`)); return; }
    const same = f.slug ? undefined : d.projects.list().find((c) => c.name.toLowerCase() === name.toLowerCase() || c.slug === slugify(name));
    if (same) { error.set(same.name.toLowerCase() === name.toLowerCase() ? L(`There is already a project called “${same.name}”`, `已经有叫「${same.name}」的项目了`)
      : L(`Too close to the project “${same.name}”: pick a name with other letters or digits`, `和已有的项目「${same.name}」分不开：换个名字，其中的英文或数字要不一样`)); return; }
    // a project and an automation of one name would share their runners and their autonomy
    if (!f.slug && d.settings.view()?.effective.routines.some((a) => a.name === slugify(name))) { error.set(L("An automation already has this name: pick another one", "已经有自动化用了这个名字，换一个")); return; }
    busy.set(true);
    const mine = ++saves;
    const slug = await d.projects.save(f.slug, { name, goal, repos });
    if (mine !== saves) return; // the owner did not wait for the answer
    busy.set(false);
    if (!slug) { error.set(notSaved()); return; }
    close();
    props.onSaved?.(slug);
  };
  return (
    <FormDialog testID="project-form" open={open()} title={fresh() ? L("New project", "新建项目") : L("Edit project", "编辑项目")} onClose={() => void leave()}
      footer={<>
        <View style={{ flex: 1 }} />
        <Button variant="ghost" label={L("Cancel", "取消")} onPress={() => void leave()} />
        <Button testID="project-save" variant="primary" label={fresh() ? L("Create", "新建") : L("Save", "保存")} loading={busy()} disabled={!props.form?.name.trim()} onPress={save} />
      </>}>
      <Field testID="project-name" label={L("Name", "名称")} value={props.form?.name ?? ""} autoFocus maxLength={60} onChange={(name) => edit({ name })} onSubmit={save} />
      <TextArea testID="project-goal" label={L("Goal", "目标")} value={props.form?.goal ?? ""} minHeight={68} onChange={(goal) => edit({ goal })}
        placeholder={L("What should be true when this is done", "做成之后是什么样")} />
      <TextArea testID="project-repos" label={L("Repositories, one per line", "仓库，每行一个")} value={props.form?.repos ?? ""} mono minHeight={68} onChange={(repos) => edit({ repos })} placeholder="owner/name" />
      <Problem testID="project-form-error" text={error()} />
    </FormDialog>
  );
}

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
        aside={<Button testID="new-project" icon="plus" label={L("New project", "新建项目")} onPress={() => form.set({ slug: null, name: "", goal: "", repos: "" })} />} />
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

// ---------------------------------------------------------------- what a project is, and what the owner sets for it

const NOTES_MAX = 8000, NOTES_READ = 3000; // what the server keeps (cloud/src/tools.ts channelEdit), and what a run is given (src/channels.ts)
/** Notes being written, by project, and the saved ones they began from: another tab or project does not lose them. */
const drafts = signal<Record<string, { text: string; from: string }>>({});
keepsWriting(() => drafts.set({}));

export function ProjectAbout(props: { desk: Desk; slug: string }) {
  return <Each of={[props.slug]} key={(s) => s}>{(s) => <About desk={props.desk} slug={s()} />}</Each>;
}

function About(props: { desk: Desk; slug: string }) {
  const d = props.desk, slug = untracked(() => props.slug);
  const project = () => d.projects.list().find((c) => c.slug === slug);
  return (
    <Page testID="project-about" wide={d.wide()}>
      <If when={project()} else={<Empty text={L("Not here yet. A new project shows as soon as the primary machine has taken it, usually within seconds.", "还没有这个项目的资料。新建的项目要等主控机收到，通常只要几秒。")} />}>
        {(c) => <Details desk={d} project={c()} />}
      </If>
    </Page>
  );
}

function Details(props: { desk: Desk; project: Channel }) {
  const d = props.desk, c = () => props.project, slug = untracked(() => props.project.slug);
  const form = signal<Form | null>(null);
  const archived = () => c().status === "archived";

  const saved = () => c().notes ?? "";
  // typed and taken back is no draft: it would stand over what is written on another device later
  const draft = () => { const w = drafts()[slug]; return w && (w.from === saved() || w.text.trim() !== w.from.trim()) ? w.text : undefined; };
  const notes = () => draft() ?? saved();
  const changed = () => draft() !== undefined && notes().trim() !== saved().trim();
  const forget = () => drafts.update(({ [slug]: _, ...rest }) => rest);
  const notesState = signal<"" | "saving" | "saved" | "failed">("");
  const saveNotes = async () => {
    const text = untracked(notes);
    notesState.set("saving");
    const ok = await d.projects.save(slug, { notes: text.trim() });
    notesState.set(ok ? "saved" : "failed");
    if (ok && untracked(notes) === text) forget(); // what was typed since stays
  };

  const archiveFailed = signal(false);
  const archive = async (on: boolean) => {
    if (on) {
      const r = await showAlert({
        title: L(`Archive “${untracked(c).name}”?`, `归档「${untracked(c).name}」？`),
        description: L("It leaves the sidebar, and runs no longer get its goal and notes. Its tasks, files and skills stay, its automations go on until you turn them off, and you can restore it here.", "它会从侧栏收起，之后的运行不再带上它的目标和说明。任务、文件和 Skill 都保留；它的自动化照常运行，要停请单独关掉。随时可以在这里恢复。"),
        actions: [{ id: "cancel", label: L("Cancel", "取消"), role: "cancel" }, { id: "archive", label: L("Archive", "归档") }],
      });
      if (r.action !== "archive") return;
    }
    archiveFailed.set(!(await d.projects.save(slug, { archived: on })));
  };

  type File = { path: string; updated: string };
  const files = signal<File[] | null>(null);
  const filesError = signal("");
  const readFiles = async () => {
    const r = await d.hub.api("GET", "/api/files/list?prefix=knowledge/");
    if (!r.ok) { filesError.set(failure({ ...r, status: r.status === 403 ? 404 : r.status })); return; } // 403: a server from before the folder could be read
    filesError.set("");
    files.set(((r.data.files ?? []) as File[]).filter((f) => ["/", "."].some((end) => f.path.startsWith(`knowledge/${slug}${end}`))));
  };
  // again on every return to this page: a file may have been written on the one that covered it
  const onTop = computed(() => sameRoute(d.top(), { name: "about", slug }));
  effect(() => { if (onTop()) untracked(() => void readFiles()); });
  const main = `knowledge/${slug}.md`;

  d.settings.load();
  d.skills.open();
  const skills = () => d.skills.list()?.filter((k) => k.scope === slug && k.status !== "archived");
  const skillsError = () => { const e = d.skills.error(); return e && failure({ status: e === "old" ? 404 : e === "offline" ? 0 : Number(e) }); };
  const automations = () => d.settings.view()?.effective.routines.filter((r) => r.project === slug);

  return (
    <>
      <Head testID="project-head" title={c().name} detail={c().goal || L("No goal yet. Runs do better work when they know what it is for.", "还没有目标。知道是为了什么，运行才做得更准。")}
        badge={<If when={archived()}><Badge label={L("Archived", "已归档")} /></If>}
        aside={<>
          <Button testID="edit-project" icon="pencil" label={L("Edit", "编辑")} onPress={() => form.set({ slug, name: c().name, goal: c().goal, repos: (c().repos ?? []).join("\n") })} />
          <If when={archived()}><Button testID="restore-project" variant="primary" label={L("Restore", "恢复")} onPress={() => void archive(false)} /></If>
        </>} />
      <Problem text={archiveFailed() ? notSaved() : ""} />

      <Block testID="project-repositories" title={L("Repositories", "仓库")}>
        <If when={c().repos?.length} else={<Empty text={L("None. Add the ones its work touches under Edit.", "没有。做它会动到哪些仓库，在「编辑」里加上。")} />}>
          <View style={{ gap: 4 }}><Each of={c().repos ?? []}>{(r) => <Text style={{ fontFamily: MONO, fontSize: 13.5, lineHeight: 21, color: colors.text, userSelect: "text" }}>{r()}</Text>}</Each></View>
        </If>
      </Block>

      <Block testID="project-notes" title={L("Notes", "说明")} hint={L("How to work on it and what to watch out for. Every run is given this.", "怎么做、要注意什么。每次运行都会看到。")}>
        <View style={{ gap: 10 }}>
          <TextArea testID="notes" name={L("Notes", "说明")} value={notes()} minHeight={96} onChange={(v) => { notesState.set(""); drafts.update((all) => ({ ...all, [slug]: { text: v, from: draft() === undefined ? saved() : all[slug].from } })); }}
            placeholder={L("e.g. Run npm test before a pull request. Never touch the billing pages.", "例如：提 PR 前先跑 npm test；不要动计费页面。")} />
          <If when={notes().length > NOTES_READ}>
            <Text testID="notes-length" style={{ fontSize: 13, lineHeight: 18, color: colors.warn }}>{notes().length > NOTES_MAX
              ? L(`${notes().length} characters: at most ${NOTES_MAX} can be kept`, `现在 ${notes().length} 字，最多能存 ${NOTES_MAX} 字`)
              : L(`${notes().length} characters: a run reads the first ${NOTES_READ}. Put the rest in a knowledge file.`, `现在 ${notes().length} 字，运行只读前 ${NOTES_READ} 字，其余的放进知识文件。`)}</Text>
          </If>
          <Problem testID="notes-error" text={notesState() === "failed" ? notSaved() : ""} />
          <If when={changed()} else={<If when={notesState() === "saved"}><FieldHint text={d.hub.status()?.hub?.online === false ? L("Saved. The primary is offline and takes it over when it is back.", "已保存。主控机离线，等它回来才会生效。") : L("Saved. The next run gets it.", "已保存，下一次运行就会带上。")} /></If>}>
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
              <Button testID="notes-discard" variant="ghost" label={L("Discard", "放弃")} disabled={notesState() === "saving"} onPress={() => { notesState.set(""); forget(); }} />
              <Button testID="notes-save" variant="primary" label={L("Save", "保存")} loading={notesState() === "saving"} disabled={notes().length > NOTES_MAX} onPress={() => void saveNotes()} />
            </View>
          </If>
        </View>
      </Block>

      <Block testID="project-running" title={L("How it runs", "怎么运行")} hint={L("For this project’s tasks. An automation with a setting of its own keeps it.", "只管这个项目的任务。自动化自己设过的，按它自己的来。")}>
        <If when={d.settings.view()} else={<Nothing loaded={false} error={d.settings.error()} none="" />}>
          {(v) => (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <RunnerPick view={v()} area={slug} own={areaClis(v(), slug)} save={d.settings.save} />
              <AutonomyPick view={v()} area={slug} own={areaAutonomy(v(), slug)} save={d.settings.save} />
            </View>
          )}
        </If>
        <Problem testID="project-running-error" text={d.settings.view() ? d.settings.error() : ""} />
      </Block>

      <Block testID="project-knowledge" title={L("Knowledge files", "知识文件")} count={files()?.length}
        aside={<If when={files() && !files()!.some((f) => f.path === main)}><Button testID="write-knowledge" size="sm" variant="ghost" label={L("Write one", "写一条")} onPress={() => d.open({ name: "doc", path: main })} /></If>}>
        <If when={files()?.length} else={<Nothing loaded={!!files()} error={filesError()} none={L("None yet. Facts worth keeping go here; a run is given the ones that fit its task.", "还没有。值得记住的事实写在这里，运行时会带上和任务有关的部分。")} />}>
          <View><Each of={files() ?? []} key={(f) => f.path}>{(f) => (
            <Line title={f().path.replace(/^knowledge\/|\.md$/g, "")} end={dayLabel(dayKey(f().updated))} onPress={() => d.open({ name: "doc", path: f().path })} />
          )}</Each></View>
        </If>
      </Block>

      <Block testID="project-skills" title="Skills" count={skills()?.length}>
        <If when={skills()?.length} else={<Nothing loaded={!!skills()} error={skillsError()} none={L("None of its own. What is learned from this project’s work shows here; the general ones are under Skills.", "还没有专属的。从这个项目的工作里学到的做法会出现在这里，通用的在「Skills」里。")} />}>
          <View><Each of={skills() ?? []} key={(k) => k.id}>{(k) => (
            <Line title={k().name} detail={skillSummary(k())}
              aside={<If when={k().pending}><Badge label={L("Change to review", "有改动待确认")} variant="info" /></If>} onPress={() => d.open({ name: "skill", id: k().id })} />
          )}</Each></View>
        </If>
      </Block>

      <Block testID="project-automations" title={L("Automations", "自动化")} count={automations()?.length}>
        <If when={automations()?.length} else={<Nothing loaded={!!automations()} error={d.settings.error()} none={L("None. One made under Automations for this project shows here.", "还没有。在「自动化」里为这个项目新建的会出现在这里。")} />}>
          <View><Each of={automations() ?? []} key={(r) => r.name}>{(r) => (
            <Line title={automationTitle(r())} detail={(r().enabled ? "" : L("Off · ", "已关闭 · ")) + everyLabel(r().every)} dim={!r().enabled} onPress={() => d.open({ name: "automation", id: r().name })} />
          )}</Each></View>
        </If>
      </Block>

      <If when={!archived()}>
        <View style={{ alignSelf: "flex-start" }}><Button testID="archive-project" label={L("Archive project", "归档项目")} onPress={() => void archive(true)} /></View>
      </If>
      <ProjectForm desk={d} form={form()} onChange={form.set} />
    </>
  );
}
