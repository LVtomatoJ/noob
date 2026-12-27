// What the owner sets for one project. Its name can change, its slug stays.
import { cleanup, computed, effect, openUrl, signal, untracked, View } from "nsh";
import { type Channel, slugify } from "../channels";
import { type Desk, keepsWriting } from "../desk";
import { areaAutonomy, areaClis, automationTitle, everyLabel } from "../hub";
import { L } from "../i18n";
import { ago, AutonomyPick, failure, Field, FormDialog, giveUp, Problem, RunnerPick, showAlert, TextArea } from "../parts";
import { Rich } from "../rich";
import { skillSummary } from "../skills";
import { BarButton, Button, colors, dense, Frame, Group, H, Icon, IconButton, Para, Row, Screen, T, V } from "../ui";

export const validDate = (s: string) => /^[1-9]\d{3}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
export const newProject = (): Form => ({ slug: null, name: "", goal: "", repos: "", due: "" });
const formOf = (c: Channel): Form => ({ slug: c.slug, name: c.name, goal: c.goal, repos: (c.repos ?? []).join("\n"), due: c.due ?? "" });
const notSaved = () => L("Not saved. Check the connection and try again, or update Noob on the primary and the Worker.", "没有保存成功。检查网络后再试一次；还不行就先更新主控机和 Worker。");

// ---------------------------------------------------------------- name, goal and repositories, of a new project or an old one

export type Form = { /** null: a new project. */ slug: string | null; name: string; goal: string; repos: string; due: string };

const clean = (repo: string) => repo.trim().replace(/^https:\/\/github\.com\//, "").replace(/(?:\.git)?\/?$/, "");
const GOAL_MAX = 500, REPOS_MAX = 20; // what the server keeps (cloud/src/tools.ts channelEdit)
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const linesOf = (repos: string) => repos.split("\n").map(clean).filter(Boolean);

export function ProjectForm(props: { desk: Desk; form: Form | null; onChange: (form: Form | null) => void; onSaved?: (slug: string) => void }) {
  const d = props.desk;
  const error = signal("");
  const busy = signal(false);
  const open = computed(() => !!props.form); // steady while typing: a dialog told again that it is open takes the focus from the field
  let before: Form | null = null;
  effect(() => { before = open() ? untracked(() => props.form) : null; });
  const fresh = () => !props.form?.slug;
  const edit = (patch: Partial<Form>) => { error.set(""); props.onChange({ ...props.form!, ...patch }); };
  let saves = 0;
  cleanup(() => { saves++; });
  const close = () => { saves++; busy.set(false); error.set(""); props.onChange(null); };
  // Esc and a tap beside the dialog come here too
  let asking = false;
  const leave = async () => {
    const f = props.form, typed = !!f && !!before && (f.name !== before.name || f.goal !== before.goal || f.repos !== before.repos || f.due !== before.due);
    if (asking) return;
    asking = true;
    const go = !typed || (await giveUp());
    asking = false;
    if (go) close();
  };
  const save = async () => {
    const f = props.form, name = oneLine(f?.name ?? "");
    if (!f || !name || busy()) return;
    const due = f.due.trim();
    if (due && !validDate(due)) { error.set(L("Enter a real date as YYYY-MM-DD.", "请按 YYYY-MM-DD 填写有效日期。")); return; }
    const goal = oneLine(f.goal);
    let repos = linesOf(f.repos);
    // The project as it is now: it may have been changed elsewhere since the form was opened.
    const c = d.projects.list().find((c) => c.slug === f.slug), now = c && formOf(c);
    if (before && now && now.repos !== before.repos) { // the list is stored whole: the owner's lines go into the one that is there
      const was = linesOf(before.repos), there = linesOf(now.repos), mine = repos;
      repos = [...there.filter((r) => mine.includes(r) || !was.includes(r)), ...mine.filter((r) => !was.includes(r) && !there.includes(r))];
    }
    // the server cuts and drops without a word what it does not take, and a new project whose file exists writes over it
    if (goal.length > GOAL_MAX) { error.set(L(`The goal has ${goal.length} characters, at most ${GOAL_MAX} are kept. Put the rest in the notes.`, `目标有 ${goal.length} 字，最多存 ${GOAL_MAX} 字，其余的写进说明。`)); return; }
    if (repos.length > REPOS_MAX) { error.set(L(`At most ${REPOS_MAX} repositories, there are ${repos.length}`, `最多 ${REPOS_MAX} 个仓库，现在有 ${repos.length} 个`)); return; }
    const bad = repos.find((r) => !/^[\w.~/-]{1,200}$/.test(r));
    if (bad) { error.set(L(`“${bad}” is not a repository: write owner/name, or its path on the machine`, `「${bad}」不是仓库：写成 owner/name，或机器上的路径`)); return; }
    const same = d.projects.list().find((c) => c.slug !== f.slug && (c.name.toLowerCase() === name.toLowerCase() || (!f.slug && c.slug === slugify(name))));
    if (same) { error.set(same.name.toLowerCase() === name.toLowerCase() ? L(`There is already a project called “${same.name}”`, `已经有叫「${same.name}」的项目了`)
      : L(`Too close to the project “${same.name}”: pick a name with other letters or digits`, `和已有的项目「${same.name}」分不开：换个名字，其中的英文或数字要不一样`)); return; }
    // a project and an automation of one name would share their runners and their autonomy
    if (!f.slug && d.settings.view()?.effective.routines.some((a) => a.name === slugify(name))) { error.set(L("An automation already has this name: pick another one", "已经有自动化用了这个名字，换一个")); return; }
    const typed = { name, goal, due }, words = { name: L("Name", "名称"), goal: L("Goal", "目标"), due: L("Due date", "目标日期") };
    for (const k of ["name", "goal", "due"] as const) if (before && now && f[k] !== before[k] && now[k] !== before[k] && now[k] !== typed[k]) {
      before = { ...before, [k]: now[k] };
      error.set(L(`Changed elsewhere meanwhile. ${words[k]} is now: ${now[k] || "empty"}. Save again to replace it.`, `「${words[k]}」刚在别处改过，现在是：${now[k] || "空"}。再按一次保存就换成你写的。`));
      return;
    }
    busy.set(true);
    const mine = ++saves;
    // Only write edited fields. A pushed change to another field must survive the save.
    const slug = await d.projects.save(f.slug, {
      ...(!f.slug || f.name !== before?.name ? { name } : {}),
      ...(!f.slug || f.goal !== before?.goal ? { goal } : {}),
      ...(!f.slug || f.repos !== before?.repos ? { repos } : {}),
      ...(due !== before?.due ? { due } : {}),
    });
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
      <Field testID="project-due" label={L("Due date (optional)", "目标日期（选填）")} value={props.form?.due ?? ""} onChange={(due) => edit({ due })} placeholder="YYYY-MM-DD" onSubmit={save} />
      <Problem testID="project-form-error" text={error()} />
    </FormDialog>
  );
}

const NOTES_MAX = 8000, NOTES_READ = 3000; // what the server keeps (cloud/src/tools.ts channelEdit), and what a run is given (src/channels.ts)
/** Notes being written, by project, and the saved ones they began from: another tab or project does not lose them. */
const drafts = signal<Record<string, { text: string; from: string }>>({});
keepsWriting(() => drafts.set({}));

function Notes(props: { desk: Desk; project: Channel }) {
  const d = props.desk, slug = props.project.slug;
  const saved = () => props.project.notes ?? "";
  // Typing and taking it back must not hide a new version on another device.
  const draft = () => { const w = drafts()[slug]; return w && (w.from === saved() || w.text.trim() !== w.from.trim()) ? w : undefined; };
  const notes = () => draft()?.text ?? saved();
  const editing = signal(d.wide() || !!draft());
  const changed = () => notes().trim() !== saved().trim();
  const moved = () => changed() && draft()?.from !== saved();
  const state = signal<"" | "saving" | "saved" | "failed">("");
  const close = () => { drafts.update(({ [slug]: _, ...rest }) => rest); editing.set(d.wide()); };
  const write = (text: string) => {
    if (state() !== "saving") state.set("");
    const from = changed() ? draft()?.from ?? saved() : saved();
    drafts.update((a) => ({ ...a, [slug]: { text, from } }));
  };
  const save = async () => {
    if (state() === "saving" || !changed() || moved() || notes().length > NOTES_MAX) return;
    const text = notes();
    state.set("saving");
    const ok = await d.projects.save(slug, { notes: text.trim() });
    if (!ok) return state.set("failed");
    state.set("saved");
    // What was typed during the request is a draft of the version just saved.
    const now = drafts()[slug];
    if (now?.text === text) close();
    else if (now) drafts.update((a) => ({ ...a, [slug]: { text: now.text, from: text.trim() } }));
  };
  const title = () => L("Notes", "说明");
  const hint = () => L("How to work on it and what to watch for. Every run gets these notes.", "怎么做、要注意什么。每次运行都会看到。");
  return (
    <V testID="project-notes" gap={8} style={{ paddingHorizontal: d.wide() ? 0 : 16 }}>
      <H style={{ justifyContent: "space-between" }}>
        <T t="subh" w={600} c={colors.muted} header>{title()}</T>
        <If when={!d.wide()}>
          <IconButton testID="edit-notes" icon={editing() ? "close" : "pencil"} label={editing() ? L("Close notes", "收起说明") : L("Edit notes", "编辑说明")} disabled={state() === "saving"}
            onPress={async () => { if (!editing()) editing.set(true); else if (!changed() || await giveUp()) close(); }} />
        </If>
      </H>
      <If when={editing()} else={
        <If when={notes().trim()} else={<T c={colors.muted}>{L("No notes yet", "还没有说明")}</T>}><Rich text={notes()} /></If>
      }>
        <TextArea testID="notes" name={title()} value={notes()} minHeight={dense() ? 70 : 100} onChange={write} placeholder={L("For example, run npm test before a pull request.", "例如，提 PR 前先跑 npm test。")} />
      </If>
      <T t="foot" c={colors.muted}>{hint()}</T>
      <If when={notes().length > NOTES_READ}>
        <T testID="notes-length" t="foot" c={colors.warn}>{notes().length > NOTES_MAX
          ? L(`${notes().length} characters. At most ${NOTES_MAX} can be kept.`, `现在 ${notes().length} 字，最多能存 ${NOTES_MAX} 字。`)
          : L(`A run reads the first ${NOTES_READ} characters. Put the rest in a knowledge file.`, `运行只读前 ${NOTES_READ} 字，其余的放进知识文件。`)}</T>
      </If>
      <If when={moved() && state() !== "saving"}>
        <T testID="notes-conflict" t="subh" c={colors.warn}>{L("These notes changed elsewhere. Copy your draft before loading the new version.", "说明已在别处改过。请先复制草稿，再载入新版。")}</T>
        <T t="subh" select>{saved()}</T>
      </If>
      <Problem testID="notes-error" text={state() === "failed" ? notSaved() : ""} />
      <If when={changed()} else={<If when={state() === "saved"}><T t="foot" c={colors.muted}>{d.hub.status()?.hub?.online === false ? L("Saved. The primary is offline and takes it over when it is back.", "已保存。主控机离线，等它回来才会生效。") : L("Saved. The next run gets it.", "已保存，下一次运行就会带上。")}</T></If>}>
        <H gap={8} style={{ justifyContent: "flex-end" }}>
          <Button testID="notes-discard" variant="ghost" label={moved() ? L("Load new version", "载入新版") : L("Discard", "放弃")} disabled={state() === "saving"} onPress={async () => { if (!moved() || await giveUp()) { state.set(""); close(); } }} />
          <Button testID="notes-save" variant="primary" label={L("Save", "保存")} loading={state() === "saving"} disabled={moved() || notes().length > NOTES_MAX} onPress={save} />
        </H>
      </If>
    </V>
  );
}

function Repositories(props: { repos: string[] }) {
  return (
    <View testID="project-repositories">
      <Each of={props.repos}>{(r) => {
        const github = () => /^[\w-]+\/[\w.-]+$/.test(r()) && !/\/\.{1,2}$/.test(r());
        return <Row icon="project" title={<H gap={10}>
          <T t="row">{L("Repository", "仓库")}</T>
          <T t="subh" mono select c={colors.muted} align="right" style={{ flex: 1 }}>{r()}</T>
        </H>} label={r()} end={github() ? <Icon name="link" size={16} tint={colors.muted} /> : undefined}
          onPress={github() ? () => void openUrl(`https://github.com/${r()}`) : undefined} />;
      }}</Each>
      <If when={!props.repos.length}><Row icon="project" title={L("No repositories", "没有仓库")} sub={L("Add one under Edit", "在「编辑」里添加")} /></If>
    </View>
  );
}

/** The knowledge files shown before the rest is asked for. */
const FILES = 3;
type File = { path: string; title?: string; updated: string };

function Resources(props: { desk: Desk; project: Channel }) {
  const d = props.desk, slug = props.project.slug, frame = Frame();
  const main = `knowledge/${slug}.md`;
  // the project's own file first, then what changed last: an archive of daily files is asked for
  const files = signal<File[] | null>(null), all = signal(false), few = () => (all() || files()!.length <= FILES + 1 ? files()! : files()!.slice(0, FILES)), error = signal(""), missing = signal(false);
  let request = 0;
  const read = async () => {
    const mine = ++request;
    const r = await d.hub.api("GET", "/api/files/list?prefix=knowledge/");
    if (request !== mine) return;
    missing.set(r.status === 403 || r.status === 404);
    error.set(!r.ok && !missing() ? failure(r) : "");
    if (r.ok) files.set(((r.data.files ?? []) as File[]).filter((f) => f.path.startsWith(`knowledge/${slug}/`) || f.path.startsWith(`knowledge/${slug}.`))
      .sort((a, b) => Number(b.path === main) - Number(a.path === main) || (b.updated ?? "").localeCompare(a.updated ?? "")));
  };
  // A file may have been written on the page above this one.
  effect(() => { if (frame.top()) untracked(() => void read()); });
  cleanup(() => { request++; });
  d.skills.open();
  const skills = () => d.skills.list()?.filter((k) => k.scope === slug && k.status !== "archived");
  const automations = () => d.settings.view()?.effective.routines.filter((r) => r.project === slug);
  return (
    <Group title={L("Used for this project", "做它的时候会用到")}>
      <If when={!missing()}>
        <View testID="project-knowledge">
          <If when={!files() && !error()}><Row icon="knowledge" title={L("Loading knowledge files…", "正在读取知识文件…")} c={colors.muted} /></If>
          <Each of={files() ? few() : []} key={(f) => f.path}>{(f) => <Row icon="knowledge" title={f().title || f().path.replace(/^knowledge\/|\.md$/g, "")} sub={L(`Knowledge · Updated ${ago(f().updated)}`, `知识文件，${ago(f().updated)}更新`)} go onPress={() => d.open({ name: "doc", path: f().path })} />}</Each>
          <If when={files() && few().length < files()!.length}><Row testID="all-knowledge" icon="knowledge" title={L(`All ${files()!.length} knowledge files`, `全部 ${files()!.length} 篇知识`)} c={colors.muted} end={<Icon name="chevron-down" size={16} tint={colors.muted} />} onPress={() => all.set(true)} /></If>
          <If when={files() && !files()!.some((f) => f.path === main)}><Row testID="write-knowledge" icon="knowledge" title={L("Write a knowledge file", "写一条知识")} go onPress={() => d.open({ name: "doc", path: main })} /></If>
          <If when={error()}><Para><Problem text={error()} again={read} /></Para></If>
        </View>
      </If>
      <View testID="project-skills">
        <If when={skills()?.length === 0}><Row icon="skill" title={L("No project skills yet", "还没有项目专用的 Skill")} c={colors.muted} /></If>
        <Each of={skills() ?? []} key={(k) => k.id}>{(k) => (
          <Row icon="skill" title={k().name} sub={[k().pending ? L("Change to review", "有改动待确认") : "Skill", skillSummary(k()).slice(0, 240)].filter(Boolean).join(L(" · ", "，"))} subLines={2} go onPress={() => d.open({ name: "skill", id: k().id })} />
        )}</Each>
        <If when={d.skills.error() && d.skills.error() !== "old"}><Para><Problem text={failure({ status: Number(d.skills.error()) || 0 })} again={d.skills.load} /></Para></If>
      </View>
      <View testID="project-automations">
        <If when={automations()?.length === 0}><Row icon="automation" title={L("No automations yet", "还没有自动化")} c={colors.muted} /></If>
        <Each of={automations() ?? []} key={(r) => r.name}>{(r) => (
          <Row icon="automation" title={automationTitle(r())} sub={[L("Automation", "自动化"), everyLabel(r().every), r().enabled ? "" : L("Off", "已关闭")].filter(Boolean).join(L(" · ", "，"))} subLines={2} go onPress={() => d.open({ name: "automation", id: r().name })} />
        )}</Each>
      </View>
    </Group>
  );
}

export function Details(props: { desk: Desk; project: Channel; actions?: import("nsh").JSX.Element }) {
  const d = props.desk, c = () => props.project, slug = c().slug;
  const form = signal<Form | null>(null);
  const archived = () => c().status === "archived";
  const busy = signal(false), failed = signal(false);
  d.settings.load();
  const edit = () => form.set(formOf(c()));
  const action = () => archived() ? L("Restore project", "恢复项目") : L("Archive project", "归档项目");
  const archive = async () => {
    if (busy()) return;
    busy.set(true);
    const on = !archived(), name = c().name;
    const r = await showAlert({
      title: on ? L(`Archive “${name}”?`, `归档「${name}」？`) : L(`Restore “${name}”?`, `恢复「${name}」？`),
      description: on ? L("It leaves the sidebar. Runs no longer get its goal and notes. Tasks, files and skills stay, and automations keep running. You can restore it here.", "项目会从侧栏收起，运行不再带上目标和说明。任务、文件和 Skill 都保留，自动化照常运行。随时可以在这里恢复。")
        : L("It returns to your projects. Runs get its goal and notes again.", "项目会回到列表，运行会重新带上目标和说明。"),
      actions: [{ id: "cancel", label: L("Cancel", "取消"), role: "cancel" }, { id: "go", label: on ? L("Archive", "归档") : L("Restore", "恢复") }],
    });
    if (r.action === "go" && archived() !== on) failed.set(!(await d.projects.save(slug, { archived: on })));
    busy.set(false);
  };
  return (
    <Screen testID="project-about" title={c().name} head="small" gap={18}
      actions={props.actions ?? <BarButton testID="edit-project" text={L("Edit", "编辑")} label={L("Edit project", "编辑项目")} onPress={edit} />}>
      <H testID="project-head" gap={12} style={{ paddingHorizontal: d.wide() ? 0 : 16 }}>
        <V style={{ flex: 1 }}>
          <If when={d.wide()}><T t="title" header>{c().name}</T></If>
          <T t={d.wide() ? "subh" : "body"} c={d.wide() ? colors.muted : colors.text}>{c().goal || L("No goal yet", "还没有目标")}</T>
        </V>
        <If when={props.actions}><Button testID="edit-project" icon="pencil" label={L("Edit", "编辑")} onPress={edit} /></If>
      </H>
      <Notes desk={d} project={c()} />
      <Group testID="project-running" title={c().repos ? L("Repositories and runs", "仓库和运行方式") : L("How it runs", "怎么运行")}>
        <If when={c().repos}>{(repos) => <Repositories repos={repos()} />}</If>
        <If when={c().due}><Row icon="calendar" title={L("Due date", "目标日期")} trail={c().due} onPress={edit} /></If>
        <If when={d.settings.view()} else={<If when={!d.settings.error()}><Row title={L("Loading…", "读取中…")} c={colors.muted} /></If>}>
          {(v) => <>
            <Row icon="terminal" title={v().effective.models ? L("Task models", "任务模型") : L("Runners", "运行器")} end={<View style={{ maxWidth: "66%" }}><RunnerPick hideLabel view={v()} area={slug} own={areaClis(v(), slug)} save={d.settings.save} /></View>} />
            <Row icon="gauge" title={L("Autonomy", "自主程度")} end={<View style={{ maxWidth: "66%" }}><AutonomyPick hideLabel view={v()} area={slug} own={areaAutonomy(v(), slug)} save={d.settings.save} /></View>} />
          </>}
        </If>
        <If when={d.settings.error()}><Para><Problem testID="project-running-error" text={d.settings.error()} again={d.settings.view() ? undefined : d.settings.load} /></Para></If>
      </Group>
      <Resources desk={d} project={c()} />
      <Group>
        <Row testID={archived() ? "restore-project" : "archive-project"} icon="archive" title={action()} sub={archived() ? L("Archived", "已归档") : undefined} disabled={busy()} onPress={archive} />
        <If when={failed()}><Para><Problem text={notSaved()} /></Para></If>
      </Group>
      <ProjectForm desk={d} form={form()} onChange={form.set} />
    </Screen>
  );
}
